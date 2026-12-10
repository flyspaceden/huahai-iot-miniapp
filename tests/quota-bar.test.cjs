// AI 额度细线：颜色分界、不显示的情形、60 秒缓存与 invalidate、点细线的说明文字（含用完句）、去 AI 会员页、“我的”页卡片、每页都挂上。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const fs = require('node:fs')
const path = require('node:path')
const q = require('../miniprogram/services/quota-bar')

const ROOT = path.resolve(__dirname, '../miniprogram')
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const COMPANY = { authMode: 'WECHAT_BEARER', userId: 'u1', organizationId: 'A', generation: 1 }
const DATA = { status: 'ACTIVE', percent: 47, resets_at: '2026-12-14T00:00:00+08:00', expires_at: '2027-01-08T00:00:00+08:00', days_left: 29 }

// 假时钟 + 假请求的缓存
function storeWith({ scope = COMPANY, respond = () => DATA } = {}) {
  let t = 1000000, current = scope
  const calls = []
  const store = q.createStore({ now: () => t, scope: () => current, fetch: async () => { calls.push(t); return respond() } })
  return { store, calls, tick: ms => { t += ms }, setScope: s => { current = s } }
}

test('颜色分界：<50 绿、≥50 黄、≥80 橙、≥90 红，100 时整条红', () => {
  const cases = { 0: 'green', 49: 'green', 50: 'yellow', 79: 'yellow', 80: 'orange', 89: 'orange', 90: 'red', 100: 'red' }
  for (const [p, tone] of Object.entries(cases)) assert.equal(q.toneOf(Number(p)), tone, p + '%')
  const full = q.summaryView({ status: 'ACTIVE', percent: 100 })
  assert.deepEqual([full.tone, full.width, full.used], ['red', 100, true])
  // 超过 100 按 100 显示，整条红
  assert.equal(q.summaryView({ status: 'ACTIVE', percent: 130 }).width, 100)
  assert.equal(q.summaryView({ status: 'ACTIVE', percent: 99 }).used, false)
  // 99.5 取整显示 100%、整条红，但后台还没到 100，不说已暂停
  const almost = q.summaryView({ status: 'ACTIVE', percent: 99.5 })
  assert.deepEqual([almost.percent, almost.tone, almost.used], [100, 'red', false])
})

test('不显示：没公司、平台管理员、保险公司、percent 为空、收费服务暂不可用、请求失败', async () => {
  assert.equal(q.eligible(COMPANY), true)
  assert.equal(q.eligible({ ...COMPANY, organizationId: '' }), false)
  assert.equal(q.eligible({ ...COMPANY, authMode: 'IAM_COOKIE' }), false)
  assert.equal(q.eligible({ ...COMPANY, insurer: { insurer_id: 'i1', name: '保险' } }), false)
  for (const scope of [{ ...COMPANY, organizationId: '' }, { ...COMPANY, authMode: 'IAM_COOKIE' }, { ...COMPANY, insurer: { insurer_id: 'i1' } }]) {
    const h = storeWith({ scope })
    assert.equal(await h.store.load(), null)
    assert.equal(h.calls.length, 0, '不能显示时不发请求')
  }
  assert.equal(q.showBar(q.summaryView({ status: 'NONE', percent: null })), false)
  assert.equal(q.showBar(q.summaryView({ status: 'ACTIVE', percent: 30, unavailable: true })), false)
  const failed = storeWith({ respond: () => { throw Object.assign(new Error('x'), { status: 404 }) } })
  assert.equal(await failed.store.load(), null)
})

