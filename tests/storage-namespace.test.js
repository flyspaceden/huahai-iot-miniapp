const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const { createSession } = require('../miniprogram/services/session')
const { createQueue } = require('../miniprogram/services/queue')
const legacySession = { userId: 'legacy-user', organizationId: 'legacy-company', token: 'legacy-test-only', user: { user_id: 'legacy-user' } }
const legacyQueue = [{ id: 'legacy-command', user_id: 'legacy-user', organization_id: 'legacy-company', path: '/production/events', payload: { event_type: 'OBSERVATION' }, files: [], dependencies: [], sourceBindings: [], kind: 'record', state: 'LOCAL_ONLY' }]
function platform() {
  const values = new Map([['farm:session:v1', structuredClone(legacySession)], ['farm:legacy-user:legacy-company:queue:v1', structuredClone(legacyQueue)], ['farm:legacy-user:legacy-company:bootstrap', { member: { permissions: [] } }]]), reads = [], writes = [], requests = []
  const wx = { getStorageSync(key) { reads.push(key); return structuredClone(values.get(key)) }, setStorageSync(key, value) { writes.push(key); values.set(key, structuredClone(value)) }, request(request) { requests.push(request); request.success({ statusCode: 200, data: { data: { record_id: 'local-new-record', revision: 1 } } }) } }
  return { values, reads, writes, requests, wx }
}
function login(session, user = 'new-user', company = 'new-company') { session.login({ user: { user_id: user }, access_token: 'namespace-test-only' }); session.select({}, { organization_id: company }) }
function farm(environment, config) {
  const filename = path.resolve(__dirname, '../miniprogram/services/farm.js'), module = { exports: {} }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module, exports: module.exports, wx: environment.wx, require: name => name === '../config' ? config : require(path.resolve(path.dirname(filename), name)) }, { filename })
  return module.exports
}

test('新命名空间启动不读取旧登录、不加载或自动补传旧队列，原存储逐字节保留', async () => {
  const e = platform(), before = JSON.stringify([...e.values.entries()]), f = farm(e, { apiBaseUrl: 'http://127.0.0.1:8955/api/iot/farm/v1', localTest: true, storageNamespace: 'isolated-pond-alerts' })
  assert.equal(f.session.snapshot().userId, ''); assert.equal(f.session.snapshot().organizationId, ''); assert.equal(f.session.snapshot().token, ''); assert.equal(f.queue.list().length, 0)
  let app; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/app.js'), 'utf8'), { require: () => f, App: value => { app = value } }); app.onShow(); await f.queue.synchronize(); app.onHide()
  assert.equal(e.requests.length, 0); assert.equal(JSON.stringify([...e.values.entries()]), before); assert.equal(e.reads.some(key => key.startsWith('farm:')), false); assert.equal(e.writes.length, 0)
})
test('新登录和队列、草稿、权限缓存、声音偏好及版本号都只写新前缀', async () => {
  const e = platform(), old = JSON.stringify([...e.values.entries()]), session = createSession(e.wx, 'isolated-pond-alerts'); login(session)
  const posts = [], queue = createQueue(e.wx, session, { post: async (route, body) => { posts.push({ route, body }); return { record_id: 'own-record', revision: 1 } } }, () => assert.fail('不上传原文件'))
  session.save('bootstrap', { member: { permissions: ['production.observation'] } }); session.save('draft:event:pond-a', { note: '本工程草稿' }); session.save('alert-sound-enabled', true); assert.equal(session.nextSequence('directory-version'), 1)
  queue.add({ path: '/production/events', payload: { event_type: 'OBSERVATION' }, commandId: 'new-command' }); await queue.synchronize()
  assert.equal(posts.length, 1); assert.equal(posts[0].body.client_command_id, 'new-command'); assert.equal(queue.list()[0].state, 'SYNCED'); assert(e.writes.every(key => key.startsWith('farm-local:isolated-pond-alerts:')))
  assert.equal(JSON.stringify([...e.values.entries()].filter(([key]) => key.startsWith('farm:'))), old); assert.equal(e.values.get('farm:session:v1').token, 'legacy-test-only')
  session.logout(); const resumed = createSession(e.wx, 'isolated-pond-alerts'); assert.equal(resumed.snapshot().userId, ''); const legacy = createSession(e.wx); assert.equal(legacy.snapshot().userId, 'legacy-user'); assert.deepEqual(legacy.load('queue:v1', []), legacyQueue)
})
test('命名空间内仍保留两用户两公司隔离，另一个命名空间不能继承登录或队列', () => {
  const e = platform(), session = createSession(e.wx, 'isolated-a'), queue = createQueue(e.wx, session, {}, () => {})
  login(session, 'user-a', 'company-a'); session.save('draft', { own: 'A-A' }); queue.add({ path: '/production/events', payload: {}, commandId: 'a-a' })
  session.select({}, { organization_id: 'company-b' }); assert.equal(queue.list().length, 0); assert.equal(session.load('draft', null), null); queue.add({ path: '/production/events', payload: {}, commandId: 'a-b' })
  login(session, 'user-b', 'company-a'); assert.equal(queue.list().length, 0); session.save('draft', { own: 'B-A' })
  login(session, 'user-a', 'company-a'); assert.equal(queue.list()[0].id, 'a-a'); assert.equal(session.load('draft', null).own, 'A-A')
  const other = createSession(e.wx, 'isolated-b'); assert.equal(other.snapshot().userId, ''); login(other, 'user-a', 'company-a'); assert.equal(other.load('queue:v1', []).length, 0); assert.equal(other.load('draft', null), null)
})
test('未提供命名空间时原session及派生key行为不变', () => {
  const e = platform(), session = createSession(e.wx); assert.equal(session.snapshot().userId, 'legacy-user'); assert.equal(session.key('draft'), 'farm:legacy-user:legacy-company:draft'); assert.deepEqual(session.load('queue:v1', []), legacyQueue); session.save('draft', { note: '默认行为' }); assert(e.writes.every(key => key.startsWith('farm:')))
})
for (const invalid of ['', ' ', null, false, 0, {}, [], '../legacy', 'a:b', 'a b', 'x'.repeat(65)]) test('非法namespace在读取任何存储前拒绝：' + JSON.stringify(invalid), () => {
  const e = platform(); assert.throws(() => createSession(e.wx, invalid), /隔离配置无效/); assert.equal(e.reads.length, 0); assert.equal(e.writes.length, 0)
})
test('仅localTest严格true时采用命名空间；生产忽略私密值，非法本地配置不回退旧key', () => {
  const production = platform(), f = farm(production, { apiBaseUrl: 'https://example.invalid/api/iot/farm/v1', localTest: false, storageNamespace: '../invalid' }); assert.equal(f.session.snapshot().userId, 'legacy-user'); assert.deepEqual(production.reads, ['farm:session:v1'])
  const local = platform(); assert.throws(() => farm(local, { apiBaseUrl: 'http://127.0.0.1:8955/api/iot/farm/v1', localTest: true, storageNamespace: '../invalid' }), /隔离配置无效/); assert.equal(local.reads.length, 0); assert.equal(local.writes.length, 0)
})
