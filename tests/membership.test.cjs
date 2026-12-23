// AI 会员：总览换算、普通成员只看总览、收费服务暂不可用不算出错、被拒绝时的入口、会员接口 403 不算授权失效。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm, failure } = require('./production-page-harness')
const m = require('../miniprogram/services/membership')

const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
const ROOT = path.join(__dirname, '../miniprogram')

// 装总览页（照 koi-monthly.test.cjs 的写法）
function overviewPage(handler) {
  const h = farm(handler)
  const routes = []
  const wx = { navigateTo: x => routes.push(x.url), showToast() {} }
  let def
  const filename = path.join(ROOT, 'membership/index/index.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx, console, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = { ...def, data: structuredClone(def.data) }
  p.setData = values => { Object.assign(p.data, values) }
  return { ...h, p, routes }
}

test('总览换算：快到期提示天数、额度紧张变色、不给百分比时不显示', () => {
  const v = m.overviewView({ status: 'EXPIRING', days_left: 5, percent: 86, warn: true, expires_at: '2027-01-08T00:00:00+08:00', resets_at: '2026-12-14T00:00:00+08:00' }, Date.parse('2026-12-08T00:00:00+08:00'))
  assert.equal(v.statusText, '已开通')
  assert.match(v.expiresText, /5 天/)
  assert.equal(v.percent, 86)
  assert.equal(v.percentTone, 'warn')
  assert.equal(v.warnText, '本周额度即将用完')
  assert.equal(v.resetText, '周一 0 点重置')
  assert.equal(m.overviewView({ status: 'ACTIVE', days_left: 30, percent: null }, Date.now()).percent, null)
  assert.equal(m.fenText(123450), '1,234.50 元')
})

test('test_member_sees_overview_only：普通成员只拿总览，不显示办理按钮也不发办理类请求', async () => {
  const h = overviewPage(url => url === '/ai-membership' ? { status: 'ACTIVE', days_left: 40, percent: 47, warn: false, can_manage: false, unavailable: false } : { items: [] })
  await h.p.onShow(); await flush()
  assert.equal(h.p.data.canManage, false)
  assert.equal(h.p.data.error, '')
  assert.deepEqual(h.requests.map(r => r.method + ' ' + r.path), ['GET /ai-membership'])
  const wxml = fs.readFileSync(path.join(ROOT, 'membership/index/index.wxml'), 'utf8')
  assert.match(wxml, /开通、续费、加量由公司管理员办理/)
})

test('test_unavailable_is_not_an_error：收费服务暂时不可用时显示看不到状态，不报错、不退出登录', async () => {
  const h = overviewPage(url => url === '/ai-membership' ? { status: null, unavailable: true, can_manage: true, pending_orders: null } : { items: [] })
  await h.p.onShow(); await flush()
  assert.equal(h.p.data.unavailable, true)
  assert.equal(h.p.data.error, '')
  assert.ok(h.f.session.snapshot().userId)
  const wxml = fs.readFileSync(path.join(ROOT, 'membership/index/index.wxml'), 'utf8')
  assert.match(wxml, /暂时看不到会员状态/)
})

test('被拒绝时的入口；会员下级接口的 403 不算公司授权失效', async () => {
  assert.match(m.denialEntry('AI_QUOTA_EXHAUSTED', true, 'ACTIVE').url, /kind=ADDON/)
  assert.deepEqual(m.denialEntry('AI_NOT_ENTITLED', true, 'NONE'), { text: '去开通', url: '/membership/open/index?kind=OPEN' })
  assert.deepEqual(m.denialEntry('KB_RECOGNITION_AI_EXPIRED', true, 'GIFT'), { text: '去开通', url: '/membership/open/index?kind=OPEN' })
  assert.deepEqual(m.denialEntry('AI_NOT_ENTITLED', true, 'EXPIRING'), { text: '加塘', url: '/membership/open/index?kind=ADD_OBJECT' })
  assert.equal(m.denialEntry('AI_NOT_ENTITLED', false).url, '')
  assert.equal(m.denialEntry('OTHER', true), null)

  const h = farm(url => { if (url === '/ai-membership/orders') throw failure('SCOPE_FORBIDDEN', 403); return { items: [] } })
  await assert.rejects(h.f.api.get('/ai-membership/orders'), e => e.status === 403)
  // 存 bootstrap 时会写一条 authorization-blocked=false，所以看取值而不是看有没有这个键
  assert.ok(![...h.stored].some(([k, v]) => k.includes('authorization-blocked') && v))
})

test('总览 GET /ai-membership 回 403 照旧算授权失效（只豁免下级办理接口）', async () => {
  const h = farm(url => { if (url === '/ai-membership') throw failure('SCOPE_FORBIDDEN', 403); return { items: [] } })
  await assert.rejects(h.f.api.get('/ai-membership'), e => e.status === 403)
  assert.ok([...h.stored].some(([k, v]) => k.includes('authorization-blocked') && v))
})

test('到期类日期显示最后一天：后台给的是次日北京时间 0 点', () => {
  assert.equal(m.lastDayText('2027-12-10T00:00:00+08:00'), '2027-12-09')
  assert.equal(m.orderView({ status: 'ACTIVE', covers_until: '2027-12-10T00:00:00+08:00' }).noteText, '有效期至 2027-12-09')
  assert.equal(m.orderView({ status: 'PENDING', hold_until: '2026-12-17T00:00:00+08:00' }).noteText, '保留到 2026-12-16')
  assert.match(m.overviewView({ status: 'ACTIVE', expires_at: '2027-01-08T00:00:00+08:00' }, Date.now()).expiresText, /有效期至 2027-01-07/)
  // 提交时间是普通时刻，不减
  assert.equal(m.dateText('2026-12-10T00:00:00+08:00'), '2026-12-10')
})

// 装办理页 / 我的申请页；防抖计时器换成立刻执行，showModal 默认点“确定”
function managePage(file, handler, options) {
  const h = farm(handler)
  const routes = [], modals = []
  const wx = { navigateTo: x => routes.push(x.url), redirectTo: x => routes.push(x.url), navigateBack: x => { routes.push('back'); if (x && x.fail) x.fail() }, showToast() {}, showModal: x => { modals.push(x); x.success && x.success({ confirm: true }) } }
  let def
  const filename = path.join(ROOT, file)
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx, console, setTimeout: fn => { fn(); return 1 }, clearTimeout() {}, getCurrentPages: () => [], require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = { ...def, data: structuredClone(def.data) }
  p.setData = v => { for (const [key, value] of Object.entries(v)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let at = p.data; for (const part of parts.slice(0, -1)) at = at[part]; at[parts.at(-1)] = value } }
  return { ...h, p, routes, modals }
}
const OBJECTS = { items: [
  { unit_id: 'u1', name: '1 号塘', unit_type: 'POND', verified: true, category_name: '养鱼', area_value: '16', area_unit: 'MU', units: 16, monthly_fen: 16000, entitled: false, entitled_until: null },
  { unit_id: 'u2', name: '荔枝园 A 区', unit_type: 'FIELD', verified: true, category_name: '种果树', area_value: '12', area_unit: 'MU', units: 3, monthly_fen: 4500, entitled: false, entitled_until: null },
  { unit_id: 'u3', name: '3 号塘', unit_type: 'POND', verified: false, category_name: null, area_value: '8', area_unit: 'MU', units: null, monthly_fen: null, entitled: false, entitled_until: null },
] }
const QUOTE = { list_fen: 20500, discount_fen: 2050, promotion: { code: 'FIRST', name: '首单优惠 9 折' }, payable_fen: 18450, covers_from: null, covers_until: null, items: [] }
const manager = (extra = {}) => (url, method, body) => {
  if (url === '/ai-membership') return { status: 'NONE', can_manage: true, unavailable: false }
  if (url === '/ai-membership/objects') return OBJECTS
  if (url === '/ai-membership/quote') return QUOTE
  if (extra[method + ' ' + url]) return extra[method + ' ' + url](body)
  return { items: [] }
}

test('test_unverified_cannot_be_picked：没核定的不能勾，一个没勾不能提交；勾两个报价带这两个', async () => {
  const v = m.pickView(OBJECTS.items, ['u3'], 'OPEN')
  const row = v.rows.find(r => r.id === 'u3')
  assert.equal(row.disabled, true)
  assert.equal(row.checked, false)
  assert.match(row.hint, /待平台核定/)
  assert.equal(v.count, 0)
  assert.equal(v.rows.find(r => r.id === 'u1').priceText, '160.00 元/月')

  const h = managePage('membership/open/index.js', manager())
  await h.p.onLoad({ kind: 'OPEN' }); await flush()
  assert.equal(h.p.data.canSubmit, false)
  h.p.toggle({ currentTarget: { dataset: { id: 'u3' } } }); await flush()
  assert.equal(h.p.data.canSubmit, false)
  h.p.toggle({ currentTarget: { dataset: { id: 'u1' } } }); await flush()
  h.p.toggle({ currentTarget: { dataset: { id: 'u2' } } }); await flush()
  const quotes = h.requests.filter(r => r.method === 'POST' && r.path === '/ai-membership/quote')
  assert.deepEqual(quotes.at(-1).body, { kind: 'OPEN', cycle: 'MONTH', object_ids: ['u1', 'u2'] })
  assert.equal(h.p.data.canSubmit, true)
  assert.equal(h.p.data.payableText, '184.50 元')
})

test('test_submit_once：连点两次提交只发一次申请，成功后去我的申请', async () => {
  const h = managePage('membership/open/index.js', manager({ 'POST /ai-membership/orders': () => ({ order_id: 'o1', status: 'PENDING' }) }))
  await h.p.onLoad({ kind: 'OPEN' }); await flush()
  h.p.toggle({ currentTarget: { dataset: { id: 'u1' } } }); await flush()
  await Promise.all([h.p.submit(), h.p.submit()]); await flush()
  const orders = h.requests.filter(r => r.method === 'POST' && r.path === '/ai-membership/orders')
  assert.equal(orders.length, 1)
  assert.equal(orders[0].body.kind, 'OPEN')
  assert.deepEqual(orders[0].body.object_ids, ['u1'])
  assert.ok(orders[0].body.client_command_id)
  assert.deepEqual(h.routes, ['/membership/orders/index'])
})

test('我的申请：撤回待确认的申请发 cancel；普通成员进不来也不发请求', async () => {
  const pending = { order_id: 'o9', kind: 'OPEN', cycle: 'YEAR', status: 'PENDING', list_fen: 305000, discount_fen: 30500, promotion_name: '首单优惠', payable_fen: 274500, hold_until: '2026-12-17T00:00:00+08:00', created_at: '2026-12-10T09:00:00+08:00', items: [{ object_id: 'u1', display_name: '1 号塘' }] }
  const h = managePage('membership/orders/index.js', manager({ 'GET /ai-membership/orders': () => ({ items: [pending] }), 'POST /ai-membership/orders/o9/cancel': () => ({ ...pending, status: 'CANCELLED' }) }))
  await h.p.onShow(); await flush()
  assert.equal(h.p.data.pending.length, 1)
  assert.equal(h.p.data.pending[0].canCancel, true)
  await h.p.cancel({ currentTarget: { dataset: { id: 'o9' } } }); await flush()
  assert.equal(h.modals.length, 1)
  const cancels = h.requests.filter(r => r.method === 'POST' && r.path === '/ai-membership/orders/o9/cancel')
  assert.equal(cancels.length, 1)

  const member = managePage('membership/orders/index.js', url => url === '/ai-membership' ? { status: 'ACTIVE', can_manage: false } : { items: [] })
  await member.p.onShow(); await flush()
  assert.deepEqual(member.requests.map(r => r.method + ' ' + r.path), ['GET /ai-membership'])
  assert.ok(member.routes.length > 0)
  // 办理页同样：普通成员只发总览
  const open = managePage('membership/open/index.js', url => url === '/ai-membership' ? { status: 'ACTIVE', can_manage: false } : { items: [] })
  await open.p.onLoad({ kind: 'OPEN' }); await flush()
  assert.deepEqual(open.requests.map(r => r.method + ' ' + r.path), ['GET /ai-membership'])
})

test('赠送中的公司：总览只给去开通（+ 加量 + 我的申请），没有续费、加塘；办理页默认开通', async () => {
  const gift = { status: 'GIFT', expires_at: '2027-01-08T00:00:00+08:00', percent: 20, can_manage: true, unavailable: false }
  const v = m.overviewView(gift, Date.now())
  assert.deepEqual([v.paid, v.canAddon, v.statusText], [false, true, '赠送中'])
  // 页面按钮由 paid / canAddon 决定：wxml 里续费、加塘只在 paid 块里
  const wxml = fs.readFileSync(path.join(ROOT, 'membership/index/index.wxml'), 'utf8')
  assert.match(wxml, /<block wx:if="\{\{paid\}\}">[\s\S]*续费[\s\S]*加塘[\s\S]*<\/block>\s*<block wx:else>[\s\S]*去开通[\s\S]*canAddon[\s\S]*加量/)
  // 状态读不出来也有文字，不给空标签
  assert.equal(m.overviewView({ status: 'SOMETHING_NEW' }, Date.now()).statusText, '状态待核对')

  const h = managePage('membership/open/index.js', url => url === '/ai-membership' ? gift : url === '/ai-membership/objects' ? OBJECTS : QUOTE)
  await h.p.onLoad({}); await flush()
  assert.equal(h.p.data.kind, 'OPEN')
  assert.equal(h.p.data.title, '开通 AI 会员')
})

test('勾塘：勾选跨搜索、跨分批保留，报价和提交按全部已选算；全选只管符合条件的；同名塘带基地名', async () => {
  const items = Array.from({ length: 60 }, (_, i) => ({ unit_id: 'p' + i, name: (i % 30 + 1) + ' 号塘', unit_type: 'POND', station_name: i < 30 ? '东平基地' : '西平基地', verified: true, units: 1, monthly_fen: 1000, entitled: i < 2 }))
  const base = manager(), h = managePage('membership/open/index.js', (url, method, body) => url === '/ai-membership/objects' ? { items } : base(url, method, body)), p = h.p
  const act = detail => p.changeList({ currentTarget: { dataset: { list: 'list' } }, detail }), quoted = () => h.requests.filter(r => r.path === '/ai-membership/quote').at(-1).body.object_ids
  await p.onLoad({ kind: 'RENEW' }); await flush()
  assert.equal(p.data.list.items.length, 20); assert.deepEqual(quoted(), ['p0', 'p1'], '续费默认勾上已开通的')
  act({ type: 'pick', values: { base: '西平基地' } }); act({ type: 'search', value: '30 号' })
  assert.deepEqual(p.data.list.items.map(row => row.id), ['p59']); assert.match(p.data.list.items[0].sub, /西平基地/)
  p.toggle({ currentTarget: { dataset: { id: 'p59' } } }); await flush()
  assert.deepEqual(quoted(), ['p0', 'p1', 'p59'])
  assert.equal(p.data.namesText, '1 号塘（东平基地）、2 号塘（东平基地）、30 号塘（西平基地）')
  act({ type: 'search', value: '' }); assert.equal(p.data.all.text, '全选符合条件的 30 个')
  p.toggleAll(); await flush(); assert.equal(quoted().length, 32); assert.equal(p.data.all.text, '取消符合条件的 30 个')
})

test('只有一个基地或老后台没给基地名：不多显示、不能筛基地；晚到的旧报价不盖掉新的', async () => {
  const base = manager(), waits = []
  const h = managePage('membership/open/index.js', (url, method, body) => url === '/ai-membership/quote' ? new Promise(resolve => waits.push(resolve)) : base(url, method, body)), p = h.p
  await p.onLoad({ kind: 'OPEN' }); await flush()
  assert.ok(!p.data.list.bar.groups.some(group => group.key === 'base')); assert.doesNotMatch(p.data.list.items[0].sub, /基地/)
  p.toggle({ currentTarget: { dataset: { id: 'u1' } } }); await flush(); p.toggle({ currentTarget: { dataset: { id: 'u2' } } }); await flush()
  waits[1]({ ...QUOTE, payable_fen: 200 }); await flush(); waits[0]({ ...QUOTE, payable_fen: 100 }); await flush()
  assert.equal(p.data.payableText, '2.00 元')
})
