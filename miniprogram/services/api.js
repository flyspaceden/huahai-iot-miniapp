const { displayError } = require('./labels')
const { modeOf } = require('./admin-auth')
function serviceMessage(detail, status) {
  if (typeof detail.message === 'string' && /[\u3400-\u9fff]/.test(detail.message)) return detail.message
  return ({401:'登录已失效，请重新登录',403:'当前账号没有这项权限，请联系场长或公司超级管理员',404:'资源不存在或当前不可访问',409:'资料已更新或存在冲突，请重新读取后核对',410:'本次文件访问已过期，请重新读取',422:'填写内容有误，请核对后重试',429:'操作太频繁，请稍后重试'})[status] || (status >= 500 ? '服务暂不可用，请稍后重试' : '服务请求失败，请稍后重试')
}
// 设备报修的 SCOPE_FORBIDDEN 只表示“这台设备不在你可见的塘里”（设备刚被移走等），不代表公司授权失效，不能触发 blockAuthorization。
// 只豁免这两个接口上的这一个原因码；其他 403 照旧。
const KEEP_AUTHORIZATION = /^\/device-(?:work-orders|board)(?:[/?]|$)/
// AI 分析报告列表是“报告”页的附加读取：公司没开通、接口还没上线或这项权限刚变化时，403 只表示看不到这一项，
// 不代表公司授权失效，任何原因码都不触发 blockAuthorization（只豁免这个列表本身，下载仍走 media 接口原规则）。
// AI 会员只豁免下级接口（/ai-membership/...，办理类只限公司最高权限，403 只表示这个人不能办理）；
// 总览 GET /ai-membership 所有成员都能读，它回 403 照旧算授权失效。
const KEEP_AUTHORIZATION_ANY = /^\/(?:ai-reports(?:\?|$)|ai-membership\/)/
function keepsAuthorization(path, detail) { return typeof path === 'string' && (detail.reason_code === 'SCOPE_FORBIDDEN' && KEEP_AUTHORIZATION.test(path) || KEEP_AUTHORIZATION_ANY.test(path)) }
function createApi(platform, getConfig, session, onAuthExpired = () => {}) {
  function responseError(response, captured, company, download = false, identityExchange = false, path = '') {
    const current = session.snapshot()
    if (current.generation !== captured.generation || modeOf(current) !== modeOf(captured) || current.token !== captured.token || current.userId !== captured.userId || current.organizationId !== captured.organizationId) return Object.assign(new Error('账号或公司已切换，已丢弃旧请求结果'), { reason_code: 'CONTEXT_CHANGED' })
    const body = response.data || {}, detail = body.error || {}
    if (!identityExchange && response.statusCode === 401 && captured.userId && (captured.token || modeOf(captured) === 'IAM_COOKIE')) {
      session.logout()
      // 登录失效只更换认证指针，原草稿和离线队列继续保留。
      try { Promise.resolve(onAuthExpired()).catch(() => {}) } catch (_) {}
    }
    if (company && response.statusCode === 403 && (!download || detail.reason_code === 'SCOPE_FORBIDDEN') && !(!download && keepsAuthorization(path, detail)) && session.blockAuthorization) session.blockAuthorization()
    return Object.assign(new Error(serviceMessage(detail, response.statusCode)), { reason_code: detail.reason_code || 'REQUEST_FAILED', status: response.statusCode, trace_id: body.trace_id, detail: detail.details, retryAfter: response.header && response.header['Retry-After'] })
  }
  function request(path, { method = 'GET', data, company = true } = {}) {
    const cfg = getConfig()
    if (!cfg.apiBaseUrl) return Promise.reject(Object.assign(new Error('尚未配置新物联网服务地址'), { reason_code: 'NOT_CONFIGURED' }))
    if (!/^https:\/\//.test(cfg.apiBaseUrl) && !(cfg.localTest === true && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(cfg.apiBaseUrl + '/'))) {
      return Promise.reject(new Error('服务地址必须使用HTTPS；本机联调请开启本地测试模式'))
    }
    const captured = session.snapshot()
    if (company && (!captured.userId || !captured.organizationId)) return Promise.reject(Object.assign(new Error('请先登录并选择已确认的公司'), { reason_code: 'AUTH_REQUIRED' }))
    if (/^\/organizations\//.test(path)) return Promise.reject(new Error('业务路径不能自行指定公司'))
    if (typeof path !== 'string' || /[\\]/.test(path.split('?', 1)[0]) || /%(?:2e|2f|5c)/i.test(path.split('?', 1)[0]) || /(?:^|\/)\.\.?(?:\/|$|\?)/.test(path) || !/^\/(?!\/)[^#\r\n]*$/.test(path)) return Promise.reject(new Error('业务路径无效'))
    const identityExchange = ['/auth/wechat', '/auth/local-session'].includes(path)
    let header
    try { header = identityExchange ? {} : session.authHeaders ? session.authHeaders(captured, method) : captured.token ? { Authorization: `Bearer ${captured.token}` } : {} } catch (error) { return Promise.reject(error) }
    if (modeOf(captured) === 'IAM_COOKIE' && company && path !== '/bootstrap' && session.companyReady && !session.companyReady(captured)) return Promise.reject(Object.assign(new Error('公司权限尚未在线核对，请重新读取公司资料'), { reason_code: 'AUTH_REQUIRED' }))
    const url = cfg.apiBaseUrl.replace(/\/$/, '') + (company ? `/organizations/${encodeURIComponent(captured.organizationId)}` : '') + path
    return new Promise((resolve, reject) => platform.request({
      url, method, data, timeout: 20000,
      header: { 'Content-Type': 'application/json', ...header },
      success(response) {
        if (session.snapshot().generation !== captured.generation) return reject(Object.assign(new Error('账号或公司已切换，已丢弃旧请求结果'), { reason_code: 'CONTEXT_CHANGED' }))
        const body = response.data || {}
        if (response.statusCode >= 200 && response.statusCode < 300) {
          if (typeof body !== 'object' || Array.isArray(body) || !Object.prototype.hasOwnProperty.call(body, 'data')) return reject(Object.assign(new Error(method === 'GET' ? '服务返回结果不完整，请稍后重新读取' : '服务返回结果不完整，保存结果尚未确认；请保留原操作并继续核对'), { reason_code: 'RESPONSE_INCOMPLETE', retryable: true }))
          return resolve(body.data)
        }
        reject(responseError(response, captured, company, false, identityExchange, path))
      },
      fail(error) { const detail = { platform_error: error.errMsg || '' }; reject(Object.assign(new Error(displayError({ reason_code: 'NETWORK_ERROR', detail })), { reason_code: 'NETWORK_ERROR', retryable: true, detail })) }
    }))
  }
  return { request, get: (path, opts) => request(path, opts), post: (path, data, opts) => request(path, { ...opts, method: 'POST', data }), patch: (path, data, opts) => request(path, { ...opts, method: 'PATCH', data }), downloadError: (response, captured) => responseError(response, captured, true, true) }
}
module.exports = { createApi }
