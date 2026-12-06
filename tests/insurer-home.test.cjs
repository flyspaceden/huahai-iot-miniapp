// 保险首页：三个数字、分组卡片、筛选、空状态，点卡片进塘详情。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const root = path.join(__dirname, '../miniprogram')
const { homeView } = require('../miniprogram/insurer/home/view')

const RAW = {
  insurer: { insurer_id: 'i1', name: '保险公司甲' },
  stats: { units: 3, alerting: 1, offline: 1 },
  groups: [
    {
      organization: { id: 'o1', name: '养殖公司甲' }, station: { station_id: 's1', name: '东湖基地' },
      units: [
        { unit_id: 'u1', name: '1号塘', code: 'P1', unit_type: 'POND', categories: ['PROFILE', 'READINGS', 'ALERTS'], valid_until: '2027-11-16', status: 'ALERTING',
          readings: [{ metric_code: '41206', metric_name: '溶解氧', value_text: '3.1', unit: 'mg/L' }, { metric_code: '41201', metric_name: '水温', value_text: '22.4', unit: '℃' }, { metric_code: '41202', metric_name: 'pH', value_text: '7.6', unit: '' }] },
        { unit_id: 'u2', name: '2号塘', code: 'P2', unit_type: 'POND', categories: ['PROFILE', 'DEVICES'], valid_until: null, status: 'OFFLINE', readings: null },
      ],
    },
    {
      organization: { id: 'o2', name: '农场乙' }, station: { station_id: 's2', name: '西岭基地' },
      units: [{ unit_id: 'u3', name: '北坡地', code: 'F1', unit_type: 'FIELD', categories: ['PROFILE'], valid_until: null, status: null, offline: null, readings: null }],
    },
  ],
}

test('homeView 出三个数字、分组和状态', () => {
  const v = homeView(RAW, 'all')
  assert.equal(v.title, '保险公司甲')
  assert.deepEqual(v.stats.map(s => s.value), [3, 1, 1])
  assert.deepEqual(v.stats.map(s => s.label), ['塘 / 地块', '预警中', '设备离线'])
  assert.deepEqual(v.stats.map(s => s.alert), [false, true, false])
  assert.deepEqual(v.filters.map(x => [x.id, x.label, x.active]), [['all', '全部', true], ['alert', '有预警', false], ['pond', '塘口', false], ['field', '地块', false]])
  assert.deepEqual(v.groups.map(g => g.title), ['养殖公司甲 › 东湖基地', '农场乙 › 西岭基地'])
  const [first, second] = v.groups[0].units
  assert.equal(first.statusText, '预警中'); assert.equal(first.statusTone, 'crit'); assert.equal(first.typeText, '塘口')
  assert.equal(first.readings.length, 3); assert.deepEqual(first.readings[0], { name: '溶解氧', value: '3.1', unit: 'mg/L' })
  assert.equal(second.statusText, '设备离线'); assert.equal(second.statusTone, 'muted'); assert.equal(second.hint, '未开放读数')
  const field = v.groups[1].units[0]
  assert.equal(field.typeText, '地块'); assert.equal(field.statusText, ''); assert.equal(field.hint, '未开放读数')
  assert.equal(v.empty, '')
})

test('开了读数但还没有读数提示“暂无读数”，没开才是“未开放读数”；类型标签用中性色', () => {
  const pond = { unit_id: 'u9', name: '9号塘', unit_type: 'POND', categories: ['PROFILE', 'READINGS'], status: null }
  const view = readings => homeView({ groups: [{ organization: { name: '甲' }, station: { name: '东' }, units: [{ ...pond, readings }] }] }, 'all').groups[0].units[0]
  assert.equal(view([]).hint, '暂无读数')
  assert.equal(view(null).hint, '未开放读数')
  assert.equal(view([]).typeTone, 'muted')
  assert.match(fs.readFileSync(path.join(root, 'insurer/home/index.wxml'), 'utf8'), /tone="\{\{unit\.typeTone\}\}" text="\{\{unit\.typeText\}\}"/)
})

const fieldUnit = (extra = {}) => ({ unit_id: 'f1', name: '荔枝一区', unit_type: 'FIELD', categories: ['PROFILE', 'READINGS', 'DEVICES'], status: null, offline: false, readings: null, ...extra })
const home = units => ({ groups: [{ organization: { name: '甲' }, station: { name: '东' }, units }] })

