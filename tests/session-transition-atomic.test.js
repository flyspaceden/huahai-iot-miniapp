const assert = require('node:assert/strict')
const test = require('node:test')
const { createSession } = require('../miniprogram/services/session')
const { createApi } = require('../miniprogram/services/api')
const { farm, page } = require('./production-page-harness')

const identity = user => ({ user: { user_id: user }, access_token: 'synthetic-' + user })
function scene() {
  const values = new Map(), pending = []
  let fail = false, writeThenThrow = false
  const platform = {
    getStorageSync: key => structuredClone(values.get(key)),
    setStorageSync(key, value) {
      if (writeThenThrow) values.set(key, structuredClone(value))
      if (fail === true || typeof fail === 'function' && fail(key, value)) throw new Error('synthetic storage failure')
      values.set(key, structuredClone(value))
    },
    request: value => pending.push(value),
  }
  const session = createSession(platform, 'session-atomic-test')
  session.login(identity('user-a')); session.select({ access_token: 'synthetic-company-a' }, { organization_id: 'A' })
  session.save('queue:v1', [{ id: 'original-uuid', payload: { note: '原现场记录' }, files: [{ local_path: 'wxfile://original.png' }] }])
  session.save('draft', { note: '原草稿' })
  const original = JSON.stringify([...values.entries()].filter(([key]) => !key.endsWith(':session:v1')))
  return { session, platform, values, pending, original, fail: value => { fail = value }, afterWrite: () => { writeThenThrow = true }, retained: () => JSON.stringify([...values.entries()].filter(([key]) => !key.endsWith(':session:v1'))) }
}

test('无效登录回执不替换已有效身份或代际，也不通知监听', () => {
  const h = scene(), before = h.session.snapshot(); let notices = 0
  h.session.subscribe(() => notices++)
  assert.throws(() => h.session.login({ user: {}, access_token: 'synthetic-incomplete' }), /有效用户/)
  assert.deepEqual(h.session.snapshot(), before); assert.equal(notices, 0)
  assert.equal(h.retained(), h.original)
})

test('缺少身份或公司信息的candidate在写入前拒绝，正常select仍可沿用原token', () => {
  const h = scene(), before = h.session.snapshot(), storage = JSON.stringify([...h.values.entries()])
  assert.throws(() => h.session.login(null), /有效用户/)
  assert.throws(() => h.session.select({}, {}), /有效公司/)
  assert.deepEqual(h.session.snapshot(), before); assert.equal(JSON.stringify([...h.values.entries()]), storage)
  h.session.select({}, { organization_id: 'B' }); assert.equal(h.session.snapshot().token, before.token)
})

for (const operation of ['login', 'select']) test(operation + '持久化失败不先更换内存指针或generation', () => {
  const h = scene(), before = h.session.snapshot(); let notices = 0
  h.session.subscribe(() => notices++); h.fail(true)
  assert.throws(() => operation === 'login' ? h.session.login(identity('user-b')) : h.session.select({ access_token: 'synthetic-company-b' }, { organization_id: 'B' }), /本机|保存/)
  assert.deepEqual(h.session.snapshot(), before); assert.equal(notices, 0)
  assert.equal(h.retained(), h.original)
})

for (const operation of ['clearCompany', 'logout']) test(operation + '写失败仍先失效一次、通知一次、不抛异常并返回false', () => {
  const h = scene(), before = h.session.snapshot(), observed = []
  h.session.subscribe(() => observed.push(h.session.snapshot())); h.fail(true)
  let value; assert.doesNotThrow(() => { value = h.session[operation]() }); assert.equal(value, false)
  const current = h.session.snapshot(); assert.equal(current.generation, before.generation + 1)
  assert.equal(current.organizationId, ''); assert.equal(observed.length, 1); assert.deepEqual(observed[0], current)
  if (operation === 'logout') { assert.equal(current.userId, ''); assert.equal(current.token, '') }
  else assert.equal(current.userId, before.userId)
  assert.equal(h.retained(), h.original)
})

test('写后抛只保证本进程旧身份一致，不伪称已经回滚持久存储', () => {
  const h = scene(), before = h.session.snapshot(); h.afterWrite(); h.fail(true)
  assert.throws(() => h.session.select({ access_token: 'synthetic-company-b' }, { organization_id: 'B' }))
  assert.deepEqual(h.session.snapshot(), before)
  assert.equal([...h.values.entries()].find(([key]) => key.endsWith(':session:v1'))[1].organizationId, 'B')
  assert.equal(h.retained(), h.original)
})

test('真实401在退出写失败时仍reject原401、只导航一次，旧成功回包不可复活', async () => {
  const h = scene(); let expired = 0
  const api = createApi(h.platform, () => ({ apiBaseUrl: 'https://synthetic.invalid' }), h.session, () => expired++)
  const first = api.get('/photos'), old = api.get('/production/events')
  const settled = Promise.allSettled([first, old]); h.fail(true)
  assert.doesNotThrow(() => h.pending[0].success({ statusCode: 401, data: { error: { reason_code: 'AUTH_REQUIRED', message: '请重新登录' } } }))
  h.pending[1].success({ statusCode: 200, data: { data: { private: '旧公司内容' } } })
  const results = await settled
  assert.equal(results[0].reason.status, 401); assert.equal(results[1].reason.reason_code, 'CONTEXT_CHANGED')
  assert.equal(expired, 1); assert.equal(h.session.snapshot().userId, '')
  assert.equal(h.retained(), h.original)
})