test('60 秒内各页共用一次请求；过了 60 秒、invalidate、换公司都重新读', async () => {
  const h = storeWith()
  assert.equal(h.store.peek(), undefined)
  const [a, b] = await Promise.all([h.store.load(), h.store.load()])
  assert.equal(h.calls.length, 1, '同时读取只发一次')
  assert.equal(a, b); assert.equal(a.percent, 47)
  h.tick(59000); await h.store.load(); assert.equal(h.calls.length, 1)
  assert.equal(h.store.peek().percent, 47)
  h.tick(1001); await h.store.load(); assert.equal(h.calls.length, 2, '过了 60 秒重读')
  let notified = 0
  const off = h.store.subscribe(() => { notified++ })
  h.store.invalidate(); assert.equal(notified, 1); assert.equal(h.store.peek().percent, 47, 'invalidate 只标过期，旧值照常给')
  await h.store.load(); assert.equal(h.calls.length, 3, 'invalidate 后重读')
  off(); h.store.invalidate(); assert.equal(notified, 1, '取消订阅后不再通知')
  await h.store.load()
  h.setScope({ ...COMPANY, organizationId: 'B' }); assert.equal(h.store.peek(), undefined, '新公司还没值，不拿上一家的')
  await h.store.load(); assert.equal(h.calls.length, 5, '换公司重读')
  // AI 会员页读到的总览直接放进缓存
  h.store.prime({ status: 'ACTIVE', percent: 91 }); await h.store.load()
  assert.equal(h.calls.length, 5); assert.equal(h.store.peek().tone, 'red')
})

test('弹窗文字：已用百分比、周一 00:00 重置、状态和到期日（最后一天）；用完时加暂停句；不出现点数和金额', () => {
  const text = q.modalContent(q.summaryView(DATA))
  assert.equal(text, '本周已用 47%\n每周一 00:00 重置（下次 2026-12-14）\n状态：已开通，到期日 2027-01-07')
  assert.doesNotMatch(text, /本周 AI 已暂停/)
  const used = q.modalContent(q.summaryView({ ...DATA, percent: 100 }))
  assert.match(used, /^本周已用 100%/)
  assert.match(used, /本周 AI 已暂停，下周一自动恢复，也可以加量。$/)
  assert.doesNotMatch(used, /点|元/)
  // 后台没给重置和到期时间时只写固定的重置规则
  assert.equal(q.modalContent(q.summaryView({ status: 'TRIAL', percent: 12 })), '本周已用 12%\n每周一 00:00 重置\n状态：试用中')
})

test('“我的”页卡片：状态 + 本周已用 x% + 同色细条；未开通只写未开通；读不到保持原说明', () => {
  assert.deepEqual(q.cardView(q.summaryView(DATA)), { ready: true, statusText: '已开通', percentText: '本周已用 47%', tone: 'green', width: 47, showBar: true })
  const none = q.cardView(q.summaryView({ status: 'NONE', percent: null }))
  assert.equal(none.statusText, '未开通'); assert.equal(none.showBar, false); assert.equal(none.percentText, '')
  assert.equal(q.cardView(null).ready, false)
})

// 装组件（Component / wx / farm 都是假的），用完原样恢复全局
function fakeFarm({ scope = COMPANY, respond = () => DATA } = {}) {
  const farm = { scope, respond, calls: [] }
  farm.session = { snapshot: () => ({ ...farm.scope }) }
  farm.api = { get: async p => { farm.calls.push(p); return farm.respond() } }
  return farm
}
function mountBar({ scope = COMPANY, respond = () => DATA, pages = [{ route: 'pages/home/index' }], farm = fakeFarm({ scope, respond }) } = {}) {
  const modals = [], navs = [], calls = farm.calls
  const wx = { showModal: o => modals.push(o), navigateTo: o => navs.push(o.url), redirectTo: o => navs.push('redirect:' + o.url) }
  let def
  const saved = { Component: global.Component, wx: global.wx, getCurrentPages: global.getCurrentPages }
  global.Component = d => { def = d }; global.wx = wx; global.getCurrentPages = () => pages
  const target = path.join(ROOT, 'components/hh-quota-bar/index.js'), original = Module._load
  Module._load = function (request, ...rest) { return /\/services\/farm$/.test(request) ? farm : original.call(this, request, ...rest) }
  try { delete require.cache[target]; require(target) } finally { Module._load = original; global.Component = saved.Component }
  const c = { ...def.methods, data: structuredClone(def.data), setData(patch) { Object.assign(this.data, patch) } }
  const restore = () => { global.wx = saved.wx; global.getCurrentPages = saved.getCurrentPages }
  return { c, def, modals, navs, calls, restore }
}