test('首页地块没有读数时的提示；有读数就显示', () => {
  assert.equal(homeView(home([fieldUnit({ readings: [] })])).groups[0].units[0].hint, '还没有读数')
  const card = homeView(home([fieldUnit({ status: 'OFFLINE', offline: true, readings: [{ metric_code: 41302, metric_name: '土壤湿度', value_text: '24.6', unit: '%VWC' }, { metric_code: 41304, metric_name: '土壤pH', value_text: '5.6', unit: '—' }] })])).groups[0].units[0]
  assert.deepEqual(card.readings, [{ name: '土壤湿度', value: '24.6', unit: '%VWC' }, { name: '土壤pH', value: '5.6', unit: '' }])
  assert.equal(card.hint, '')
  assert.equal(card.statusText, '设备离线')
})

test('筛选', () => {
  const alert = homeView(RAW, 'alert')
  assert.deepEqual(alert.groups.flatMap(g => g.units.map(u => u.unitId)), ['u1'])
  assert.equal(alert.filters.find(x => x.active).id, 'alert')
  const field = homeView(RAW, 'field')
  assert.deepEqual(field.groups.flatMap(g => g.units.map(u => u.unitId)), ['u3'])
  assert.deepEqual(field.groups.map(g => g.title), ['农场乙 › 西岭基地'])
  const pond = homeView(RAW, 'pond')
  assert.deepEqual(pond.groups.flatMap(g => g.units.map(u => u.unitId)), ['u1', 'u2'])
  const none = homeView({ ...RAW, groups: [RAW.groups[1]] }, 'alert')
  assert.deepEqual(none.groups, []); assert.equal(none.empty, '没有符合的塘。')
})

test('没有授权时的空状态', () => {
  const v = homeView({ insurer: { insurer_id: 'i1', name: '保险公司甲' }, stats: { units: 0, alerting: 0, offline: 0 }, groups: [] }, 'all')
  assert.deepEqual(v.groups, [])
  assert.equal(v.empty, '暂时没有可以查看的塘。授权生效后会出现在这里。')
  assert.equal(v.stats[1].alert, false)
})

function homePage(home) {
  let page
  const navigations = [], calls = [], stops = []
  const current = { userId: 'u1', organizationId: '', generation: 1, insurer: { insurer_id: 'i1', name: '保险公司甲' } }
  const f = {
    displayError: e => e.message || '读取失败', loginRoot() {},
    session: { snapshot: () => ({ ...current }), setInsurer() {} },
    api: { get: async (p, o) => { calls.push([p, o]); if (p === '/insurer/home') return home; throw { statusCode: 404 } } },
  }
  const wx = { navigateTo: o => navigations.push(o.url), reLaunch() {}, hideHomeButton() {}, stopPullDownRefresh: () => stops.push(1) }
  const shared = path.join(root, 'insurer/shared.js')
  const sandbox = {
    Page: v => { page = v }, wx, console, setTimeout, clearTimeout,
    require: name => {
      if (name === '../shared') {
        const Module = require('node:module'), original = Module._load
        global.wx = wx
        Module._load = function (request, parent, ...rest) { if (request === '../services/farm') return f; return original.call(this, request, parent, ...rest) }
        try { delete require.cache[shared]; return require(shared) } finally { Module._load = original }
      }
      return require(path.resolve(path.join(root, 'insurer/home'), name))
    },
  }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'insurer/home/index.js'), 'utf8'), sandbox)
  page.data = structuredClone(page.data); page.setData = function (v) { Object.assign(this.data, v) }
  return { page, navigations, calls, stops }
}

test('点卡片进塘详情', async () => {
  const { page, navigations, calls, stops } = homePage(RAW)
  await page.onShow()
  assert.deepEqual(calls.map(c => c[0]), ['/insurer/home'])
  assert.equal(page.data.view.groups.length, 2)
  page.filter({ currentTarget: { dataset: { id: 'field' } } })
  assert.deepEqual(page.data.view.groups.flatMap(g => g.units.map(u => u.unitId)), ['u3'])
  page.open({ currentTarget: { dataset: { id: 'u1' } } })
  assert.deepEqual(navigations, ['/insurer/unit/index?unit_id=u1'])
  await page.onPullDownRefresh()
  assert.equal(calls.length, 2); assert.equal(stops.length, 1)
})
