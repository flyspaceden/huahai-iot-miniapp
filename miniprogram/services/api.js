function serviceMessage(detail, status) {
  if (typeof detail.message === 'string' && /[\u3400-\u9fff]/.test(detail.message)) return detail.message
  return ({401:'登录已失效，请重新登录',403:'当前账号没有这项权限，请联系公司负责人',404:'资源不存在或当前不可访问',409:'资料已更新或存在冲突，请重新读取后核对',422:'填写内容有误，请核对后重试',429:'操作太频繁，请稍后重试'})[status] || (status >= 500 ? '服务暂不可用，请稍后重试' : '服务请求失败，请稍后重试')
}
function createApi(platform, getConfig, session, onAuthExpired = () => {}) {
  function request(path, { method = 'GET', data, company = true } = {}) {
    const cfg = getConfig()
    if (!cfg.apiBaseUrl) return Promise.reject(Object.assign(new Error('尚未配置新物联网服务地址'), { reason_code: 'NOT_CONFIGURED' }))
    if (!/^https:\/\//.test(cfg.apiBaseUrl) && !(cfg.localTest === true && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(cfg.apiBaseUrl + '/'))) {
      return Promise.reject(new Error('服务地址必须使用HTTPS；本机联调请开启本地测试模式'))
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
        reject(Object.assign(new Error(serviceMessage(detail, response.statusCode)), { reason_code: detail.reason_code || 'REQUEST_FAILED', status: response.statusCode, trace_id: body.trace_id, detail: detail.details, retryAfter: response.header && response.header['Retry-After'] }))
      },
      fail(error) { reject(Object.assign(new Error('网络暂时连接不上，请稍后重试。已保存的本机记录会保留。'), { reason_code: 'NETWORK_ERROR', retryable: true, detail: { platform_error: error.errMsg || '' } })) }
    }))
  }
  return { request, get: (path, opts) => request(path, opts), post: (path, data, opts) => request(path, { ...opts, method: 'POST', data }), patch: (path, data, opts) => request(path, { ...opts, method: 'PATCH', data }) }
}
module.exports = { createApi }