test('组件：有百分比时显示，点一下弹说明，“查看额度”去 AI 会员页、“关闭”不跳', async t => {
  q.store({}) // 换一份新缓存，免得沿用别的用例
  const b = mountBar({ respond: () => ({ ...DATA, percent: 100 }) }); t.after(b.restore)
  b.def.lifetimes.attached.call(b.c); b.def.pageLifetimes.show.call(b.c); await flush()
  assert.deepEqual(b.calls, ['/ai-membership'], 'attached 和 show 只发一次请求')
  assert.deepEqual(b.c.data, { show: true, percent: 100, tone: 'red', width: 100 })
  b.c.onTap()
  const m = b.modals[0]
  assert.deepEqual([m.title, m.confirmText, m.cancelText], ['本周 AI 额度', '查看额度', '关闭'])
  assert.match(m.content, /本周 AI 已暂停，下周一自动恢复，也可以加量。/)
  m.success({ confirm: false, cancel: true }); assert.deepEqual(b.navs, [])
  m.success({ confirm: true }); assert.deepEqual(b.navs, ['/membership/index/index'])
  // invalidate：正在显示的细线马上重读
  q.invalidate(); await flush(); assert.equal(b.calls.length, 2)
  b.def.pageLifetimes.hide.call(b.c); q.invalidate(); await flush(); assert.equal(b.calls.length, 2, '后台页面不重读')
  b.def.lifetimes.detached.call(b.c)
})

test('组件：已经在 AI 会员页时点“查看额度”不再叠一层', async t => {
  q.store({})
  const b = mountBar({ pages: [{ route: 'pages/user/index' }, { route: 'membership/index/index' }] }); t.after(b.restore)
  b.def.lifetimes.attached.call(b.c); await flush()
  b.c.onTap(); b.modals[0].success({ confirm: true })
  assert.deepEqual(b.navs, [])
  b.def.lifetimes.detached.call(b.c)
})

test('组件：percent 为空、请求失败、保险公司都不渲染也不弹窗', async t => {
  for (const options of [{ respond: () => ({ status: 'NONE', percent: null }) }, { respond: () => { throw new Error('网络不通') } }, { scope: { ...COMPANY, insurer: { insurer_id: 'i1' } } }]) {
    q.store({})
    const b = mountBar(options); t.after(b.restore)
    b.def.lifetimes.attached.call(b.c); await flush()
    assert.equal(b.c.data.show, false)
    b.c.onTap(); assert.equal(b.modals.length, 0)
    b.def.lifetimes.detached.call(b.c)
  }
})

test('全局注册一次；除登录类（L2）、网页容器、平台和保险公司页面外，每个页面 wxml 第一行都是细线', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  assert.equal(app.usingComponents['hh-quota-bar'], '/components/hh-quota-bar/index')
  const routes = [...app.pages, ...app.subPackages.flatMap(p => p.pages.map(x => p.root + '/' + x))]
  const skip = /^(pages\/(login|qrLogin|bindPhone|account|webview)\/|platform\/|insurer\/)/
  for (const route of routes) {
    const first = fs.readFileSync(path.join(ROOT, route + '.wxml'), 'utf8').split('\n')[0]
    assert.equal(first === '<hh-quota-bar/>', !skip.test(route), route)
  }
})

