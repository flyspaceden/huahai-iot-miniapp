const test = require('node:test')
const assert = require('node:assert/strict')
const { createFiles } = require('../miniprogram/services/files')
const { createSession } = require('../miniprogram/services/session')
const { createApi } = require('../miniprogram/services/api')

const grant = 'ab'.repeat(80) + '.' + 'cd'.repeat(32)
function fixture() {
  const stored = new Map(), downloads = [], claims = [], routes = []
  const state = { claim: null, claimStatus: 200, errorCode: '', holdClaim: false, reads: 0 }
  let pendingClaim
  const platform = {
    getStorageSync: key => stored.get(key), setStorageSync: (key, value) => stored.set(key, structuredClone(value)),
    request: options => {
      claims.push(options)
      if (state.holdClaim) { pendingClaim = options; return }
      options.success({ statusCode: state.claimStatus, data: state.claimStatus === 200 ? { data: state.claim || { url: '/api/iot/farm/v1/organizations/company-a/media/asset/download', headers: { 'X-Farm-Media-Grant': grant } } } : { error: { reason_code: 'AUTH_REQUIRED' } } })
    },
    downloadFile: options => downloads.push(options),
    getFileSystemManager: () => ({ readFile: options => { state.reads++; options.success({ data: JSON.stringify({ error: { reason_code: state.errorCode, message: '不可显示的原始令牌 ' + grant } }) }) } })
  }
  const session = createSession(platform)
  session.login({ user: { user_id: 'user-a' }, access_token: 'identity-a' })
  session.select({ access_token: 'token-a' }, { organization_id: 'company-a' })
  session.save('queue:v1', [{ id: 'original', files: [{ local_path: '/kept-original.jpg' }] }])
  const api = createApi(platform, () => ({ apiBaseUrl: 'https://farm.invalid/api/iot/farm/v1' }), session, () => routes.push('login'))
  const files = createFiles(platform, api, session, () => ({ apiBaseUrl: 'https://farm.invalid/api/iot/farm/v1' }))
  return { state, platform, session, api, files, downloads, claims, routes, stored, get pendingClaim() { return pendingClaim } }
}
async function started(h) { for (let i = 0; i < 10 && !h.downloads.length; i++) await Promise.resolve(); assert.equal(h.downloads.length, 1) }

test('普通资源URL不含授权，Bearer和120秒grant仅进入请求头，返回本机临时文件', async () => {
  const h = fixture(), result = h.files.download('asset')
  await started(h)
  const call = h.downloads[0]
  assert.equal(call.url, 'https://farm.invalid/api/iot/farm/v1/organizations/company-a/media/asset/download')
  assert(!call.url.includes(grant)); assert.deepEqual(call.header, { Authorization: 'Bearer token-a', 'X-Farm-Media-Grant': grant })
  assert.equal(h.claims[0].data.purpose, 'VIEW')
  call.success({ statusCode: 200, tempFilePath: '/wx-tmp/image.png' })
  assert.equal(await result, '/wx-tmp/image.png')
})

test('服务器返回的其他header不能覆盖当前会话Bearer', async () => {
  const h = fixture()
  h.state.claim = { url: 'https://farm.invalid/api/iot/farm/v1/organizations/company-a/media/asset/download', headers: { Authorization: 'Bearer attacker', Cookie: 'secret', 'X-Farm-Media-Grant': grant } }
  const result = h.files.download('asset', { purpose: 'DOWNLOAD' }); await started(h)
  assert.deepEqual(h.downloads[0].header, { Authorization: 'Bearer token-a', 'X-Farm-Media-Grant': grant })
  assert.equal(h.claims[0].data.purpose, 'DOWNLOAD')
  h.downloads[0].success({ statusCode: 200, tempFilePath: '/wx-tmp/document.pdf' }); await result
})

