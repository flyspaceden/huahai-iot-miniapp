function createApi(platform, getConfig, session, onAuthExpired = () => {}) {
  function request(path, { method = 'GET', data, company = true } = {}) {
    const cfg = getConfig()
    if (!cfg.apiBaseUrl) return Promise.reject(Object.assign(new Error('尚未配置新物联网服务地址'), { reason_code: 'NOT_CONFIGURED' }))
    if (!/^https:\/\//.test(cfg.apiBaseUrl) && !(cfg.localTest === true && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(cfg.apiBaseUrl + '/'))) {
      return Promise.reject(new Error('服务地址必须使用HTTPS；本机联调需显式开启localTest'))
    }
    const captured = session.snapshot()
    if (company && (!captured.userId || !captured.organizationId)) return Promise.reject(Object.assign(new Error('请先登录并选择已确认的公司'), { reason_code: 'AUTH_REQUIRED' }))
    if (/^\/organizations\//.test(path)) return Promise.reject(new Error('业务路径不能自行指定公司'))
    const url = cfg.apiBaseUrl.replace(/\/$/, '') + (company ? `/organizations/${encodeURIComponent(captured.organizationId)}` : '') + path
    return new Promise((resolve, reject) => platform.request({
      url, method, data, timeout: 20000,
      header: { 'Content-Type': 'application/json', ...(captured.token ? { Authorization: `Bearer ${captured.token}` } : {}) },
      success(response) {
        if (session.snapshot().generation !== captured.generation) return reject(Object.assign(new Error('账号或公司已切换，已丢弃旧请求结果'), { reason_code: 'CONTEXT_CHANGED' }))
        const body = response.data || {}
        if (response.statusCode >= 200 && response.statusCode < 300) return resolve(body.data)
        const detail = body.error || {}
        if (response.statusCode === 401 && captured.userId && captured.token) {
          session.logout()
          // 导航失败也必须返回原401，认证指针已锁住，持久队列不受影响。
          try { Promise.resolve(onAuthExpired()).catch(() => {}) } catch (_) {}
        }
        if (company && response.statusCode === 403 && session.blockAuthorization) session.blockAuthorization()
        reject(Object.assign(new Error(detail.message || '服务请求失败'), { reason_code: detail.reason_code || 'REQUEST_FAILED', status: response.statusCode, trace_id: body.trace_id, detail: detail.details, retryAfter: response.header && response.header['Retry-After'] }))
      },
      fail(error) { reject(Object.assign(new Error('网络暂时连接不上，请稍后重试。已保存的本机记录会保留。'), { reason_code: 'NETWORK_ERROR', retryable: true, detail: { platform_error: error.errMsg || '' } })) }
    }))
  }
  return { request, get: (path, opts) => request(path, opts), post: (path, data, opts) => request(path, { ...opts, method: 'POST', data }), patch: (path, data, opts) => request(path, { ...opts, method: 'PATCH', data }) }
}
module.exports = { createApi }