// 装“我的”页（照 user-page.test.cjs 的写法，只留本用例要的假 farm）
async function userPage(scope, overview) {
  const calls = []
  const farm = {
    config: {}, permissions: () => ({}), tab() {}, uuid: () => 'cmd', sessionExpired: () => false, displayError: e => e.message, error: (p, e) => p.setData({ error: e.message }),
    session: { snapshot: () => ({ ...scope }), publicSnapshot: () => ({ ...scope }), load: (k, d) => k === 'bootstrap' ? { member: { role_code: 'MANAGER', permissions: [] } } : d, matches: () => true, subscribe: () => () => {} },
    queue: { list: () => [], subscribe: () => () => {} },
    api: { get: async p => { calls.push(p); if (p === '/me') return { user_id: scope.userId, display_name: '测试', version: 1 }; if (p === '/me/member-authority') return { kind: 'NONE' }; if (p === '/ai-membership') return overview; return {} } },
  }
  let def
  const saved = { Page: global.Page, wx: global.wx }
  global.Page = d => { def = d }; global.wx = { showToast() {}, navigateTo() {}, showModal() {} }
  const target = path.join(ROOT, 'pages/user/index.js'), original = Module._load
  Module._load = function (request, ...rest) { return /\/services\/farm$/.test(request) ? farm : original.call(this, request, ...rest) }
  try { delete require.cache[target]; require(target) } finally { Module._load = original; global.Page = saved.Page }
  const page = { ...def, data: JSON.parse(JSON.stringify(def.data)), hidden: false, setData(patch) { Object.assign(this.data, patch) } }
  try { await page.reload(); await flush() } finally { global.wx = saved.wx }
  return { page, calls }
}

test('“我的”页：AI 会员入口换成额度卡片；保险公司、平台管理员不显示也不读', async () => {
  const { page } = await userPage({ ...COMPANY, generation: 7, user: {} }, { ...DATA, percent: 85 })
  assert.equal(page.data.showMembership, true)
  assert.deepEqual(page.data.quota, { ready: true, statusText: '已开通', percentText: '本周已用 85%', tone: 'orange', width: 85, showBar: true })
  for (const scope of [{ ...COMPANY, generation: 8, insurer: { insurer_id: 'i1' } }, { ...COMPANY, generation: 9, authMode: 'IAM_COOKIE' }]) {
    const other = await userPage(scope, DATA)
    assert.equal(other.page.data.showMembership, false)
    assert.equal(other.calls.includes('/ai-membership'), false)
  }
})

test('缓存过期后先用旧值：重读途中照常给旧值，读回来换新值；重读失败保留旧值', async () => {
  let percent = 47, fail = false
  const h = storeWith({ respond: () => { if (fail) throw new Error('网络不通'); return { ...DATA, percent } } })
  await h.store.load()
  h.tick(61000); percent = 60
  const pending = h.store.load()
  assert.equal(h.store.peek().percent, 47, '过期重读途中仍给旧值')
  await pending; assert.equal(h.store.peek().percent, 60)
  h.store.invalidate(); fail = true
  await h.store.load(); assert.equal(h.calls.length, 3)
  assert.equal(h.store.peek().percent, 60, '重读失败保留旧值')
  await h.store.load(); assert.equal(h.calls.length, 3, '失败后 60 秒内不再重试')
})

test('请求途中被 invalidate：结果先显示，随后再通知重读一次', async () => {
  const h = storeWith()
  let notified = 0
  h.store.subscribe(() => { notified++ })
  const pending = h.store.load(); h.store.invalidate(); assert.equal(notified, 1)
  await pending; await flush()
  assert.equal(notified, 2, '回来后再通知一次')
  await h.store.load(); assert.equal(h.calls.length, 2)
})

test('组件：缓存过期或 invalidate 后新打开的页面首帧就有细线，不跳', async t => {
  const farm = fakeFarm()
  const first = mountBar({ farm }); t.after(first.restore)
  first.def.lifetimes.attached.call(first.c); await flush()
  assert.equal(first.c.data.show, true)
  // 拍照识别提交成功 → invalidate → redirectTo 结果页：新页面挂上时同步就显示旧值
  farm.respond = () => ({ ...DATA, percent: 52 })
  q.invalidate()
  const next = mountBar({ farm }); t.after(next.restore)
  next.def.lifetimes.attached.call(next.c)
  assert.deepEqual(next.c.data, { show: true, percent: 47, tone: 'green', width: 47 }, '首帧用旧值')
  await flush()
  assert.deepEqual(next.c.data, { show: true, percent: 52, tone: 'yellow', width: 52 }, '读回来换新值')
  // 重读失败：细线不收起
  farm.respond = () => { throw new Error('网络不通') }
  q.invalidate(); await flush()
  assert.equal(next.c.data.show, true); assert.equal(next.c.data.percent, 52)
  first.def.lifetimes.detached.call(first.c); next.def.lifetimes.detached.call(next.c)
})

