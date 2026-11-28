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
// lifetimes / pageLifetimes 挂在 c.lifetimes / c.pageLifetimes 上，测试里手动调；globals 可注入 getCurrentPages 等。
function component(f, globals = {}) {
  let def
  const filename = path.join(__dirname, '../miniprogram/components/koi-home/index.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { ...globals, Component: d => { def = d }, console, require: name => name.endsWith('/farm') ? f : require(path.resolve(path.dirname(filename), name)) })
  const props = Object.fromEntries(Object.entries(def.properties || {}).map(([k, v]) => [k, v.value]))
  const c = { data: { ...props, ...structuredClone(def.data) }, setData(values, cb) { Object.assign(this.data, values); if (cb) cb() } }
  for (const [k, fn] of Object.entries(def.methods)) c[k] = fn.bind(c)
  const bind = o => Object.fromEntries(Object.entries(o || {}).map(([k, fn]) => [k, fn.bind(c)]))
  c.lifetimes = bind(def.lifetimes); c.pageLifetimes = bind(def.pageLifetimes)
  return c
}

function setup(type, handler, platform = {}, globals = {}, perms = PERMS) {
  const boot = { organization: { business_type: type }, member: { permissions: perms }, units: [] }
  const h = farm((url, method, body) => url === '/bootstrap' ? boot : handler(url, method, body))
  h.f.session.save('bootstrap', boot)
  const p = page('home', h.f, platform), raw = p.setData
  p.setData = (values, cb) => { raw(values); if (cb) cb() }
  const koi = component(h.f, globals)
  koi.lifetimes.attached()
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
  await h.koi.switchTo('p2'); await flush()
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
  await h.koi.switchTo('p2'); await flush()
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
  await h.koi.switchTo('p2'); await flush()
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

// ---- 鱼池“点开再选”面板 + 指标组收起/展开 ----
const wxmlOf = () => fs.readFileSync(path.join(__dirname, '../miniprogram/components/koi-home/index.wxml'), 'utf8')
const manyPools = n => ({ items: Array.from({ length: n }, (_, i) => ({ unit_id: 'p' + (i + 1), name: (i + 1) + '号池', warn_count: i === 4 ? 2 : 0, danger_count: i === 6 ? 1 : 0 })) })
const tap = (id, ticket) => ({ currentTarget: { dataset: { id, ticket } } })
const alertBoard = unit => { const b = board(unit); b.groups[0].items.push({ key: 'ph', name: 'pH', state: 'OK', level: 'DANGER', value_text: '9.2' }, { key: 't', name: '水温', state: 'OK', level: 'WARN', value_text: '30' }); return b }

test('当前鱼池一行：多池可点开面板，排序危险>注意>正常，标“当前”；单池不可点', async () => {
  const bars = []
  const bar = { setPickerOpen: (owner, open) => bars.push(open) }
  const h = setup('KOI', url => url === '/koi/pools' ? { items: [{ unit_id: 'p1', name: '一号池', warn_count: 0, danger_count: 0 }, { unit_id: 'p2', name: '二号池', warn_count: 1, danger_count: 0 }, { unit_id: 'p3', name: '三号池', warn_count: 2, danger_count: 3 }] } : url.endsWith('/koi/board') ? board(url.split('/')[2]) : { items: [] },
    {}, { getCurrentPages: () => [{ getTabBar: () => bar }] })
  await h.p.reload(); await flush()
  const d = h.koi.data
  assert.equal(d.unitId, 'p1')
  assert.deepEqual({ ...d.unitStatus }, { text: '正常', tone: 'muted' })
  h.koi.openPools()
  assert.equal(h.koi.data.sheetOpen, true)
  assert.deepEqual(bars, [true])
  assert.deepEqual(h.koi.data.sheetPools.map(p => [p.unit_id, p.statusText, p.statusTone]), [['p3', '3 项危险', 'crit'], ['p2', '1 项注意', 'warn'], ['p1', '正常', 'muted']])
  assert.equal(h.koi.data.poolSearch, false)
  const wxml = wxmlOf()
  assert.match(wxml, /class="koi-current [^"]*" disabled="[^"]*" bindtap="openPools" aria-expanded="\{\{sheetOpen\}\}"/)
  // 收起按钮和取消按钮用 view（避开全局 .screen button 的 width:100%）
  assert.match(wxml, /<view class="koi-group-toggle"[^>]*aria-role="button"/)
  assert.match(wxml, /<view class="koi-sheet-cancel" bindtap="closePools" aria-role="button">取消<\/view>/)
  assert.match(wxml, /aria-role="dialog" aria-modal="true"/)
  assert.match(wxml, /aria-role="radio" aria-checked="\{\{item\.unit_id === unitId\}\}"/)
  assert.match(wxml, /class="koi-sheet-mask" catchtap="closePools" catchtouchmove="preventPageScroll"/)
  assert.match(wxml, /当前<\/text>/)
  assert.match(wxml, /选择鱼池/)
  assert.doesNotMatch(wxml, /koi-pools|koi-pool\b/)
  // 取消：关闭并还原底栏
  h.koi.closePools()
  assert.equal(h.koi.data.sheetOpen, false)
  assert.deepEqual(bars, [true, false])

  // 只有 1 口池：显示但不可点，openPools 不打开
  const one = setup('KOI', url => url === '/koi/pools' ? { items: [{ unit_id: 'p1', name: '一号池', warn_count: 0, danger_count: 0 }] } : url.endsWith('/koi/board') ? board('p1') : { items: [] })
  await one.p.reload(); await flush()
  one.koi.openPools()
  assert.equal(one.koi.data.sheetOpen, false)
  assert.match(wxml, /<view wx:else class="koi-current is-single">(?:(?!⌄|bindtap).)*<\/view>/s)
})

test('面板：选另一口池关闭并切池；选当前池只关闭；读取中不能打开', async () => {
  const h = setup('KOI', url => url === '/koi/pools' ? pools : url.endsWith('/koi/board') ? board(url.split('/')[2]) : { items: [] })
  await h.p.reload(); await flush()
  h.koi.openPools()
  let before = h.requests.length
  await h.koi.pickPool(tap('p1', h.koi.data.sheetTicket)); await flush()
  assert.equal(h.koi.data.sheetOpen, false)
  assert.equal(h.requests.length, before)
  assert.equal(h.koi.data.unitId, 'p1')
  h.koi.openPools()
  await h.koi.pickPool(tap('p2', h.koi.data.sheetTicket)); await flush()
  assert.equal(h.koi.data.sheetOpen, false)
  assert.equal(h.koi.data.unitId, 'p2')
  assert.ok(h.requests.some(r => r.path === '/units/p2/koi/board'))
  assert.deepEqual({ ...h.koi.data.unitStatus }, { text: '1 项注意', tone: 'warn' })
  // 旧票号（面板关了又开）不切
  h.koi.openPools(); const stale = h.koi.data.sheetTicket - 1
  before = h.requests.length
  await h.koi.pickPool(tap('p1', stale)); await flush()
  assert.equal(h.koi.data.sheetOpen, false)
  assert.equal(h.koi.data.unitId, 'p2')
  assert.equal(h.requests.length, before)
  // 读取中不打开，按钮 disabled + 弱化
  h.koi.setData({ boardLoading: true })
  h.koi.openPools()
  assert.equal(h.koi.data.sheetOpen, false)
  assert.match(wxmlOf(), /class="koi-current \{\{loading \|\| boardLoading \? 'is-busy' : ''\}\}" disabled="\{\{loading \|\| boardLoading\}\}"/)
  // 读取失败（fail）把 boardLoading 一并清掉，面板还能打开
  h.koi.fail(new Error('被打断'))
  assert.equal(h.koi.data.boardLoading, false)
  h.koi.openPools()
  assert.equal(h.koi.data.sheetOpen, true)
})

test('面板：超过 8 口池才有搜索，按池名包含匹配，搜不到显示“没有匹配的鱼池”，每次打开清空', async () => {
  const h8 = setup('KOI', url => url === '/koi/pools' ? manyPools(8) : url.endsWith('/koi/board') ? board(url.split('/')[2]) : { items: [] })
  await h8.p.reload(); await flush()
  h8.koi.openPools()
  assert.equal(h8.koi.data.poolSearch, false)

  const h = setup('KOI', url => url === '/koi/pools' ? manyPools(12) : url.endsWith('/koi/board') ? board(url.split('/')[2]) : { items: [] })
  await h.p.reload(); await flush()
  h.koi.openPools()
  assert.equal(h.koi.data.poolSearch, true)
  // 7 号池有危险排第一，5 号池有注意排第二，其余按接口顺序
  assert.deepEqual(h.koi.data.sheetPools.slice(0, 4).map(p => p.unit_id), ['p7', 'p5', 'p1', 'p2'])
  h.koi.searchPools({ detail: { value: ' 1 ' } })
  assert.deepEqual(h.koi.data.sheetPools.map(p => p.name), ['1号池', '10号池', '11号池', '12号池'])
  h.koi.searchPools({ detail: { value: '没有这口' } })
  assert.equal(h.koi.data.sheetPools.length, 0)
  assert.match(wxmlOf(), /没有匹配的鱼池/)
  assert.match(wxmlOf(), /wx:if="\{\{poolSearch\}\}" class="koi-sheet-search-row" catchtouchmove="preventPageScroll"/)
  assert.match(wxmlOf(), /class="koi-sheet-empty" catchtouchmove="preventPageScroll"/)
  h.koi.closePools(); h.koi.openPools()
  assert.equal(h.koi.data.poolQuery, '')
  assert.equal(h.koi.data.sheetPools.length, 12)
})

test('面板：账号/公司切换、页面隐藏、组件销毁时关闭并还原底栏；打开后会话变了点选只关闭不切', async () => {
  const bars = []
  const globals = { getCurrentPages: () => [{ getTabBar: () => ({ setPickerOpen: (owner, open) => bars.push(open) }) }] }
  const handler = url => url === '/koi/pools' ? pools : url.endsWith('/koi/board') ? board(url.split('/')[2]) : { items: [] }
  const h = setup('KOI', handler, {}, globals)
  await h.p.reload(); await flush()
  h.koi.openPools()
  assert.equal(bars[bars.length - 1], true)
  h.f.session.select({}, { organization_id: 'company-b', name: '测试公司B' })
  assert.equal(h.koi.data.sheetOpen, false)
  assert.equal(bars[bars.length - 1], false, '会话切换后底栏还原')

  const g = setup('KOI', handler, {}, globals)
  await g.p.reload(); await flush()
  g.koi.openPools(); const ticket = g.koi.data.sheetTicket
  g.koi.openScope = 'other-user:other-company:0'   // 模拟打开时的会话快照已不是当前会话
  const before = g.requests.length
  await g.koi.pickPool(tap('p2', ticket)); await flush()
  assert.equal(g.koi.data.sheetOpen, false)
  assert.equal(g.koi.data.unitId, 'p1')
  assert.equal(g.requests.length, before)

  g.koi.openPools(); assert.equal(bars[bars.length - 1], true)
  g.koi.pageLifetimes.hide()
  assert.equal(g.koi.data.sheetOpen, false)
  assert.equal(bars[bars.length - 1], false, '页面隐藏后底栏还原')
  g.koi.openPools()
  assert.equal(g.koi.data.sheetOpen, false, '页面隐藏期间不打开')
  g.koi.pageLifetimes.show(); g.koi.openPools()
  assert.equal(g.koi.data.sheetOpen, true)
  assert.equal(bars[bars.length - 1], true)
  g.koi.lifetimes.detached()
  assert.equal(g.koi.data.sheetOpen, false)
  assert.equal(bars[bars.length - 1], false, '组件销毁后底栏还原')
})

test('指标组：默认全部展开；收起后隐藏格子并显示危险/注意摘要；切鱼池和同会话 reload 保持；换公司回到全部展开', async () => {
  const h = setup('KOI', url => url === '/koi/pools' ? pools : url.endsWith('/koi/board') ? alertBoard(url.split('/')[2]) : { items: [] })
  await h.p.reload(); await flush()
  assert.deepEqual({ ...h.koi.data.collapsed }, {})
  assert.deepEqual(h.koi.data.groups.map(g => g.alertText), ['1 项危险 · 1 项注意', '', '', ''])
  assert.equal(h.koi.data.groups[0].alertTone, 'crit')
  h.koi.toggleGroup({ currentTarget: { dataset: { key: 'core' } } })
  assert.equal(h.koi.data.collapsed.core, true)
  const wxml = wxmlOf()
  assert.match(wxml, /<view wx:if="\{\{!collapsed\[group\.key\]\}\}" class="koi-grid">/)
  assert.match(wxml, /wx:if="\{\{collapsed\[group\.key\] && group\.alertText\}\}"/)
  assert.match(wxml, /aria-expanded="\{\{!collapsed\[group\.key\]\}\}"/)
  assert.match(wxml, /\{\{collapsed\[group\.key\] \? '展开' : '收起'\}\}/)
  assert.match(wxml, /koi-group-hint">\{\{group\.hint\}\}/)
  // 切鱼池保持收起
  await h.koi.switchTo('p2'); await flush()
  assert.equal(h.koi.data.unitId, 'p2')
  assert.equal(h.koi.data.collapsed.core, true)
  // 再点展开
  h.koi.toggleGroup({ currentTarget: { dataset: { key: 'core' } } })
  assert.equal(h.koi.data.collapsed.core, undefined)
  h.koi.toggleGroup({ currentTarget: { dataset: { key: 'manual' } } })
  // 同一会话 reload（如从指标详情返回触发 onShow）保留收起状态
  await h.koi.reload(); await flush()
  assert.deepEqual({ ...h.koi.data.collapsed }, { manual: true })
  // 换公司（会话快照变了）后回到全部展开
  h.f.session.select({}, { organization_id: 'company-b', name: '测试公司B' })
  await h.koi.reload(); await flush()
  assert.deepEqual({ ...h.koi.data.collapsed }, {})
  // 新建组件默认全部展开
  assert.deepEqual({ ...component(h.f).data.collapsed }, {})
})

// ---- 病害风险提示 ----
const RISK_TEXT = '水温 20℃ 处于高发温度段，同时溶解氧（注意）'
const risks = { version: 1, temp_text: '20', note: '根据水质条件给出的环境线索，不是诊断。',
  watch: ['khv', 'gill', 'a', 'b'].map(entry => ({ entry, name: entry === 'khv' ? '锦鲤疱疹病毒病' : entry, text: entry === 'khv' ? RISK_TEXT : entry + ' 原因', reasons: [] })),
  season: [{ entry: 'ich', name: '小瓜虫' }] }
const riskBoard = unit => ({ ...board(unit), disease_risks: unit === 'p1' ? risks : null })
const KNOW = [...PERMS, 'iot.knowledge.read']
const riskTap = (entry, kind) => ({ currentTarget: { dataset: { entry, kind } } })

test('病害风险：看板带 disease_risks 时组件有风险区数据；点需留意带 risk 进详情，点季节名称不带', async () => {
  const h = setup('KOI', url => url === '/koi/pools' ? pools : url.endsWith('/koi/board') ? riskBoard(url.split('/')[2]) : { items: [] }, {}, {}, KNOW)
  await h.p.reload(); await flush()
  const r = h.koi.data.risks
  assert.equal(r.has, true)
  assert.equal(h.koi.data.canKnowledge, true)
  assert.deepEqual(r.watch.map(x => x.entry), ['khv', 'gill', 'a'])
  assert.equal(r.moreWatch, 1)
  assert.equal(r.seasonText, '当前水温处于另外 1 种病害的高发温度段')
  assert.equal(r.note, '根据水质条件给出的环境线索，不是诊断。')
  h.koi.openRisk(riskTap('khv', 'watch'))
  assert.equal(h.routes[0], '/koi/disease/detail/index?id=khv&risk=' + encodeURIComponent(RISK_TEXT))
  h.koi.openRisk(riskTap('b', 'watch'))
  assert.equal(h.routes[1], '/koi/disease/detail/index?id=b&risk=' + encodeURIComponent('b 原因'))
  h.koi.openRisk(riskTap('ich', 'season'))
  assert.equal(h.routes[2], '/koi/disease/detail/index?id=ich')
  h.koi.openKnowledge()
  assert.equal(h.routes[3], '/koi/disease/index')
  // 展开：还有 N 条、季节名称列表；换鱼池后清空，展开状态不保留
  h.koi.showAllWatch(); h.koi.toggleSeason()
  assert.equal(h.koi.data.riskAllWatch, true)
  assert.equal(h.koi.data.riskSeasonOpen, true)
  await h.koi.switchTo('p2'); await flush()
  assert.equal(h.koi.data.risks.has, false)
  assert.equal(h.koi.data.riskAllWatch, false)
  assert.equal(h.koi.data.riskSeasonOpen, false)
  const wxml = wxmlOf()
  const summary = wxml.indexOf('class="koi-summary"'), risk = wxml.indexOf('class="koi-risk"'), notices = wxml.indexOf('class="koi-notices"')
  assert.ok(summary > 0 && summary < risk && risk < notices, '风险区在今日摘要和提示条之间')
  assert.match(wxml, /病害风险提示/)
  assert.match(wxml, /还有 \{\{risks\.moreWatch\}\} 条/)
  assert.match(wxml, /<view wx:elif="\{\{canKnowledge\}\}" class="koi-risk-entry"/)
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../miniprogram/components/koi-home/index.wxss'), 'utf8').match(/\.koi-risk[^{]*\{[^}]*\}/g).join(''), /crit/)
})

test('病害风险：切鱼池时旧看板的风险区先清掉，读取失败也不留着', async () => {
  let fail = false
  const h = setup('KOI', url => {
    if (url === '/koi/pools') return pools
    if (url === '/units/p2/koi/board' && fail) throw Object.assign(new Error('看板读取失败'), { status: 503 })
    return url.endsWith('/koi/board') ? riskBoard(url.split('/')[2]) : { items: [] }
  }, {}, {}, KNOW)
  await h.p.reload(); await flush()
  assert.equal(h.koi.data.risks.has, true)
  fail = true
  await h.koi.switchTo('p2'); await flush()
  assert.ok(h.koi.data.error)
  assert.equal(h.koi.data.risks.has, false)
  assert.equal(h.koi.data.risks.watch.length, 0)
})

test('病害风险：旧后端不带 disease_risks 时 has 为假且不报错', async () => {
  const h = setup('KOI', url => url === '/koi/pools' ? pools : url.endsWith('/koi/board') ? board(url.split('/')[2]) : { items: [] }, {}, {}, KNOW)
  await h.p.reload(); await flush()
  assert.equal(h.koi.data.error, '')
  assert.equal(h.koi.data.risks.has, false)
  assert.equal(h.koi.data.groups.length, 4)
  assert.equal(h.koi.data.canKnowledge, true)
})

test('病害风险：没有 iot.knowledge.read 时提示照常有数据，但点了不跳转、不显示入口', async () => {
  const h = setup('KOI', url => url === '/koi/pools' ? pools : url.endsWith('/koi/board') ? riskBoard(url.split('/')[2]) : { items: [] })
  await h.p.reload(); await flush()
  assert.equal(h.koi.data.risks.has, true)
  assert.equal(h.koi.data.canKnowledge, false)
  h.koi.openRisk(riskTap('khv', 'watch'))
  h.koi.openRisk(riskTap('ich', 'season'))
  h.koi.openKnowledge()
  assert.deepEqual(h.routes, [])
  const wxml = wxmlOf()
  assert.match(wxml, /<view wx:if="\{\{canKnowledge\}\}" class="koi-risk-link"/)
  assert.match(wxml, /<text wx:if="\{\{canKnowledge\}\}" class="koi-risk-go"/)
})