for (const url of [
  'https://external.invalid/api/iot/farm/v1/organizations/company-a/media/asset/download',
  '//external.invalid/api/iot/farm/v1/organizations/company-a/media/asset/download',
  'https://farm.invalid:443/api/iot/farm/v1/organizations/company-a/media/asset/download',
  '/api/iot/farm/v1/organizations/company-b/media/asset/download',
  '/api/iot/farm/v1/organizations/company-a/media/another/download',
  '/api/iot/farm/v1/organizations/company-a/media/asset/download?grant=secret',
  '/api/iot/farm/v1/organizations/company-a/media/asset/download#grant',
  '/api/iot/farm/v1/organizations/company-a/media/asset/download/',
  '/api/iot/farm/v1/media/private/legacy-token'
]) test('错误资源地址在发送Bearer前拒绝：' + url.split('?')[0], async () => {
  const h = fixture(); h.state.claim = { url, headers: { 'X-Farm-Media-Grant': grant } }
  await assert.rejects(h.files.download('asset'), error => error.reason_code === 'MEDIA_ACCESS_INVALID')
  assert.equal(h.downloads.length, 0)
})

for (const header of [undefined, '', 'not-a-grant', grant + '\n', grant + '\r', grant + '\u2028', grant + '\u2029', grant + '\r\nInjected: value']) test('缺失或坏授权头不发下载', async () => {
  const h = fixture(); h.state.claim = { url: '/api/iot/farm/v1/organizations/company-a/media/asset/download', headers: { 'X-Farm-Media-Grant': header } }
  await assert.rejects(h.files.download('asset'), error => error.reason_code === 'MEDIA_ACCESS_INVALID')
  assert.equal(h.downloads.length, 0)
})

test('排队页已隐藏或原公司改变，发起申领前立即停止', async () => {
  const h = fixture(), scope = h.session.snapshot()
  await assert.rejects(h.files.download('asset', { scope, active: () => false }), error => error.reason_code === 'CONTEXT_CHANGED')
  h.session.select({ access_token: 'token-b' }, { organization_id: 'company-b' })
  await assert.rejects(h.files.download('asset', { scope }), error => error.reason_code === 'CONTEXT_CHANGED')
  assert.equal(h.claims.length, 0); assert.equal(h.downloads.length, 0)
})

test('申领回包迟到新身份，不发文件请求也不退出新身份', async () => {
  const h = fixture(); h.state.holdClaim = true
  const pending = h.files.download('asset')
  h.session.login({ user: { user_id: 'new-user' }, access_token: 'new-identity' })
  h.session.select({ access_token: 'new-token' }, { organization_id: 'company-b' })
  h.pendingClaim.success({ statusCode: 401, data: { error: { reason_code: 'AUTH_REQUIRED' } } })
  await assert.rejects(pending, error => error.reason_code === 'CONTEXT_CHANGED')
  assert.equal(h.session.snapshot().userId, 'new-user'); assert.equal(h.routes.length, 0); assert.equal(h.downloads.length, 0)
})

for (const status of [200, 401, 403, 410]) test('下载回包迟到或新身份不接收旧文件／错误：' + status, async () => {
  const h = fixture(), pending = h.files.download('asset'); await started(h)
  h.session.login({ user: { user_id: 'new-user' }, access_token: 'new-identity' })
  h.session.select({ access_token: 'new-token' }, { organization_id: 'company-b' })
  h.downloads[0].success({ statusCode: status, tempFilePath: '/wx-tmp/old-result' })
  await assert.rejects(pending, error => error.reason_code === 'CONTEXT_CHANGED')
  assert.equal(h.session.snapshot().userId, 'new-user'); assert.equal(h.routes.length, 0); assert.equal(h.state.reads, 0)
})

for (const [status, code] of [[403, 'MEDIA_ACCESS_INVALID'], [410, 'MEDIA_ACCESS_EXPIRED']]) test('短期grant失效不注销有效会话、不清离线队列：' + code, async () => {
  const h = fixture(), before = JSON.stringify([...h.stored]), pending = h.files.download('asset'); await started(h)
  h.state.errorCode = code
  h.downloads[0].success({ statusCode: status, tempFilePath: '/wx-tmp/error.json' })
  await assert.rejects(pending, error => { assert.equal(error.reason_code, code); assert(!error.message.includes(grant)); assert.doesNotMatch(error.message, /令牌|Bearer|https?:/); return true })
  assert.equal(h.session.snapshot().token, 'token-a'); assert.equal(h.routes.length, 0)
  assert.equal(JSON.stringify([...h.stored]), before)
})