test('组件：换公司后不显示上一家的用量，等新公司读回来再显示；弹窗也按当前公司', async t => {
  const farm = fakeFarm()
  const b = mountBar({ farm }); t.after(b.restore)
  b.def.lifetimes.attached.call(b.c); await flush()
  assert.equal(b.c.data.percent, 47)
  // 切到 B 公司（tab 页不销毁，回到前台走 show）
  farm.scope = { ...COMPANY, organizationId: 'B' }
  let release
  farm.respond = () => new Promise(resolve => { release = () => resolve({ ...DATA, percent: 95 }) })
  b.def.pageLifetimes.show.call(b.c)
  assert.equal(b.c.data.show, false, '新公司数据回来前不显示')
  b.c.onTap(); assert.equal(b.modals.length, 0, '也不弹上一家的说明')
  await flush(); release(); await flush()
  assert.deepEqual(b.c.data, { show: true, percent: 95, tone: 'red', width: 95 })
  b.c.onTap(); assert.match(b.modals[0].content, /^本周已用 95%/)
  // 切回 A：A 的旧值属于 A，可以马上显示
  farm.scope = COMPANY; farm.respond = () => DATA
  b.def.pageLifetimes.show.call(b.c)
  assert.equal(b.c.data.percent, 47)
  b.def.lifetimes.detached.call(b.c)
})

test('弹窗第一行写当前公司；拿不到公司名就不写', async t => {
  assert.equal(q.modalContent(q.summaryView(DATA), '华海水产').split('\n')[0], '公司：华海水产')
  assert.equal(q.modalContent(q.summaryView(DATA), '').split('\n')[0], '本周已用 47%')
  assert.equal(q.companyName({ company: { organization_name: '某公司' } }), '某公司')
  assert.equal(q.companyName({}), '')
  const b = mountBar({ scope: { ...COMPANY, company: { name: '华海水产' } } }); t.after(b.restore)
  b.def.lifetimes.attached.call(b.c); await flush()
  b.c.onTap(); assert.match(b.modals[0].content, /^公司：华海水产\n本周已用 47%/)
  b.def.lifetimes.detached.call(b.c)
})

test('“我的”页卡片：收费服务暂不可用时写“暂时无法获取”', () => {
  const card = q.cardView(q.summaryView({ unavailable: true }))
  assert.deepEqual([card.ready, card.statusText, card.showBar], [true, '暂时无法获取', false])
  assert.equal(q.cardView(q.summaryView({ status: 'ACTIVE', percent: null })).statusText, '已开通')
})

test('识别结果页：本页看着任务从等待变成结束时刷新一次额度；打开已结束的任务不刷新', async t => {
  const farm = fakeFarm()
  const store = q.store(farm)
  let notified = 0
  const off = store.subscribe(() => { notified++ }); t.after(off)
  let def
  const saved = global.Page
  global.Page = d => { def = d }
  const target = path.join(ROOT, 'recognition/result/index.js'), original = Module._load
  Module._load = function (request, ...rest) { return /\/services\/farm$/.test(request) ? farm : original.call(this, request, ...rest) }
  try { delete require.cache[target]; require(target) } finally { Module._load = original; global.Page = saved }
  const page = { ...def, hidden: false, jobId: 'j1', config: null, data: {}, setData() {}, loadPhotos() {}, startPoll() {}, stopPoll() {}, loadThumbs() {} }
  page.applyJob({ job_id: 'j1', state: 'SUCCEEDED' }); assert.equal(notified, 0, '一打开就是已结束的不刷新')
  page.applyJob({ job_id: 'j1', state: 'QUEUED' }); page.pollScope = {}
  page.applyJob({ job_id: 'j1', state: 'RUNNING' }); assert.equal(notified, 0)
  page.applyJob({ job_id: 'j1', state: 'FAILED' }); assert.equal(notified, 1, '结束时刷新一次')
  page.applyJob({ job_id: 'j1', state: 'FAILED' }); assert.equal(notified, 1, '只刷新一次')
})
