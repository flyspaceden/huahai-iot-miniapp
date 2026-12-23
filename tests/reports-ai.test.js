// 养殖公司“报告”页：AI 分析报告第三个切换项
const assert = require('node:assert/strict'), test = require('node:test'), fs = require('node:fs'), path = require('node:path')
const { farm, page } = require('./production-page-harness')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const options = { permissions: { can_read: true, can_generate: false, can_download: true, can_read_lab: false, can_edit_lab: false, can_read_standards: false, can_configure_standards: false }, unit_options: [], batch_options: [] }
const ITEM = { report_id: 'r1', asset_id: 'a1', station_id: 's1', station_name: '示例基地', title: '承保基地月度AI分析报告', period_label: '2026-11-17 至 2026-12-16（保险期第 1 个月）', report_no: 'AIC-M01-20261117-77B2D0', version: 1, generated_at: '2026-12-17T06:00:05+08:00' }
const ENABLED = { enabled: true, can_download: true, items: [ITEM] }
async function loadReportsPage({ allowError = false, query = {}, aiReports, canRead = true, perms = ['reports.read', 'reports.download'], aiDelay = null, batches = [] }) {
  const fx = farm(path => {
    if (path === '/quality-report-options') return { ...options, batch_options: batches, permissions: { ...options.permissions, can_read: canRead } }
    if (path.startsWith('/quality-reports?')) return { items: [], has_more: false, next_cursor: null }
    if (path === '/ai-reports') return Promise.resolve(aiDelay).then(() => { if (aiReports instanceof Error) throw aiReports; return aiReports })
    throw Error('意外请求 ' + path)
  })
  fx.permissions(perms)
  const blocks = []; const block = fx.f.session.blockAuthorization.bind(fx.f.session); fx.f.session.blockAuthorization = () => { blocks.push(1); return block() }
  const files = { calls: [], get lastCall() { return this.calls.at(-1) } }
  fx.f.files.download = async (assetId, opts) => { files.calls.push({ assetId, ...opts }); return '/tmp/ai.pdf' }
  const docs = { calls: [], get lastCall() { return this.calls.at(-1) } }
  const p = page('reports', fx.f, { getNetworkType: o => o.success({ networkType: 'wifi' }), openDocument: o => { docs.calls.push(o); o.success() } })
  p.onLoad(query); await p.onShow(); await wait(0)
  if (!allowError) assert.equal(p.data.error || '', '', '页面读取：' + p.data.error)
  return { p, fx, files, blocks, wx: { openDocument: docs } }
}
const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/reports/index.wxml'), 'utf8')

test('没开通：没有第三个切换项，也不出现任何“未开通”', async () => {
  const { p, fx } = await loadReportsPage({ aiReports: { enabled: false, can_download: true, items: [] } })
  assert.ok(fx.requests.some(r => r.path === '/ai-reports'))
  assert.equal(p.data.aiEnabled, false); assert.equal(p.data.aiTab, false); assert.equal(p.data.aiError, '')
  assert.ok(!JSON.stringify(p.data).includes('未开通'))
  assert.ok(!wxml.includes('未开通') && !wxml.includes('保险'), '页面文字里不出现“未开通”“保险”')
  assert.match(wxml, /<button wx:if="\{\{aiEnabled\}\}"[^>]*bindtap="aiMode"[^>]*>AI 分析报告<\/button>/)
})

test('接口还没有（404）或没有权限（403）：照旧，不提示', async () => {
  for (const status of [403, 404]) {
    const { p } = await loadReportsPage({ aiReports: Object.assign(Error('不存在'), { status, reason_code: 'RESOURCE_NOT_FOUND' }) })
    assert.equal(p.data.aiEnabled, false); assert.equal(p.data.aiError, ''); assert.equal(p.data.error || '', '')
  }
})

