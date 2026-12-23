// 保险公司“报告”页：按基地分组、月度 / 季度 / 年度三个小标题、没到时间的一期一行灰字；查看不带菜单、下载带菜单；报告被撤下时提示并刷新。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')
const fs = require('node:fs')
const root = path.resolve(__dirname, '../miniprogram/insurer')
const { reportGroups, groupView } = require(path.join(root, 'reports/view.js'))
const groups = raw => reportGroups(raw).map(group => groupView(group, {}, false))

const report = (extra = {}) => ({ report_id: 'r1', title: '承保基地月度AI分析报告', period_label: '2026-11-17 至 2026-12-16（保险期第 1 个月）', report_no: 'AIR-M01-0001', version: 1, generated_at: '2026-12-17T06:00:05+08:00', ...extra })
const station = (extra = {}) => ({ station_id: 's1', station_name: '示例基地', organization_name: '示例养殖公司', MONTH: [report()], QUARTER: [], YEAR: [], upcoming: null, ...extra })

// 页面加载：替换 services/farm 和 report-files，wx 的调用记在 wx.<名字>.lastCall。
function loadPage({ download = async () => '/tmp/a.pdf', list = () => ({ items: [station()] }) } = {}) {
  const gets = []
  const f = {
    displayError: e => e.message || '读取失败', loginRoot() {},
    session: { snapshot: () => ({ userId: 'u9', generation: 1, insurer: { insurer_id: 'i1', name: '保险公司甲' } }), setInsurer() {} },
    api: { get: async (p, o) => { gets.push(p); assert.deepEqual(o, { company: false }); return list(p) }, post: async () => { throw new Error('不应有写入') } },
  }
  const record = name => { const fn = options => { fn.calls.push(options); fn.lastCall = options; if (options && options.success) options.success({}); if (options && options.complete) options.complete({}) }; fn.calls = []; return fn }
  global.wx = { reLaunch() {}, hideHomeButton() {}, redirectTo() {}, showToast: record('showToast'), showModal: record('showModal'), openDocument: record('openDocument') }
  let page
  global.Page = v => { page = v }
  const original = Module._load
  Module._load = function (request, parent, ...rest) {
    if (request === '../services/farm') return f
    if (request === '../report-files') return { download }
    return original.call(this, request, parent, ...rest)
  }
  try {
    for (const name of ['shared.js', 'reports/view.js', 'reports/index.js']) delete require.cache[path.join(root, name)]
    require(path.join(root, 'reports/index.js'))
  } finally { Module._load = original }
  const p = { ...page, data: JSON.parse(JSON.stringify(page.data)) }
  p.setData = function (v) { for (const [key, value] of Object.entries(v)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let t = this.data; for (const k of parts.slice(0, -1)) t = t[k]; t[parts.at(-1)] = value } }
  p.onLoad({})
  p.ctx = null
  return Object.assign(p, { gets })
}
const tap = id => ({ currentTarget: { dataset: { id } } })

test('按基地分组，新的在前，没到时间的一期单独一行', () => {
  const upcoming = { kind: 'MONTH', index: 2, period_start: '2026-12-17', period_end: '2027-01-16', available_on: '2027-01-17' }
  const [g] = groups({ items: [station({ upcoming })] })
  assert.equal(g.title, '示例基地')
  assert.equal(g.sub, '示例养殖公司')
  assert.equal(g.empty, ''); assert.equal(g.total, 0)
  assert.equal(g.upcoming, '第 2 个月（12-17 至 1-16）还没到时间，1 月 17 日早上 6 点后可以看')
  const row = g.rows[0]
  assert.equal(row.reportId, 'r1'); assert.equal(row.kindText, '月度')
  assert.equal(row.periodLabel, '2026-11-17 至 2026-12-16（保险期第 1 个月）')
  assert.match(row.meta, /AIR-M01-0001/)
  assert.match(row.meta, /2026-12-17 06:00/)
  assert.doesNotMatch(row.meta, /第 1 版/)
  assert.match(groups({ items: [station({ MONTH: [report({ version: 2 })] })] })[0].rows[0].meta, /第 2 版/)
  const [empty] = groups({ items: [station({ MONTH: [], upcoming })] })
  assert.equal(empty.empty, '还没有报告'); assert.ok(empty.upcoming)
  assert.deepEqual(reportGroups(null), [])
  assert.deepEqual(reportGroups({ items: [station(), station()] }).map(x => x.key), ['s1', 's1#2'], '同一基地给了两组就是两组，不并')
})

