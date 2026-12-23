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
  page.data = structuredClone(page.data); page.setData = function (v) { for (const [key, value] of Object.entries(v)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let t = this.data; for (const k of parts.slice(0, -1)) t = t[k]; t[parts.at(-1)] = value } }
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
  assert.equal(page.data.openList.items.length, 1)
  assert.ok(page.data.moreHint)
  assert.equal(page.data.withTabs, true)
  page.open({ currentTarget: { dataset: { unit: 'u1', id: 'a1' } } })
  assert.deepEqual(navs, ['/insurer/alerts/detail/index?unit_id=u1&alert_id=a1'])
})

test('某口塘的已结束预警滑到底接着加载', async () => {
  const { page, calls } = load('insurer/alerts', p => p.includes('cursor=') ? { available: true, items: [alert({ alert_id: 'a2', condition: 'RECOVERED' })], next_cursor: null } : { available: true, items: Array.from({ length: 50 }, (_, i) => alert({ alert_id: 'e' + i, condition: 'RECOVERED' })), next_cursor: 'c1' })
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  assert.equal(page.data.withTabs, false)
  assert.deepEqual(calls, ['/units/u1/alerts?state=open'])
  await page.switchState({ currentTarget: { dataset: { state: 'ended' } } })
  assert.equal(calls[1], '/units/u1/alerts?state=ended')
  assert.equal(page.data.endedList.foot.state, 'more')
  await page.onReachBottom()
  assert.equal(calls[2], '/units/u1/alerts?state=ended&cursor=c1')
  assert.equal(page.data.endedList.items.length, 51); assert.equal(page.data.endedList.items[50].alertId, 'a2')
  assert.equal(page.data.endedList.foot.state, 'end')
})

test('跨公司预警在本机筛：严重的在前，按基地、严重程度、类型筛；切到已结束再回来条件还在', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => alert({ alert_id: 'a' + i, unit_id: 'u' + i % 10, station_name: i % 2 ? '西基地' : '东基地', severity: i === 40 ? 'CRITICAL' : 'WARNING', opened_at: new Date(Date.parse('2026-12-20T00:00:00Z') - i * 3600000).toISOString() }))
  const { page, calls } = load('insurer/alerts', p => p.includes('open') ? { items: rows, more: true } : { items: [], more: false })
  page.onLoad({})
  await page.onShow()
  assert.equal(page.data.openList.items.length, 20); assert.equal(page.data.openList.items[0].alertId, 'a40')
  const change = detail => page.changeList({ currentTarget: { dataset: { list: 'openList' } }, detail })
  change({ type: 'pick', values: { station: '华海公司 › 西基地' } }); assert.equal(page.data.openList.bar.total, '25 条')
  assert.deepEqual(Array.from(page.data.openList.bar.groups, g => g.key), ['station', 'unit', 'severity'], '只有一种类型时不摆类型')
  await page.switchState({ currentTarget: { dataset: { state: 'ended' } } }); assert.equal(page.data.endedList.foot.text, '还没有预警')
  await page.switchState({ currentTarget: { dataset: { state: 'open' } } })
  assert.equal(page.data.openList.bar.total, '25 条'); assert.equal(calls.length, 3); assert.ok(page.data.moreHint)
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

test('天气预警显示 place、按灾害取标题、详情不画曲线；地块预警不写“塘”', () => {
  const view = require(path.join(root, 'insurer/alerts/view.js'))
  const weather = alert({ unit_name: null, metric_name: '雨量', unit: 'mm', last_value: 62, severity: 'WARNING', title: '暴雨预警', place: '示例基地（全基地）', series: [{ v: 1 }, { v: 2 }] })
  const row = view.rowView(weather)
  assert.equal(row.title, '暴雨预警')
  assert.equal(row.where, '华海公司 › 示例基地（全基地）')
  assert.equal(view.rowView({ ...weather, severity: 'CRITICAL' }).title, '暴雨严重预警')
  const detail = view.detailView(weather)
  assert.deepEqual(detail.points, [])
  assert.equal(detail.placeLabel, '范围')
  const soil = view.detailView(alert({ unit_name: '荔枝一区', metric_name: '土壤湿度', unit: '%', title: '土壤预警', place: null }))
  assert.equal(soil.title, '土壤湿度预警')
  assert.equal(soil.placeLabel, '所在地块')
  assert.equal(view.detailView(alert()).placeLabel, '所在塘')
})

test('保险接口没有 kind：按 place / unit_name / title 判断种类，“处理中”按种类写', () => {
  const { sideOf, alertState } = require(path.join(root, 'insurer/alert-state.js'))
  const weather = { place: '示例基地（全基地）', unit_name: null, title: '暴雨预警' }
  const soil = { place: null, unit_name: '荔枝一区', title: '土壤预警' }
  const pond = { place: null, unit_name: '3 号塘', title: '水质预警' }
  assert.equal(sideOf(weather), 'WEATHER')
  assert.equal(sideOf(soil), 'FIELD')
  assert.equal(sideOf({ ...soil, title: '土壤严重预警' }), 'FIELD')
  assert.equal(sideOf(pond), 'POND')
  const handling = a => alertState({ ...a, condition: 'ACTIVE', handling: 'CLAIMED' }).text
  assert.equal(handling(pond), '养殖方处理中')
  assert.equal(handling(soil), '种植方处理中')
  assert.equal(handling(weather), '处理中')
  assert.equal(alertState({ ...weather, condition: 'ACTIVE', handling: 'NONE' }).text, '进行中')
})

test('保险接口给了 kind / unit_type：按字段认种类，不再靠标题推断', () => {
  const { sideOf, alertState } = require(path.join(root, 'insurer/alert-state.js'))
  // 标题、place 都故意给成会推断错的样子，确认优先用字段
  assert.equal(sideOf({ kind: 'WEATHER', unit_type: null, place: null, unit_name: '荔枝一区', title: '水质预警' }), 'WEATHER')
  assert.equal(sideOf({ kind: 'WATER', unit_type: 'FIELD', place: null, unit_name: '荔枝一区', title: '水质预警' }), 'FIELD')
  assert.equal(sideOf({ kind: 'WATER', unit_type: 'POND', place: null, unit_name: '3 号塘', title: '土壤预警' }), 'POND')
  const handling = a => alertState({ ...a, condition: 'ACTIVE', handling: 'CLAIMED' }).text
  assert.equal(handling({ kind: 'WATER', unit_type: 'FIELD', title: '水质预警' }), '种植方处理中')
  assert.equal(handling({ kind: 'WEATHER', unit_type: null, unit_name: '3 号塘' }), '处理中')
})