test('报告目录说不能看报告（can_read=false）：不读这个接口，页面照旧', async () => {
  const { p, fx } = await loadReportsPage({ aiReports: ENABLED, canRead: false, perms: ['reports.read', 'reports.download'] })
  assert.ok(!fx.requests.some(r => r.path === '/ai-reports')); assert.equal(p.data.aiEnabled, false)
})

test('非负责人：权限码里没有 reports.read，但报告目录说能看报告，开通后有这一项', async () => {
  const { p, fx } = await loadReportsPage({ aiReports: ENABLED, perms: ['reports.generate'] })
  assert.ok(!fx.f.permissions()['reports.read'])
  assert.ok(fx.requests.some(r => r.path === '/ai-reports')); assert.equal(p.data.aiEnabled, true)
  await p.aiMode(); assert.equal(p.data.aiTab, true); assert.equal(p.data.aiGroups[0].title, '示例基地')
})

test('开通后显示切换项，切过去按基地列出，切回塘口报告', async () => {
  const { p } = await loadReportsPage({ aiReports: ENABLED })
  assert.equal(p.data.aiEnabled, true); assert.equal(p.data.aiTab, false, '默认仍在塘口报告')
  await p.aiMode()
  assert.equal(p.data.aiTab, true); assert.equal(p.data.aiGroups[0].title, '示例基地'); assert.equal(p.data.aiCanDownload, true)
  await p.mode({ currentTarget: { dataset: { mode: 'POND' } } })
  assert.equal(p.data.aiTab, false); assert.equal(p.data.mode, 'POND')
})

test('一个基地的报告多了：先露最近三份，点“展开全部”看其余的，再点收起', async () => {
  const item = ENABLED.items[0]
  const items = Array.from({ length: 5 }, (_, i) => ({ ...item, report_id: 'r' + i, asset_id: 'a' + i, period_label: '第 ' + (5 - i) + ' 期' }))
  const { p } = await loadReportsPage({ aiReports: { ...ENABLED, items } })
  await p.aiMode()
  const group = () => p.data.aiGroups[0], tap = () => p.aiMore({ currentTarget: { dataset: { key: group().key } } })
  assert.deepEqual([group().rows.length, group().total, group().expanded], [3, 5, false])
  tap(); assert.deepEqual([group().rows.length, group().expanded], [5, true])
  tap(); assert.equal(group().rows.length, 3)
})

test('下载按权限带菜单', async () => {
  const { p, files, wx } = await loadReportsPage({ aiReports: ENABLED })
  await p.aiView({ currentTarget: { dataset: { asset: 'a1' } } })
  assert.deepEqual([files.lastCall.purpose, wx.openDocument.lastCall.showMenu], ['VIEW', false])
  await p.aiDownload({ currentTarget: { dataset: { asset: 'a1' } } })
  assert.deepEqual([files.lastCall.purpose, wx.openDocument.lastCall.showMenu], ['DOWNLOAD', true])
  assert.equal(files.lastCall.assetId, 'a1'); assert.equal(p.data.aiOpening, '')
  await p.aiView({ currentTarget: { dataset: { asset: 'other' } } })
  assert.equal(files.calls.length, 2, '不在列表里的文件不打开')
})

test('没有下载权限：只能查看', async () => {
  const { p, files } = await loadReportsPage({ aiReports: { ...ENABLED, can_download: false } })
  await p.aiDownload({ currentTarget: { dataset: { asset: 'a1' } } })
  assert.equal(files.calls.length, 0); assert.equal(p.data.aiCanDownload, false)
  assert.match(wxml, /<button wx:if="\{\{aiCanDownload\}\}"[^>]*bindtap="aiDownload"/)
})