test('真正401仅注销冻结会话，队列和原件仍保持', async () => {
  const h = fixture(), queueKey = h.session.key('queue:v1'), queueBefore = JSON.stringify(h.stored.get(queueKey)), pending = h.files.download('asset'); await started(h)
  h.state.errorCode = 'AUTH_REQUIRED'; h.downloads[0].success({ statusCode: 401, tempFilePath: '/wx-tmp/error.json' })
  await assert.rejects(pending, error => error.status === 401)
  assert.equal(h.session.snapshot().userId, ''); assert.deepEqual(h.routes, ['login']); assert.equal(JSON.stringify(h.stored.get(queueKey)), queueBefore)
})

test('真正资源403沿原权限遮罩，但不改本机队列', async () => {
  const h = fixture(), queueKey = h.session.key('queue:v1'), queueBefore = JSON.stringify(h.stored.get(queueKey)), pending = h.files.download('asset'); await started(h)
  h.state.errorCode = 'SCOPE_FORBIDDEN'; h.downloads[0].success({ statusCode: 403, tempFilePath: '/wx-tmp/error.json' })
  await assert.rejects(pending, error => error.reason_code === 'SCOPE_FORBIDDEN')
  assert.equal(h.session.snapshot().token, 'token-a'); assert.equal(h.session.load('bootstrap', null), null); assert.equal(JSON.stringify(h.stored.get(queueKey)), queueBefore)
})

test('网络错误只显示中文，不返回平台原始URL或header', async () => {
  const h = fixture(), pending = h.files.download('asset'); await started(h)
  h.downloads[0].fail({ errMsg: 'download failed ' + grant })
  await assert.rejects(pending, error => { assert.equal(error.reason_code, 'NETWORK_ERROR'); assert(!JSON.stringify(error).includes(grant)); assert.doesNotMatch(JSON.stringify(error), /Bearer|https?:/); return true })
})

test('下载SDK同步抛出错误也不会把授权头带入异常或悬挂', async () => {
  const h = fixture(); h.platform.downloadFile = () => { throw new Error('raw SDK header ' + grant) }
  await assert.rejects(h.files.download('asset'), error => error.message === '文件下载未启动，请稍后重试' && !JSON.stringify(error).includes(grant))
})

test('认证状态本机写入失败仍按401失效当前会话，保留队列且不输出底层异常', async () => {
  const h = fixture(), pending = h.files.download('asset'); await started(h)
  const before = JSON.stringify([...h.stored]), generation = h.session.snapshot().generation
  let notified = 0
  h.session.subscribe(() => { notified++ })
  h.state.errorCode = 'AUTH_REQUIRED'; h.platform.setStorageSync = () => { throw new Error('raw disk detail ' + grant) }
  h.downloads[0].success({ statusCode: 401, tempFilePath: '/wx-tmp/error.json' })
  await assert.rejects(pending, error => {
    assert.equal(error.reason_code, 'AUTH_REQUIRED'); assert.equal(error.status, 401)
    assert.equal(error.message, '登录已失效，请重新登录')
    assert(!JSON.stringify(error).includes(grant)); assert.doesNotMatch(error.message, /raw|Bearer|https?:/)
    return true
  })
  assert.equal(h.session.snapshot().userId, ''); assert.equal(h.session.snapshot().token, '')
  assert.equal(h.session.snapshot().generation, generation + 1); assert.equal(notified, 1)
  assert.deepEqual(h.routes, ['login']); assert.equal(JSON.stringify([...h.stored]), before)
  assert.equal(h.claims.length, 1); assert.equal(h.downloads.length, 1)
})
