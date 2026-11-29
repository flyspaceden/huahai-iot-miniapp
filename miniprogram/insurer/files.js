// 保险公司人员看文件（现场照片、报告和检测资料）专用的下载：身份级会话，不带公司。
// 先为这口塘的这个文件换一次短时凭据，核对下载地址恰好是约定的保险下载地址、凭据格式正确，再带登录头和凭据头下载。
// 只有查看用途，不提供保存到手机。做法照 services/files.js 的 download。
const insurerOf = scope => scope && scope.insurer ? scope.insurer.insurer_id : ''

function invalid() { return Object.assign(new Error('文件访问授权不完整，已停止下载'), { reason_code: 'MEDIA_ACCESS_INVALID' }) }

async function download(f, unitId, assetId, { active = () => true } = {}) {
  const scope = f.session.snapshot()
  // 账号、保险身份或页面变了，结果一律丢弃。
  function context() {
    const now = f.session.snapshot()
    if (now.generation !== scope.generation || now.userId !== scope.userId || now.token !== scope.token || insurerOf(now) !== insurerOf(scope) || !active()) throw Object.assign(new Error('账号或页面已切换，文件结果已丢弃'), { reason_code: 'CONTEXT_CHANGED' })
  }
  context()
  if (!scope.userId || !insurerOf(scope) || typeof unitId !== 'string' || !unitId || typeof assetId !== 'string' || !assetId) throw Object.assign(new Error('请重新登录后再打开文件'), { reason_code: 'AUTH_REQUIRED' })
  const grant = await f.api.post('/insurer/units/' + encodeURIComponent(unitId) + '/media/' + encodeURIComponent(assetId) + '/access', {}, { company: false })
  context()
  const config = f.config || {}, base = String(config.apiBaseUrl || '').replace(/\/$/, '')
  const origin = /^https?:\/\/[^/]+/.exec(base)
  const expected = base + '/insurer/media/' + encodeURIComponent(assetId) + '/download'
  const safeBase = /^https:\/\//.test(base) || config.localTest === true && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(base + '/')
  const url = grant && typeof grant.url === 'string' && grant.url.startsWith('/') && origin ? origin[0] + grant.url : grant && grant.url
  const key = grant && grant.headers && grant.headers['X-Farm-Media-Grant']
  if (!origin || !safeBase || url !== expected || typeof key !== 'string' || /[\r\n\u2028\u2029]/.test(key) || !/^[0-9a-f]{2,4096}\.[0-9a-f]{64}$/.test(key)) throw invalid()
  return new Promise((resolve, reject) => {
    function current() { try { context(); return true } catch (error) { reject(error); return false } }
    let header
    try { header = { ...(f.session.authHeaders ? f.session.authHeaders(scope, 'GET') : { Authorization: 'Bearer ' + scope.token }), 'X-Farm-Media-Grant': key } }
    catch (error) { reject(error); return }
    const options = { url, timeout: 60000, header, success: async response => {
      if (!current()) return
      if (response.statusCode === 200 && typeof response.tempFilePath === 'string' && response.tempFilePath.trim()) return resolve(response.tempFilePath)
      if (response.statusCode === 200) return reject(new Error('文件下载未完成，请重试'))
      // 失败时尽量读出服务端的原因码（凭据过期、看不到等），读不出就按一般失败处理。
      let code = ''
      if (response.tempFilePath && wx.getFileSystemManager) {
        try {
          const raw = await new Promise((done, fail) => wx.getFileSystemManager().readFile({ filePath: response.tempFilePath, encoding: 'utf8', success: value => done(value.data), fail }))
          if (typeof raw === 'string' && raw.length <= 8192) { const body = JSON.parse(raw); if (body && body.error && /^[A-Z][A-Z0-9_]{2,63}$/.test(body.error.reason_code || '')) code = body.error.reason_code }
        } catch (_) { /* 读不出原因码时按一般失败处理 */ }
      }
      if (!current()) return
      const messages = { MEDIA_GRANT_EXPIRED: '文件访问已过期，请重新打开', RESOURCE_NOT_FOUND: '这个文件现在看不到了', AUTH_REQUIRED: '登录已失效，请重新登录' }
      reject(Object.assign(new Error(messages[code] || '文件下载失败，请重试'), { reason_code: code || 'REQUEST_FAILED', status: response.statusCode }))
    }, fail: () => { if (current()) reject(Object.assign(new Error('文件下载失败，请检查网络后重试'), { reason_code: 'NETWORK_ERROR', retryable: true })) } }
    try { wx.downloadFile(options) } catch (_) { if (current()) reject(new Error('文件下载未启动，请稍后重试')) }
  })
}

module.exports = { download }
