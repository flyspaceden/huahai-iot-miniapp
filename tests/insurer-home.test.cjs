// 保险首页：三个数字、分组卡片、筛选、空状态，点卡片进塘详情。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const root = path.join(__dirname, '../miniprogram')
const { homeView, card } = require('../miniprogram/insurer/home/view')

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

const cardOf = (raw, at = 0) => card(homeView(raw).rows[at])

test('homeView 出三个数字、基地、类型和状态', () => {
  const v = homeView(RAW)
  assert.equal(v.title, '保险公司甲')
  assert.deepEqual(v.stats.map(s => s.value), [3, 1, 1])
  assert.deepEqual(v.stats.map(s => s.label), ['塘 / 地块', '预警中', '设备离线'])
  assert.deepEqual(v.stats.map(s => s.alert), [false, true, false])
  assert.deepEqual(v.stations.map(x => x.label), ['养殖公司甲 › 东湖基地', '农场乙 › 西岭基地'])
  assert.deepEqual(v.types, [{ value: 'POND', label: '塘口' }, { value: 'FIELD', label: '地块' }])
  const [first, second, field] = v.rows.map(card)
  assert.equal(first.place, '养殖公司甲 › 东湖基地')
  assert.equal(first.statusText, '预警中'); assert.equal(first.statusTone, 'crit'); assert.equal(first.typeText, '塘口')
  assert.equal(first.readings.length, 3); assert.deepEqual(first.readings[0], { name: '溶解氧', value: '3.1', unit: 'mg/L' })
  assert.equal(second.statusText, '设备离线'); assert.equal(second.statusTone, 'muted'); assert.equal(second.hint, '未开放读数')
  assert.equal(field.typeText, '地块'); assert.equal(field.statusText, ''); assert.equal(field.hint, '未开放读数')
})

test('开了读数但还没有读数提示“暂无读数”，没开才是“未开放读数”；类型标签用中性色', () => {
  const pond = { unit_id: 'u9', name: '9号塘', unit_type: 'POND', categories: ['PROFILE', 'READINGS'], status: null }
  const view = readings => cardOf({ groups: [{ organization: { name: '甲' }, station: { name: '东' }, units: [{ ...pond, readings }] }] })
  assert.equal(view([]).hint, '暂无读数')
  assert.equal(view(null).hint, '未开放读数')
  assert.equal(view([]).typeTone, 'muted')
  assert.match(fs.readFileSync(path.join(root, 'insurer/home/index.wxml'), 'utf8'), /tone="\{\{unit\.typeTone\}\}" text="\{\{unit\.typeText\}\}"/)
})

const fieldUnit = (extra = {}) => ({ unit_id: 'f1', name: '荔枝一区', unit_type: 'FIELD', categories: ['PROFILE', 'READINGS', 'DEVICES'], status: null, offline: false, readings: null, ...extra })
const home = units => ({ groups: [{ organization: { name: '甲' }, station: { name: '东' }, units }] })

test('首页地块没有读数时的提示；有读数就显示', () => {
  assert.equal(cardOf(home([fieldUnit({ readings: [] })])).hint, '还没有读数')
  const field = cardOf(home([fieldUnit({ status: 'OFFLINE', offline: true, readings: [{ metric_code: 41302, metric_name: '土壤湿度', value_text: '24.6', unit: '%VWC' }, { metric_code: 41304, metric_name: '土壤pH', value_text: '5.6', unit: '—' }] })]))
  assert.deepEqual(field.readings, [{ name: '土壤湿度', value: '24.6', unit: '%VWC' }, { name: '土壤pH', value: '5.6', unit: '' }])
  assert.equal(field.hint, '')
  assert.equal(field.statusText, '设备离线')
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
  page.data = structuredClone(page.data); page.setData = function (v) { for (const [key, value] of Object.entries(v)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let t = this.data; for (const k of parts.slice(0, -1)) t = t[k]; t[parts.at(-1)] = value } }
  page.onLoad({})
  return { page, navigations, calls, stops }
}

const ids = page => page.data.list.items.map(u => u.unitId)
const change = (page, detail) => page.changeList({ currentTarget: { dataset: { list: 'list' } }, detail })

test('没有授权时的空状态', async () => {
  const { page } = homePage({ insurer: { insurer_id: 'i1', name: '保险公司甲' }, stats: { units: 0, alerting: 0, offline: 0 }, groups: [] })
  await page.onShow()
  assert.equal(page.data.list.foot.text, '暂时没有可以查看的塘。授权生效后会出现在这里。')
  assert.equal(page.data.stats[1].alert, false)
})

test('点卡片进塘详情；下拉刷新重读', async () => {
  const { page, navigations, calls, stops } = homePage(RAW)
  await page.onShow()
  assert.deepEqual(calls.map(c => c[0]), ['/insurer/home'])
  assert.deepEqual(ids(page), ['u1', 'u2', 'u3'])
  page.open({ currentTarget: { dataset: { id: 'u1' } } })
  assert.deepEqual(navigations, ['/insurer/unit/index?unit_id=u1'])
  await page.onPullDownRefresh()
  assert.equal(calls.length, 2); assert.equal(stops.length, 1)
})

test('塘多时分批画：有预警的基地和塘在前、同一基地挨在一起；三个数字不随筛选变；返回后条件和条数都在', async () => {
  const units = (base, n, extra = () => ({})) => Array.from({ length: n }, (_, i) => ({ unit_id: base + i, name: (n - i) + '号塘', unit_type: i === 0 ? 'FIELD' : 'POND', status: null, offline: false, readings: null, ...extra(i) }))
  const big = { insurer: { name: '甲' }, stats: { units: 60, alerting: 1, offline: 2 }, groups: [
    { organization: { id: 'o1', name: '甲' }, station: { station_id: 's1', name: '东' }, units: units('a', 30, i => i === 5 ? { status: 'OFFLINE', offline: true } : {}) },
    { organization: { id: 'o1', name: '甲' }, station: { station_id: 's2', name: '西' }, units: units('b', 30, i => i === 9 ? { status: 'ALERTING', offline: true } : {}) },
  ] }
  const { page } = homePage(big)
  await page.onShow()
  assert.equal(page.data.list.items.length, 20); assert.equal(page.data.list.items[0].unitId, 'b9')
  page.onReachBottom(); page.onReachBottom()
  const places = page.data.list.items.map(u => u.place)
  assert.equal(places.filter((place, i) => place !== places[i - 1]).length, 2, '基地标题各只出一次')
  await page.onShow(); assert.equal(page.data.list.items.length, 60, '返回后还是这么多条')
  change(page, { type: 'pick', values: { status: 'OFFLINE' } })
  assert.deepEqual(ids(page), ['b9', 'a5'], '正在预警、设备也离线的也算离线')
  assert.deepEqual(page.data.stats.map(s => s.value), [60, 1, 2])
  await page.onShow(); assert.equal(page.data.list.items.length, 2)
  change(page, { type: 'pick', values: { status: '', type: 'FIELD' } }); assert.deepEqual(ids(page), ['b0', 'a0'])
  change(page, { type: 'clear' }); change(page, { type: 'sort', value: 'name' }); assert.equal(page.data.list.items[0].name, '1号塘')
  change(page, { type: 'search', value: '99号' }); assert.equal(page.data.list.foot.state, 'empty')
})
