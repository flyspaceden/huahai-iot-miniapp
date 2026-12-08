// 锦鲤月度报告：首页入口按列表接口 200/404 显示、列表文字和能不能点、页面打开 PDF 与没有权限。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm, failure, deferred } = require('./production-page-harness')
const km = require('../miniprogram/services/koi-monthly')

const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
const ROOT = path.join(__dirname, '../miniprogram')
const LIST = { can_download: false, items: [
  { month: '2026-11', state: 'READY', asset_id: 'a1', generated_at: 'x' },
  { month: '2026-10', state: 'EMPTY', asset_id: null, generated_at: 'x' },
  { month: '2026-09', state: 'PENDING', asset_id: null, generated_at: null }] }

// 装一个 koi-home 组件实例（照 koi-home.test.cjs）
function home(handler) {
  const boot = { organization: { business_type: 'KOI' }, member: { permissions: ['production.read'] }, units: [] }
  const h = farm((url, method, body) => url === '/bootstrap' ? boot : url === '/koi/pools' ? { items: [{ unit_id: 'p1', name: '一号池' }] } : url === '/units/p1/koi/board' ? { unit: { unit_id: 'p1', name: '一号池' }, groups: [], notices: [] } : handler(url, method, body))
  h.f.session.save('bootstrap', boot)
  globalThis.wx = { getStorageSync: () => undefined, setStorageSync() {} }
  let def
  const filename = path.join(ROOT, 'components/koi-home/index.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Component: d => { def = d }, console, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const c = { data: { ...Object.fromEntries(Object.entries(def.properties || {}).map(([k, v]) => [k, v.value])), ...structuredClone(def.data) }, setData(values) { Object.assign(this.data, values) } }
  for (const [k, fn] of Object.entries(def.methods)) c[k] = fn.bind(c)
  def.lifetimes.attached.call(c)
  return { ...h, c, def }
}
const monthlyCalls = h => h.requests.filter(r => r.path === '/koi/monthly-reports').length

test('首页入口：列表接口 200 才显示，404 不显示也不报错；同一账号公司只问一次', async () => {
  const h = home(url => url === '/koi/monthly-reports' ? { can_download: true, items: [] } : { items: [] })
  await h.c.reload(); await flush()
  assert.equal(h.c.data.canMonthly, true)
  assert.equal(h.c.data.error, '')
  await h.c.reload(); await flush()
  assert.equal(monthlyCalls(h), 1)
  h.c.openMonthly()
  assert.deepEqual(h.routes, ['/koi/monthly/index'])
  const wxml = fs.readFileSync(path.join(ROOT, 'components/koi-home/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{canMonthly\}\}"[^>]*bindtap="openMonthly"[^>]*><text>月度报告<\/text>/)

  const n = home(url => { if (url === '/koi/monthly-reports') throw failure('NOT_FOUND', 404); return { items: [] } })
  await n.c.reload(); await flush()
  assert.equal(monthlyCalls(n), 1)
  assert.equal(n.c.data.canMonthly, false)
  assert.equal(n.c.data.error, '')
  n.c.openMonthly()
  assert.deepEqual(n.routes, [])
})

test('首页入口：网络抖动等其他错误不算问过，下次刷新再问；404 之后不再问', async () => {
  let n = 0
  const h = home(url => { if (url !== '/koi/monthly-reports') return { items: [] }; n++; if (n === 1) throw failure('UPSTREAM_UNAVAILABLE', 503); return { can_download: false, items: [] } })
  await h.c.reload(); await flush()
  assert.equal(h.c.data.canMonthly, false)
  assert.equal(h.c.data.error, '')
  await h.c.reload(); await flush()
  assert.equal(monthlyCalls(h), 2)
  assert.equal(h.c.data.canMonthly, true)
  await h.c.reload(); await flush()
  assert.equal(monthlyCalls(h), 2)

  const d = home(url => { if (url === '/koi/monthly-reports') throw failure('NOT_FOUND', 404); return { items: [] } })
  await d.c.reload(); await flush()
  await d.c.reload(); await flush()
  assert.equal(monthlyCalls(d), 1)
  assert.equal(d.c.data.canMonthly, false)
})

test('首页入口：换公司后重新问，旧结果丢弃', async () => {
  const gate = deferred()
  const h = home(url => url === '/koi/monthly-reports' ? gate.promise : { items: [] })
  await h.c.reload(); await flush()
  h.f.session.select({}, { organization_id: 'company-b', name: '测试公司B' })
  gate.resolve({ can_download: true, items: [] }); await flush()
  assert.equal(h.c.data.canMonthly, false)
  h.respond(url => url === '/bootstrap' ? { organization: { business_type: 'KOI' }, member: { permissions: [] }, units: [] } : url === '/koi/pools' ? { items: [] } : url === '/koi/monthly-reports' ? { can_download: false, items: [] } : { items: [] })
  await h.c.reload(); await flush()
  assert.equal(monthlyCalls(h), 2)
  assert.equal(h.c.data.canMonthly, true)
})

test('列表显示文字和能不能点', () => {
  const v = km.view(LIST)
  assert.deepEqual(v.items.map(i => [i.title, i.stateText, i.openable]), [
    ['2026 年 11 月', '已生成', true], ['2026 年 10 月', '本月没有数据，未生成报告', false], ['2026 年 9 月', '生成中', false]])
  assert.equal(v.canDownload, false)
  const w = km.view({ can_download: true, items: [{ month: '2026-08', state: 'FAILED', asset_id: null }, { month: '2026-07', state: 'READY', asset_id: null }] })
  assert.deepEqual(w.items.map(i => [i.stateText, i.openable]), [['生成失败', false], ['已生成', false]])
  assert.equal(w.canDownload, true)
  assert.deepEqual(km.view(null), { canDownload: false, items: [] })
})

test('首页入口：问到一半刷新或组件离开，没回来的那次作废，刷新时重新问，入口不会卡住', async () => {
  const gates = []
  const h = home(url => { if (url !== '/koi/monthly-reports') return { items: [] }; const g = deferred(); gates.push(g); return g.promise })
  await h.c.reload(); await flush()
  assert.equal(monthlyCalls(h), 1)
  // 第一次一直没回来：刷新照样再问
  await h.c.reload(); await flush()
  assert.equal(monthlyCalls(h), 2)
  gates[1].resolve({ can_download: false, items: [] }); await flush()
  assert.equal(h.c.data.canMonthly, true)
  // 作废的那次后来才回 404，不改入口
  gates[0].reject(failure('NOT_FOUND', 404)); await flush()
  assert.equal(h.c.data.canMonthly, true)
  await h.c.reload(); await flush()
  assert.equal(monthlyCalls(h), 2)

  // 组件离开时还在问：之后回来的结果丢弃
  const g = deferred()
  const d = home(url => url === '/koi/monthly-reports' ? g.promise : { items: [] })
  await d.c.reload(); await flush()
  d.def.lifetimes.detached.call(d.c)
  g.resolve({ can_download: true, items: [] }); await flush()
  assert.equal(d.c.data.canMonthly, false)
})

function monthlyPage(handler, { realDownload = false } = {}) {
  const h = farm(url => url === '/bootstrap' ? { organization: { business_type: 'KOI' }, member: { permissions: [] }, units: [] } : handler(url))
  h.f.session.save('bootstrap', { organization: { business_type: 'KOI' }, member: { permissions: [] }, units: [] })
  const downloads = [], docs = []
  if (!realDownload) h.f.files.download = (assetId, opts) => { downloads.push([assetId, opts.purpose]); return Promise.resolve('/tmp/' + assetId) }
  const wx = { setNavigationBarTitle() {}, showToast() {}, openDocument: x => { docs.push(x); x.success() } }
  let def
  const filename = path.join(ROOT, 'koi/monthly/index.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx, console, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = { ...def, data: structuredClone(def.data) }
  p.setData = values => { Object.assign(p.data, values) }
  return { ...h, p, downloads, docs }
}

test('页面：点已生成的一行用 VIEW 打开，不能下载时不显示分享菜单；404 显示没有查看权限', async () => {
  const h = monthlyPage(url => url === '/koi/monthly-reports' ? LIST : { items: [] })
  await h.p.onShow(); await flush()
  assert.equal(h.p.data.items.length, 3)
  assert.equal(h.p.data.error, '')
  // 不能点的行点了没反应
  await h.p.open({ currentTarget: { dataset: { month: '2026-10' } } })
  assert.deepEqual(h.downloads, [])
  const opening = h.p.open({ currentTarget: { dataset: { month: '2026-11' } } })
  assert.equal(h.p.data.opening, '2026-11')
  // 打开中再点不重复下载
  await h.p.open({ currentTarget: { dataset: { month: '2026-11' } } })
  await opening; await flush()
  assert.deepEqual(h.downloads, [['a1', 'VIEW']])
  assert.equal(h.docs.length, 1)
  assert.equal(h.docs[0].filePath, '/tmp/a1')
  assert.equal(h.docs[0].showMenu, false)
  assert.equal(h.p.data.opening, '')

  // 能下载：用 DOWNLOAD 并显示分享菜单
  const d = monthlyPage(url => url === '/koi/monthly-reports' ? { ...LIST, can_download: true } : { items: [] })
  await d.p.onShow(); await flush()
  await d.p.open({ currentTarget: { dataset: { month: '2026-11' } } }); await flush()
  assert.deepEqual(d.downloads, [['a1', 'DOWNLOAD']])
  assert.equal(d.docs[0].showMenu, true)

  const n = monthlyPage(url => { if (url === '/koi/monthly-reports') throw failure('NOT_FOUND', 404); return { items: [] } })
  await n.p.onShow(); await flush()
  assert.equal(n.p.data.error, '没有查看权限')
  assert.equal(n.p.data.items.length, 0)
  assert.equal(n.p.data.denied, true)
  const wxml = fs.readFileSync(path.join(ROOT, 'koi/monthly/index.wxml'), 'utf8')
  assert.match(wxml, /<button wx:if="\{\{!denied\}\}" bindtap="reload"/)
})

test('页面：出错可重试，空列表提示每月 1 号自动生成', async () => {
  let n = 0
  const h = monthlyPage(url => { if (url !== '/koi/monthly-reports') return { items: [] }; n++; if (n === 1) throw failure('UPSTREAM_UNAVAILABLE', 503); return { can_download: false, items: [] } })
  await h.p.onShow(); await flush()
  assert.ok(h.p.data.error)
  assert.equal(h.p.data.denied, false)
  await h.p.reload(); await flush()
  assert.equal(h.p.data.error, '')
  assert.equal(h.p.data.loaded, true)
  assert.equal(h.p.data.items.length, 0)
  const wxml = fs.readFileSync(path.join(ROOT, 'koi/monthly/index.wxml'), 'utf8')
  assert.match(wxml, /还没有月度报告，每月 1 号会自动生成上个月的/)
  assert.match(wxml, /正在打开…/)
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  assert.ok(app.subPackages.find(s => s.root === 'koi').pages.includes('monthly/index'))
})

test('页面：打开报告遇到 401/403 交给统一处理，其他错误照旧显示打不开', async () => {
  // 401：接口层已退出登录，本页清空并显示登录失效提示（再读取时由 requireCompany 回登录页）
  const e = monthlyPage(url => { if (url === '/koi/monthly-reports') return LIST; if (url === '/media/a1/access-url') throw failure('AUTH_INVALID', 401); return { items: [] } }, { realDownload: true })
  await e.p.onShow(); await flush()
  await e.p.open({ currentTarget: { dataset: { month: '2026-11' } } }); await flush()
  assert.equal(e.p.data.error, '权限或范围已变化')
  assert.equal(e.p.data.items.length, 0)
  assert.equal(e.p.data.opening, '')
  assert.equal(e.p.data.denied, false)
  assert.ok(!e.f.session.snapshot().userId)

  // 403：当前账号没有这项权限，清空列表，不显示重试
  const d = monthlyPage(url => { if (url === '/koi/monthly-reports') return LIST; if (url === '/media/a1/access-url') throw failure('SCOPE_FORBIDDEN', 403); return { items: [] } }, { realDownload: true })
  await d.p.onShow(); await flush()
  await d.p.open({ currentTarget: { dataset: { month: '2026-11' } } }); await flush()
  assert.equal(d.p.data.error, '权限或范围已变化')
  assert.equal(d.p.data.items.length, 0)
  assert.equal(d.p.data.denied, true)
  assert.equal(d.p.data.opening, '')

  // 其他错误：照旧显示“报告暂时打不开”，列表保留
  const o = monthlyPage(url => { if (url === '/koi/monthly-reports') return LIST; if (url === '/media/a1/access-url') throw failure('UPSTREAM_UNAVAILABLE', 503); return { items: [] } }, { realDownload: true })
  await o.p.onShow(); await flush()
  await o.p.open({ currentTarget: { dataset: { month: '2026-11' } } }); await flush()
  assert.equal(o.p.data.error, '报告暂时打不开')
  assert.equal(o.p.data.items.length, 3)
  assert.equal(o.p.data.opening, '')
})