test('真实User.logout写失败仍清旧UI、解除busy并进入登录页，原队列不变', async () => {
  const h = farm(() => ({})), routes = [], p = page('user', h.f, { reLaunch: value => routes.push(value.url) })
  h.f.queue.add({ path: '/production/events', payload: { event_type: 'OBSERVATION' }, commandId: 'kept-original-command' })
  const queueKey = h.f.session.key('queue:v1'), original = JSON.stringify(h.stored.get(queueKey))
  p.setData({ session: h.f.session.snapshot(), me: { private: '原资料' }, nickname: '原昵称', pending: 1, profileReady: true, permissions: { 'production.read': true } })
  const persist = h.platform.setStorageSync; h.platform.setStorageSync = (key, value) => { if (key.endsWith(':session:v1')) throw new Error('synthetic storage failure'); persist(key, value) }
  await assert.doesNotReject(p.logout())
  assert.equal(h.f.session.snapshot().userId, ''); assert.equal(p.loggingOut, false)
  assert.equal(p.data.session.userId, undefined); assert.equal(p.data.nickname, ''); assert.equal(p.data.pending, 0)
  assert.deepEqual(routes, ['/pages/login/index']); assert.equal(JSON.stringify(h.stored.get(queueKey)), original)
})

test('真实登录页清公司和选择写失败不留旧公司UI，不卡选择锁或跳页', async () => {
  const h = farm(() => ({ access_token: 'synthetic-next-company' })), p = page('login', h.f)
  p.setData({ session: h.f.session.snapshot(), companies: [{ organization_id: 'B', name: '乙公司' }] })
  const persist = h.platform.setStorageSync; h.platform.setStorageSync = (key, value) => { if (key.endsWith(':session:v1')) throw new Error('synthetic storage failure'); persist(key, value) }
  await assert.doesNotReject(p.select({ currentTarget: { dataset: { id: 'B' } } }))
  assert.equal(p.actionBusy, false); assert.equal(p.data.loading, false)
  assert.equal(p.data.session.organizationId, ''); assert.equal(h.f.session.snapshot().organizationId, '')
  assert(p.data.error); assert.equal(h.routes.length, 0)
})


test('真实403写阻断标记失败仍正常reject原403，只遮权限不退出身份或改变代际', async () => {
  const h = scene(); h.session.save('bootstrap', { member: { permissions: ['production.feed'] } })
  const before = h.session.snapshot(), queueKey = h.session.key('queue:v1'), queue = JSON.stringify(h.values.get(queueKey))
  let expired = 0
  const api = createApi(h.platform, () => ({ apiBaseUrl: 'https://synthetic.invalid' }), h.session, () => expired++)
  const pending = api.get('/photos'); h.fail(true)
  assert.doesNotThrow(() => h.pending[0].success({ statusCode: 403, data: { error: { reason_code: 'SCOPE_FORBIDDEN', message: '当前权限已变化' } } }))
  await assert.rejects(pending, error => error.status === 403 && error.reason_code === 'SCOPE_FORBIDDEN')
  assert.deepEqual(h.session.snapshot(), before); assert.equal(expired, 0)
  assert.deepEqual(h.session.load('bootstrap', { blocked: true }), { blocked: true })
  assert.equal(JSON.stringify(h.session.load('queue:v1', [])), queue)
})

for (const mode of ['value', 'flag', 'flag-after-write']) test('bootstrap保存失败继续保持授权遮罩：' + mode, () => {
  const h = scene(); h.session.save('bootstrap', { member: { permissions: ['production.feed'] } })
  h.fail(true); assert.doesNotThrow(() => h.session.blockAuthorization())
  if (mode === 'flag-after-write') h.afterWrite()
  h.fail(key => key.endsWith(mode === 'value' ? ':bootstrap' : ':authorization-blocked'))
  assert.throws(() => h.session.save('bootstrap', { member: { permissions: ['production.harvest'] } }))
  assert.deepEqual(h.session.load('bootstrap', { blocked: true }), { blocked: true })
  h.fail(false); h.session.save('bootstrap', { member: { permissions: ['production.harvest'] } })
  assert.deepEqual(h.session.load('bootstrap', {}), { member: { permissions: ['production.harvest'] } })
  assert.equal(h.retained().includes('original-uuid'), true)
})

test('内存权限遮罩按账号公司隔离，另一公司bootstrap成功不解除原公司的阻断', () => {
  const h = scene(); h.session.save('bootstrap', { member: { permissions: ['production.feed'] } })
  h.fail(true); assert.equal(h.session.blockAuthorization(), false); h.fail(false)
  h.session.select({ access_token: 'synthetic-company-b' }, { organization_id: 'B' })
  h.session.save('bootstrap', { member: { permissions: ['production.harvest'] } })
  assert.deepEqual(h.session.load('bootstrap', {}), { member: { permissions: ['production.harvest'] } })
  h.session.select({ access_token: 'synthetic-company-a' }, { organization_id: 'A' })
  assert.deepEqual(h.session.load('bootstrap', { blocked: true }), { blocked: true })
  assert.equal(h.session.load('queue:v1', [])[0].id, 'original-uuid')
  h.session.save('bootstrap', { member: { permissions: ['production.observation'] } })
  assert.deepEqual(h.session.load('bootstrap', {}), { member: { permissions: ['production.observation'] } })
})
