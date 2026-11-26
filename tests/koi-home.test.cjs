// 工作台：锦鲤公司显示鱼池首页，水产公司和以前完全一样。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm, page } = require('./production-page-harness')

const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve() }
const PERMS = ['production.read', 'iot.telemetry.read', 'iot.alerts.read']
const pools = { ranges_version: 1, items: [{ unit_id: 'p1', name: '一号池', warn_count: 0, danger_count: 0 }, { unit_id: 'p2', name: '二号池', warn_count: 1, danger_count: 0 }] }
const board = unit => ({ unit: { unit_id: unit, name: unit }, summary: null, can_submit_manual: true, can_configure_alert: false,
  notices: [{ key: 'kh', level: 'WARN', text: 'KH 偏低' }],
  groups: [
    { key: 'core', title: '核心指标', items: [{ key: 'do', name: '溶解氧', unit: 'mg/L', state: 'OK', level: 'OK', value_text: '6.8', source: 'PROBE' }] },
    { key: 'important', title: '重要指标', items: [] },
    { key: 'stability', title: '稳定性', items: [] },
    { key: 'manual', title: '手工测试', items: [{ key: 'kh', name: 'KH', unit: 'mg/L', state: 'NOT_MEASURED', state_text: '还没测', level: null }] }] })
const overview = { scope: 'COMPANY', coverage: { selected_unit_count: 0 }, modules: { alerts: { state: 'AVAILABLE', total: 0, items: [] }, telemetry: { state: 'NO_DATA' }, production: { state: 'FORBIDDEN' }, photos: { state: 'FORBIDDEN' }, review: { state: 'FORBIDDEN' }, inventory: { state: 'FORBIDDEN' } }, units: { items: [], has_more: false } }