test('每个基地先露最近 3 份，展开看全部；按类型、年份筛落在同一份上；打开中的行不受重画影响', async () => {
  const month = i => report({ report_id: 'm' + i, period_label: '2026-' + String(i).padStart(2, '0') + '-01 至 2026-' + String(i).padStart(2, '0') + '-28（保险期第 1 个月）' })
  const old = report({ report_id: 'y1', period_label: '2025-01-01 至 2025-12-31（保险期第 1 年）' })
  const page = loadPage({ list: () => ({ items: [station({ MONTH: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(month), YEAR: [old] }), station({ station_id: 's2', station_name: '西基地' })] }) })
  await page.onShow()
  const first = () => page.data.list.items[0], rows = () => first().rows.map(row => row.reportId)
  assert.deepEqual(rows(), ['m9', 'm8', 'm7']); assert.equal(first().total, 10)
  page.setData({ opening: 'm9' })
  page.toggle({ currentTarget: { dataset: { key: 's1' } } }); assert.equal(rows().length, 10); assert.equal(page.data.opening, 'm9')
  const change = values => page.changeList({ currentTarget: { dataset: { list: 'list' } }, detail: { type: 'pick', values } })
  change({ kind: 'YEAR' }); assert.deepEqual(rows(), ['y1']); assert.equal(page.data.list.items.length, 1)
  change({ year: '2026' }); assert.equal(page.data.list.foot.text, '没有符合条件的报告', '2026 年没有年度报告')
  await page.reload(); assert.equal(page.data.list.items.length, 0, '重读后条件还在')
})

test('生成时间按北京时间显示，不管后端给的是哪个时区', () => {
  const meta = at => groups({ items: [station({ MONTH: [report({ generated_at: at })] })] })[0].rows[0].meta
  assert.equal(meta('2026-12-16T22:00:05Z'), '编号 AIR-M01-0001 · 2026-12-17 06:00 生成')
  assert.equal(meta('2026-12-16T22:00:05+00:00'), '编号 AIR-M01-0001 · 2026-12-17 06:00 生成')
  assert.equal(meta('2026-12-16T22:00:05.123456+00:00'), '编号 AIR-M01-0001 · 2026-12-17 06:00 生成')
  assert.equal(meta('2026-12-17T06:00:05+08:00'), '编号 AIR-M01-0001 · 2026-12-17 06:00 生成')
  assert.equal(meta('2026-12-31T16:30:00Z'), '编号 AIR-M01-0001 · 2027-01-01 00:30 生成')
  assert.equal(meta('不是时间'), '编号 AIR-M01-0001')
  assert.equal(meta(null), '编号 AIR-M01-0001')
})

test('读身份级报告列表', async () => {
  const page = loadPage()
  await page.onShow()
  assert.deepEqual(page.gets, ['/insurer/ai-reports'])
  assert.equal(page.data.list.items.length, 1)
})

test('查看不带菜单，下载带菜单', async () => {
  const page = loadPage({ download: async () => '/tmp/a.pdf' })
  await page.onShow()
  await page.view(tap('r1'))
  assert.equal(wx.openDocument.lastCall.showMenu, false)
  assert.equal(wx.openDocument.lastCall.fileType, 'pdf')
  assert.equal(wx.showModal.calls.length, 0)
  await page.download(tap('r1'))
  assert.equal(wx.openDocument.lastCall.showMenu, true)
  assert.match(wx.showModal.lastCall.content, /打开后点右上角，可以保存到手机或转发/)
  assert.equal(page.data.opening, '')
})

test('打开系统预览带来的 onHide / onShow 不整页重读', async () => {
  const page = loadPage()
  await page.onShow()
  global.wx.openDocument = options => { page.onHide(); page.onShow(); options.success({}) }
  await page.view(tap('r1'))
  assert.equal(page.gets.length, 1)
})

test('报告被撤下（404）：提示看不到并刷新列表', async () => {
  let rows = [station()]
  const gone = Object.assign(new Error('这个文件现在看不到了'), { status: 404, reason_code: 'RESOURCE_NOT_FOUND' })
  const page = loadPage({ download: async () => { throw gone }, list: () => ({ items: rows }) })
  await page.onShow()
  rows = []
  await page.view(tap('r1'))
  assert.match(wx.showToast.lastCall.title, /看不到了/)
  assert.equal(page.gets.length, 2)
  assert.equal(page.data.list.items.length, 0)
  assert.equal(page.data.list.foot.text, '还没有 AI 分析报告。每期结束后的第二天早上 6 点自动生成。')
  assert.equal(page.data.opening, '')
})

test('底部切换第四项是“报告”，排在“预警”后面；分包登记了报告页', () => {
  let comp
  global.Component = v => { comp = v }
  delete require.cache[path.join(root, 'components/tabs/index.js')]
  require(path.join(root, 'components/tabs/index.js'))
  assert.deepEqual(comp.data.items.map(i => i.text), ['首页', '预警', '报告', '我的'])
  assert.equal(comp.data.items[2].url, '/insurer/reports/index')
  const app = JSON.parse(fs.readFileSync(path.join(root, '../app.json'), 'utf8'))
  assert.ok(app.subPackages.find(s => s.root === 'insurer').pages.includes('reports/index'))
})