test('/ai-reports 返回 403 不会锁住公司授权（走真实 api.js）', async () => {
  const forbidden = Object.assign(Error('没有权限'), { status: 403, reason_code: 'PERMISSION_DENIED' })
  const { p, fx, blocks } = await loadReportsPage({ aiReports: forbidden })
  assert.ok(fx.requests.some(r => r.path === '/ai-reports'))
  assert.equal(blocks.length, 0, '没有调用 blockAuthorization')
  assert.equal(p.data.aiEnabled, false); assert.equal(p.data.error || '', '')
  assert.ok(fx.f.permissions()['reports.read'], '权限资料仍可读取')
  // 对照：别的接口 403 照旧会锁
  fx.respond(() => { throw Object.assign(Error('没有权限'), { status: 403, reason_code: 'PERMISSION_DENIED' }) })
  await assert.rejects(fx.f.api.get('/quality-reports?limit=1'))
  assert.equal(blocks.length, 1)
})

test('/ai-reports 读得慢不拖住原有报告页', async () => {
  let release; const gate = new Promise(resolve => { release = resolve })
  const { p } = await loadReportsPage({ aiReports: ENABLED, aiDelay: gate })
  assert.equal(p.data.loading, false, '原页面已读完'); assert.equal(p.data.aiEnabled, false)
  release(); await wait(0); await wait(0)
  assert.equal(p.data.aiEnabled, true)
})

test('原批次已不存在、页面提前结束读取时，AI 分析报告照样读取', async () => {
  const { p, fx } = await loadReportsPage({ allowError: true, query: { batch_id: '00000000-0000-4000-8000-000000000099' }, aiReports: ENABLED })
  assert.equal(p.data.error, '原批次已不在当前授权目录，请重新选择')
  assert.ok(!fx.requests.some(r => r.path.startsWith('/quality-reports?')), '原有列表确实没读')
  assert.ok(fx.requests.some(r => r.path === '/ai-reports')); assert.equal(p.data.aiEnabled, true)
})

test('停在 AI 分析报告时，重新读取或关掉 PDF 回来后仍停在这一项', async () => {
  const { p } = await loadReportsPage({ aiReports: ENABLED })
  await p.aiMode(); assert.equal(p.data.aiTab, true)
  await p.reload(); await wait(0); await wait(0)
  assert.equal(p.data.aiTab, true, '重新读取后')
  p.onHide(); await p.onShow(); await wait(0); await wait(0)
  assert.equal(p.data.aiTab, true, '回到页面后')
  await p.mode({ currentTarget: { dataset: { mode: 'POND' } } })
  await p.reload(); await wait(0); await wait(0)
  assert.equal(p.data.aiTab, false, '切回塘口报告后不再自动跳过去')
})

test('养殖报告：触底接着读，搜索带着塘口条件；从详情回来还在原处', async () => {
  const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const report = n => ({ report_id: id(n), report_type: 'POND_PERIOD', title: '报告' + n, unit_id: id(999), batch_id: null, unit_ids: [id(999)], date_from: '2026-11-01', date_to: '2026-11-30', time_zone: 'Asia/Shanghai', latest_version: 1, pending_update: false, update_state: 'CURRENT', current_job_id: null, last_job_id: null, update_error: '' })
  const { p, fx } = await loadReportsPage({ aiReports: { enabled: false, items: [] } })
  fx.respond(route => {
    if (route === '/quality-report-options') return options
    if (route === '/ai-reports') return { enabled: false, items: [] }
    const q = new URL('https://t.invalid' + route).searchParams, from = Number(q.get('offset')), limit = Number(q.get('limit'))
    return { items: Array.from({ length: Math.min(limit, 45 - from) }, (_, i) => report(from + i + 1)), total: 45, has_more: from + limit < 45, next_cursor: null }
  })
  await p.changeList({ currentTarget: { dataset: { list: 'reports' } }, detail: { type: 'pick', values: { time: '2026-11-01~2026-11-30' } } })
  assert.match(fx.requests.at(-1).path, /report_type=POND_PERIOD.*date_from=2026-11-01&date_to=2026-11-30/); assert.match(fx.requests.at(-1).path, /sort=-created_at/)
  await p.onReachBottom(); assert.equal(p.data.reports.items.length, 40)
  p.onHide(); await p.onShow(); assert.equal(p.data.reports.items.length, 40); assert.equal(p.data.reports.bar.picked, 1)
})