// 按小程序 Component 的方式装一个 koi-home 实例：properties 并进 data，方法绑到实例上。
function component(f) {
  let def
  const filename = path.join(__dirname, '../miniprogram/components/koi-home/index.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Component: d => { def = d }, console, require: name => name.endsWith('/farm') ? f : require(path.resolve(path.dirname(filename), name)) })
  const props = Object.fromEntries(Object.entries(def.properties || {}).map(([k, v]) => [k, v.value]))
  const c = { data: { ...props, ...structuredClone(def.data) }, setData(values, cb) { Object.assign(this.data, values); if (cb) cb() } }
  for (const [k, fn] of Object.entries(def.methods)) c[k] = fn.bind(c)
  return c
}

function setup(type, handler, platform = {}) {
  const boot = { organization: { business_type: type }, member: { permissions: PERMS }, units: [] }
  const h = farm((url, method, body) => url === '/bootstrap' ? boot : handler(url, method, body))
  h.f.session.save('bootstrap', boot)
  const p = page('home', h.f, platform), raw = p.setData
  p.setData = (values, cb) => { raw(values); if (cb) cb() }
  const koi = component(h.f)
  p.selectComponent = id => id === '#koi' ? koi : null
  return { ...h, p, koi }
}

test('水产公司：首页不变，仍读概览', async () => {
  const h = setup('AQUACULTURE', url => url.startsWith('/overview') ? overview : { items: [] })
  await h.p.reload(); await flush()
  assert.ok(!h.p.data.isKoi)
  assert.ok(h.requests.some(r => r.path.startsWith('/overview')))
  assert.ok(!h.requests.some(r => r.path.includes('/koi/')))
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/home/index.wxml'), 'utf8')
  assert.match(wxml, /<koi-home id="koi"[^>]*wx:if="\{\{isKoi\}\}"|wx:if="\{\{isKoi\}\}"[^>]*id="koi"/)
  assert.match(wxml, /wx:else/)
})

test('锦鲤公司：显示鱼池首页，读鱼池和看板，不读概览', async () => {
  const h = setup('KOI', url => url === '/koi/pools' ? pools : url.startsWith('/units/') && url.endsWith('/koi/board') ? board(url.split('/')[2]) : { items: [] })
  await h.p.reload(); await flush()
  assert.equal(h.p.data.isKoi, true)
  assert.ok(h.requests.some(r => r.path === '/koi/pools'))
  assert.ok(h.requests.some(r => r.path === '/units/p1/koi/board'))
  assert.ok(!h.requests.some(r => r.path.startsWith('/overview')))
  const d = h.koi.data
  assert.equal(d.unitId, 'p1')
  assert.equal(d.pools.length, 2)
  assert.deepEqual(d.groups.map(g => g.hint), ['探头自动监测', '装了探头就有读数', '系统自动算', '试剂盒测完填数'])
  assert.equal(d.summary, null)
  assert.equal(d.notices[0].text, 'KH 偏低')

  // 切鱼池只重读看板
  await h.koi.switchPool({ currentTarget: { dataset: { id: 'p2' } } }); await flush()
  assert.equal(h.koi.data.unitId, 'p2')
  assert.ok(h.requests.some(r => r.path === '/units/p2/koi/board'))

  // 点格子一律进指标详情（手工组也是，详情页有“去填数”）
  h.koi.openTile({ currentTarget: { dataset: { key: 'do', group: 'core' } } })
  h.koi.openTile({ currentTarget: { dataset: { key: 'kh', group: 'manual' } } })
  h.koi.openAlerts()
  assert.ok(h.routes[0].startsWith('/koi/metric/index?') && h.routes[0].includes('unit_id=p2') && h.routes[0].includes('key=do'))
  assert.ok(h.routes[1].startsWith('/koi/metric/index?') && h.routes[1].includes('unit_id=p2') && h.routes[1].includes('key=kh'))
})

test('锦鲤公司：没有鱼池时提示去添加，不读看板', async () => {
  const h = setup('KOI', url => url === '/koi/pools' ? { items: [] } : { items: [] })
  await h.p.reload(); await flush()
  assert.equal(h.koi.data.empty, true)
  assert.ok(!h.requests.some(r => r.path.endsWith('/koi/board')))
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/components/koi-home/index.wxml'), 'utf8')
  assert.match(wxml, /还没有鱼池，请管理员到‘我的 → 鱼池管理’里添加/)
  assert.match(wxml, /今天的摘要还没生成/)
  assert.match(wxml, /AI 生成，仅供参考/)
})

test('锦鲤公司：有人申请加入时首页照样显示提醒条，提醒条不在水产专属块里', async () => {
  const h = setup('KOI', url => url === '/me/member-authority' ? { kind: 'SUPER_ADMIN', pending_count: 2, assignable_roles: [] } : url === '/koi/pools' ? pools : url.endsWith('/koi/board') ? board('p1') : { items: [] })
  await h.p.loadApprovals(); await h.p.reload(); await flush()
  assert.equal(h.p.data.isKoi, true)
  assert.equal(h.p.data.approvalCount, 2)
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/home/index.wxml'), 'utf8')
  const banner = wxml.indexOf('class="approval-banner"'), koi = wxml.indexOf('<koi-home'), other = wxml.indexOf('wx:else')
  assert.ok(banner > 0 && banner < koi && koi < other)
  // 水产工作台不加下拉刷新
  assert.ok(!/enablePullDownRefresh/.test(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/home/index.json'), 'utf8')))
  assert.ok(!/onPullDownRefresh/.test(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/home/index.js'), 'utf8')))
})

test('切鱼池失败时不把上一个鱼池的水质挂在新鱼池名下', async () => {
  let fail = false
  const h = setup('KOI', url => {
    if (url === '/koi/pools') return pools
    if (url === '/units/p2/koi/board' && fail) throw Object.assign(new Error('看板读取失败'), { status: 503 })
    return url.endsWith('/koi/board') ? board(url.split('/')[2]) : { items: [] }
  })
  await h.p.reload(); await flush()
  assert.equal(h.koi.data.groups.length, 4)
  fail = true
  await h.koi.switchPool({ currentTarget: { dataset: { id: 'p2' } } }); await flush()
  assert.equal(h.koi.data.unitId, 'p2')
  assert.ok(h.koi.data.error)
  // 组件在 vm 里跑，数组跨上下文，按长度比
  assert.equal(h.koi.data.groups.length, 0)
  assert.equal(h.koi.data.notices.length, 0)
  assert.equal(h.koi.data.summary, null)
  assert.equal(h.koi.data.boardLoading, false)
})

test('整页读取中不能切鱼池；摘要标签只有 AI 摘要才带“· AI”', async () => {
  const h = setup('KOI', url => url === '/koi/pools' ? pools : url.endsWith('/koi/board') ? board(url.split('/')[2]) : { items: [] })
  await h.p.reload(); await flush()
  const before = h.requests.length
  h.koi.setData({ loading: true })
  await h.koi.switchPool({ currentTarget: { dataset: { id: 'p2' } } }); await flush()
  assert.equal(h.requests.length, before)
  assert.equal(h.koi.data.unitId, 'p1')
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/components/koi-home/index.wxml'), 'utf8')
  assert.match(wxml, /今日摘要<text wx:if="\{\{summary\.ai\}\}"> · AI<\/text>/)
  assert.doesNotMatch(wxml, /今日摘要 · AI/)
})


test('导航栏标题：锦鲤公司首页叫“鱼池”；水产公司不改标题；从锦鲤切回水产改回“工作台”', async () => {
  const titles = []
  const platform = { setNavigationBarTitle: x => titles.push(x.title) }
  const koi = setup('KOI', url => url === '/koi/pools' ? pools : url.endsWith('/koi/board') ? board('p1') : { items: [] }, platform)
  await koi.p.reload(); await flush()
  assert.deepEqual(titles, ['鱼池'])
  titles.length = 0
  const aqua = setup('AQUACULTURE', url => url.startsWith('/overview') ? overview : { items: [] }, platform)
  await aqua.p.reload(); await flush()
  assert.deepEqual(titles, [])
  // 同一个页面实例：先是锦鲤公司，再切到水产公司
  koi.f.session.save('bootstrap', { organization: { business_type: 'AQUACULTURE' }, member: { permissions: PERMS }, units: [] })
  koi.respond((url) => url === '/bootstrap' ? { organization: { business_type: 'AQUACULTURE' }, member: { permissions: PERMS }, units: [] } : url.startsWith('/overview') ? overview : { items: [] })
  await koi.p.reload(); await flush()
  assert.equal(koi.p.data.isKoi, false)
  assert.deepEqual(titles, ['工作台'])
})
