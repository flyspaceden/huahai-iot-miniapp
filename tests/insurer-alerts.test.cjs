// 保险预警列表和详情：状态文字不带人名；底部“预警”页读跨公司接口；某口塘的已结束预警翻页；详情不画空曲线、没有操作入口。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path'), Module = require('node:module')
const root = path.join(__dirname, '../miniprogram')
const sharedFile = path.join(root, 'insurer/shared.js')

const alert = (extra = {}) => ({
  alert_id: 'a1', unit_id: 'u1', unit_name: '3 号塘', station_name: '示例基地', organization_name: '华海公司',
  metric_name: '溶解氧', unit: 'mg/L', severity: 'WARNING', condition: 'ACTIVE', handling: 'NONE', display_state: 'OPEN',
  last_value: '3.1', peak_value: '2.8', opened_at: '2026-11-29T05:12:00+08:00', recovered_at: null, duration_minutes: 40, ...extra,
})

function load(route, get) {
  const calls = [], navs = []
  let page
  const f = {
    displayError: e => e.message || '读取失败', loginRoot() {},
    session: { snapshot: () => ({ userId: 'me', generation: 1, insurer: { insurer_id: 'i1', name: '保险公司甲' } }), setInsurer() {} },
    api: { get: async (p, o) => { calls.push(p.replace(/^\/insurer/, '')); assert.deepEqual(o, { company: false }); return get(p.replace(/^\/insurer/, '')) } },
  }
  const wx = { reLaunch() {}, hideHomeButton() {}, navigateTo: o => navs.push(o.url), redirectTo: o => navs.push(o.url) }
  global.wx = wx
  const original = Module._load
  Module._load = function (request, parent, ...rest) { if (request === '../services/farm') return f; return original.call(this, request, parent, ...rest) }
  let shared
  try { delete require.cache[sharedFile]; shared = require(sharedFile) } finally { Module._load = original }
  const file = path.join(root, route, 'index.js')
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    Page: v => { page = v }, wx, console,
    require: n => { const full = path.resolve(path.dirname(file), n); return full === sharedFile || full + '.js' === sharedFile ? shared : require(full) },
  })
  page.data = structuredClone(page.data); page.setData = function (v) { Object.assign(this.data, v) }
  return { page, calls, navs }
}

test('rowView 的状态文字不带人名', () => {
  const view = require(path.join(root, 'insurer/alerts/view.js'))
  assert.equal(view.rowView(alert({ handling: 'NONE' })).stateText, '进行中')
  const claimed = view.rowView(alert({ handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_name: '示例成员甲' }))
  assert.equal(claimed.stateText, '养殖方处理中')
  assert.ok(!JSON.stringify(claimed).includes('示例成员甲'))
  assert.equal(view.rowView(alert({ condition: 'RECOVERED', recovered_at: '2026-11-29T06:00:00+08:00' })).stateText, '已恢复')
  assert.equal(view.rowView(alert({ condition: 'CLOSED' })).stateText, '已结束')
  const row = view.rowView(alert({ severity: 'CRITICAL' }))
  assert.equal(row.where, '华海公司 › 示例基地 › 3 号塘')
  assert.equal(row.title, '溶解氧严重预警')
  assert.equal(row.valueText, '3.1 mg/L')
  assert.equal(row.alertId, 'a1'); assert.equal(row.unitId, 'u1'); assert.equal(row.tone, 'crit')
})

test('底部预警页读跨公司接口并提示只显示 50 条', async () => {
  const { page, calls, navs } = load('insurer/alerts', () => ({ items: [alert()], more: true }))
  page.onLoad({})
  await page.onShow()
  assert.deepEqual(calls, ['/alerts?state=open'])
  assert.equal(page.data.items.length, 1)
  assert.ok(page.data.moreHint)
  assert.equal(page.data.withTabs, true)
  page.open({ currentTarget: { dataset: { unit: 'u1', id: 'a1' } } })
  assert.deepEqual(navs, ['/insurer/alerts/detail/index?unit_id=u1&alert_id=a1'])
})

test('某口塘的已结束预警可以加载更多', async () => {
  const { page, calls } = load('insurer/alerts', p => p.includes('cursor=') ? { available: true, items: [alert({ alert_id: 'a2', condition: 'RECOVERED' })], next_cursor: null } : { available: true, items: [alert({ condition: 'RECOVERED' })], next_cursor: 'c1' })
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  assert.equal(page.data.withTabs, false)
  assert.deepEqual(calls, ['/units/u1/alerts?state=open'])
  await page.switchState({ currentTarget: { dataset: { state: 'ended' } } })
  assert.equal(calls[1], '/units/u1/alerts?state=ended')
  assert.equal(page.data.cursor, 'c1')
  await page.loadMore()
  assert.equal(calls[2], '/units/u1/alerts?state=ended&cursor=c1')
  assert.deepEqual(page.data.items.map(r => r.alertId), ['a1', 'a2'])
  assert.equal(page.data.cursor, '')
})

test('详情没有曲线时不画', async () => {
  const { page, calls } = load('insurer/alerts/detail', () => ({ ...alert({ condition: 'RECOVERED', recovered_at: '2026-11-29T06:00:00+08:00' }), series: null }))
  page.onLoad({ unit_id: 'u1', alert_id: 'a1' })
  await page.onShow()
  assert.deepEqual(calls, ['/units/u1/alerts/a1'])
  assert.equal(page.data.error, '')
  assert.equal(page.data.alert.stateText, '已恢复')
  assert.equal(page.data.points.length, 0)
  for (const name of ['claim', 'handle', 'note', 'addNote', 'submit']) assert.equal(page[name], undefined)
})

test('详情：已结束写“最后数值”、进行中写“当前值”，最严重时的数值写“极值”', () => {
  const view = require(path.join(root, 'insurer/alerts/view.js'))
  const active = view.detailView(alert())
  assert.equal(active.lastLabel, '当前值'); assert.equal(active.peakLabel, '极值')
  for (const condition of ['RECOVERED', 'CLOSED']) {
    const ended = view.detailView(alert({ condition }))
    assert.equal(ended.lastLabel, '最后数值'); assert.equal(ended.peakLabel, '极值')
  }
  const wxml = fs.readFileSync(path.join(root, 'insurer/alerts/detail/index.wxml'), 'utf8')
  assert.ok(wxml.includes('{{alert.lastLabel}}') && wxml.includes('{{alert.peakLabel}}'))
  assert.ok(!wxml.includes('最高值') && !wxml.includes('>当前值<'))
})

test('单塘预警页标题带塘名；没有塘名只写“预警”', () => {
  const titles = []
  const { page } = load('insurer/alerts', () => ({ items: [] }))
  global.wx.setNavigationBarTitle = o => titles.push(o.title)
  page.onLoad({ unit_id: 'u1', unit_name: encodeURIComponent('3 号塘') })
  assert.equal(page.data.title, '3 号塘 · 预警')
  assert.deepEqual(titles, ['3 号塘 · 预警'])
  const bare = load('insurer/alerts', () => ({ items: [] })).page
  bare.onLoad({ unit_id: 'u1' })
  assert.equal(bare.data.title, '预警')
  const tabs = load('insurer/alerts', () => ({ items: [] })).page
  tabs.onLoad({})
  assert.equal(tabs.data.title, '预警')
})
