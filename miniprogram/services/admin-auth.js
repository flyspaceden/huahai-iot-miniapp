const SESSION_COOKIE = '__Host-huai_admin_session'
const MFA_COOKIE = '__Host-huai_admin_mfa'
const modeOf = scope => scope && (scope.authMode || scope.auth_mode) || 'WECHAT_BEARER'
const platformUser = user => !!user && typeof user.user_id === 'string' && !!user.user_id && Array.isArray(user.roles) && user.roles.includes('PLATFORM_SUPER_ADMIN')
function failure(message, reason_code = 'ADMIN_AUTH_INVALID', status) { return Object.assign(new Error(message), { reason_code, ...(status ? { status } : {}) }) }
function adminConfig(config) {
  const base = String(config.apiBaseUrl || '').replace(/\/$/, '')
  const match = /^(https?:\/\/[^/?#]+)\/api\/iot\/farm\/v1$/.exec(base)
  if (!match || !/^https:\/\//.test(base) && !(config.localTest === true && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(base))) throw failure('管理员服务地址需要核对', 'NOT_CONFIGURED')
  return { origin: match[1], admin: match[1] + '/api/iot/admin/v1', farm: base }
}
function validCookie(value, name = SESSION_COOKIE) { return typeof value === 'string' && value.startsWith(name + '=') && /^[A-Za-z0-9_-]{1,4096}$/.test(value.slice(name.length + 1)) }
function responseCookie(response, name) {
  let lines = response.cookies
  if (!Array.isArray(lines) || !lines.length) {
    lines = []
    for (const key of Object.keys(response.header || {})) if (key.toLowerCase() === 'set-cookie') {
      const values = response.header[key]
      lines.push(...(Array.isArray(values) ? values : [values]))
    }
  }
  const matches = []
  for (const line of lines) {
    if (typeof line !== 'string' || /[\r\n\u2028\u2029]/.test(line)) throw failure('登录Cookie返回不完整，请重新登录')
    // 仅在下一条name=value前分隔，保留Expires日期中的逗号。
    for (const part of line.split(/,(?=\s*[^\s;,=]+\s*=)/)) {
      const pair = part.split(';', 1)[0].trim()
      if (pair.split('=', 1)[0].trim() !== name) continue
      if (!validCookie(pair, name) || /;\s*max-age\s*=\s*(?:0|-[0-9]+)(?:\s*;|\s*$)/i.test(part)) throw failure('登录Cookie无效，请重新登录')
      matches.push(pair)
    }
  }
  if (matches.length !== 1) throw failure('登录Cookie缺失或存在歧义，请重新登录')
  return matches[0]
}
function createAdminAuth(platform, getConfig, session, onAuthExpired = () => {}) {
  let challenge = null, epoch = 0, verifying = false, refreshing = null
  const consumedRefresh = new Set()
  function request(path, method, data, credentials, farm = false, extraHeaders = {}) {
    const cfg = adminConfig(getConfig())
    const header = { 'Content-Type': 'application/json', Origin: cfg.origin, ...extraHeaders }
    if (credentials) {
      if (!validCookie(credentials.adminCookie) && !validCookie(credentials.adminCookie, MFA_COOKIE)) return Promise.reject(failure('管理员会话已失效，请重新登录', 'AUTH_REQUIRED', 401))
      header.Cookie = credentials.adminCookie
      if (credentials.csrfToken) header['X-CSRF-Token'] = credentials.csrfToken
    }
    return new Promise((resolve, reject) => platform.request({ url: (farm ? cfg.farm : cfg.admin) + path, method, data, header, timeout: 20000,
      success(response) {
        const body = response.data
        if (response.statusCode >= 200 && response.statusCode < 300 && body && typeof body === 'object' && !Array.isArray(body) && body.data && typeof body.data === 'object') return resolve({ data: body.data, response })
        const reason = body && body.error && body.error.reason_code
        const messages = { AUTH_INVALID_CREDENTIALS: '账号或密码不正确', AUTH_LOGIN_TEMPORARILY_LOCKED: '登录尝试过多，请稍后重试', AUTH_MFA_NOT_ENROLLED: '此账号尚未完成后台要求的多重验证，请在原后台处理', AUTH_MFA_TEMPORARILY_LOCKED: '验证尝试过多，请稍后重试', AUTH_MFA_CODE_INVALID: '验证码不正确，请重试', AUTH_MFA_CHALLENGE_INVALID: '验证已过期，请重新输入账号密码' }
        reject(failure(messages[reason] || (response.statusCode === 401 ? '管理员会话已失效，请重新登录' : response.statusCode === 403 ? '当前管理员权限不可用' : '管理员服务返回未确认，请稍后重试'), /^[A-Z][A-Z0-9_]{1,80}$/.test(reason || '') ? reason : 'ADMIN_AUTH_FAILED', response.statusCode))
      }, fail() { reject(failure('管理员服务连接未确认，请检查网络后重试', 'NETWORK_ERROR')) }
    }))
  }
  function clearChallenge() { challenge = null; epoch++ }
  async function revoke(credentials) { return (await request('/auth/logout', 'POST', {}, credentials)).data }
  async function checked(data, credentials, active = () => true, temporary = true) {
    try {
      if (!active()) throw failure('登录方式已切换，已丢弃旧登录结果', 'CONTEXT_CHANGED')
      if (!platformUser(data.user)) throw failure('此入口仅支持平台超级管理员，请使用对应后台', 'ADMIN_PLATFORM_REQUIRED', 403)
      const adminUser = (await request('/me', 'GET', undefined, credentials)).data
      if (!active()) throw failure('登录方式已切换，已丢弃旧登录结果', 'CONTEXT_CHANGED')
      if (!platformUser(adminUser) || adminUser.user_id !== data.user.user_id) throw failure('此入口仅支持平台超级管理员，请使用对应后台', 'ADMIN_PLATFORM_REQUIRED', 403)
      const businessUser = (await request('/me', 'GET', undefined, credentials, true)).data
      if (!active()) throw failure('登录方式已切换，已丢弃旧登录结果', 'CONTEXT_CHANGED')
      if (!businessUser || typeof businessUser.user_id !== 'string' || !businessUser.user_id) throw failure('管理员业务身份尚未确认，请重新登录')
      return { status: 'AUTHENTICATED', adminUser, businessUser, ...credentials }
    } catch (error) {
      // 新登录失败清理临时会话；恢复中的瞬时读失败保留旧会话供重试。
      if (temporary || error.status === 401 || error.reason_code === 'ADMIN_PLATFORM_REQUIRED') { try { await revoke(credentials) } catch (_) {} }
      throw error
    }
  }
  async function authenticated(result, active) {
    const data = result.data
    if (data.status !== 'AUTHENTICATED' || typeof data.csrf_token !== 'string' || !/^[A-Za-z0-9_-]{1,4096}$/.test(data.csrf_token)) throw failure('管理员认证回执不完整，请重新登录')
    const credentials = { adminCookie: responseCookie(result.response, SESSION_COOKIE), csrfToken: data.csrf_token }
    return checked(data, credentials, active)
  }
  async function begin(loginName, password) {
    clearChallenge(); const attempt = epoch
    if (typeof loginName !== 'string' || !loginName.trim() || loginName.trim().length > 128 || typeof password !== 'string' || !password || password.length > 1024) throw failure('请填写管理员账号和密码')
    const result = await request('/auth/login', 'POST', { login_name: loginName.trim(), password })
    const active = () => epoch === attempt
    if (result.data.status === 'MFA_REQUIRED') {
      if (!active()) throw failure('登录方式已切换，已丢弃旧登录结果', 'CONTEXT_CHANGED')
      const seconds = result.data.expires_in_seconds
      if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 3600) throw failure('验证有效期未确认，请重新登录')
      challenge = { cookie: responseCookie(result.response, MFA_COOKIE), expiresAt: Date.now() + seconds * 1000, attempt }
      return { status: 'MFA_REQUIRED', expiresInSeconds: seconds }
    }
    return authenticated(result, active)
  }
  async function verify({ code, recoveryCode } = {}) {
    if (verifying) throw failure('验证码正在核对，请稍候')
    const pending = challenge
    if (!pending || pending.expiresAt <= Date.now()) { clearChallenge(); throw failure('验证已过期，请重新输入账号密码', 'AUTH_MFA_CHALLENGE_INVALID', 401) }
    if ((code !== undefined) === (recoveryCode !== undefined) || code !== undefined && !/^[0-9]{6}$/.test(code) || recoveryCode !== undefined && (typeof recoveryCode !== 'string' || recoveryCode.length < 8 || recoveryCode.length > 256)) throw failure('请填写六位验证码或有效恢复码')
    verifying = true
    try {
      const result = await request(recoveryCode === undefined ? '/auth/mfa/verify' : '/auth/mfa/recovery/verify', 'POST', recoveryCode === undefined ? { code } : { recovery_code: recoveryCode }, { adminCookie: pending.cookie })
      const verified = await authenticated(result, () => challenge === pending && epoch === pending.attempt)
      challenge = null; return verified
    } catch (error) { if (error.reason_code === 'AUTH_MFA_CHALLENGE_INVALID' || error.status === 429) clearChallenge(); throw error }
    finally { verifying = false }
  }
  async function restore(credentials) {
    const result = await request('/auth/session/bootstrap', 'POST', {}, credentials)
    if (result.data.status !== 'AUTHENTICATED' || !/^[A-Za-z0-9_-]{1,4096}$/.test(result.data.csrf_token || '')) throw failure('管理员恢复回执不完整，请重新登录')
    return checked(result.data, { adminCookie: credentials.adminCookie, csrfToken: result.data.csrf_token }, undefined, false)
  }
  function refresh(credentials) {
    if (refreshing) return refreshing.cookie === credentials.adminCookie ? refreshing.promise : Promise.reject(failure('另一管理员会话正在续期'))
    if (consumedRefresh.has(credentials.adminCookie)) return Promise.reject(failure('原续期结果尚未确认，请重新登录', 'ADMIN_REFRESH_UNCERTAIN', 401))
    consumedRefresh.add(credentials.adminCookie)
    const promise = (async () => {
      const result = await request('/auth/refresh', 'POST', {}, credentials)
      const rotated = { adminCookie: responseCookie(result.response, SESSION_COOKIE), csrfToken: result.data.csrf_token }
      if (result.data.status !== 'AUTHENTICATED' || !/^[A-Za-z0-9_-]{1,4096}$/.test(rotated.csrfToken || '')) throw failure('管理员续期结果尚未确认，请重新登录', 'ADMIN_REFRESH_UNCERTAIN', 401)
      const adminUser = (await request('/me', 'GET', undefined, rotated)).data
      return checked({ user: adminUser }, rotated)
    })()
    refreshing = { cookie: credentials.adminCookie, promise }
    promise.finally(() => { if (refreshing && refreshing.promise === promise) refreshing = null }).catch(() => {})
    return promise
  }
  async function scopedRequest(path, options = {}, organizationId, paginated = false) {
    const method = String(options.method || 'GET').toUpperCase()
    const resource = typeof path === 'string' ? path.split('?', 1)[0] : ''
    if (typeof path !== 'string' || /[\\%]|[^\x21-\x7e]/.test(resource) || !/^\/(?!\/)[^#\r\n]*$/.test(path) || /^\/auth(?:\/|$)/.test(path) || /(?:^|\/)\.\.?(?:\/|$|\?)/.test(path) || !['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) throw failure('管理员请求路径无效')
    const captured = session && session.snapshot()
    if (!captured || modeOf(captured) !== 'IAM_COOKIE' || !session.authReady(captured) || !platformUser(captured.adminUser)) throw failure('请先登录平台超级管理员', 'AUTH_REQUIRED', 401)
    if (organizationId !== undefined && (typeof organizationId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(organizationId))) throw failure('公司编号无效')
    const credentials = session.adminCredentials(captured), extraHeaders = {}
    for (const [option, header] of [['idempotencyKey', 'Idempotency-Key'], ['ifMatch', 'If-Match']]) {
      if (options[option] === undefined) continue
      const value = String(options[option])
      if (!/^[A-Za-z0-9_\-".:]{1,128}$/.test(value)) throw failure('管理员请求版本或原操作编号无效')
      extraHeaders[header] = value
    }
    try {
      const result = await request(organizationId === undefined ? path : '/organizations/' + encodeURIComponent(organizationId) + path, method, options.data, credentials, organizationId !== undefined, extraHeaders)
      if (!session.matches(captured)) throw failure('账号或公司已切换，已丢弃旧请求结果', 'CONTEXT_CHANGED')
      if (paginated) {
        if (!Array.isArray(result.data)) throw failure('后台列表返回不完整，请重新读取')
        const values = Object.keys(result.response.header || {}).filter(key => key.toLowerCase() === 'x-next-cursor').map(key => result.response.header[key])
        if (values.length > 1 || values.length && (typeof values[0] !== 'string' || values[0].length > 4096 || /[\r\n]/.test(values[0]))) throw failure('后台分页标记需要核对')
        const cursor = values[0] || null
        return { items: result.data, next_cursor: cursor, has_more: !!cursor }
      }
      return result.data
    } catch (error) {
      if (!session.matches(captured)) throw failure('账号或公司已切换，已丢弃旧请求结果', 'CONTEXT_CHANGED')
      if (error.status === 401) { session.logout(); try { Promise.resolve(onAuthExpired()).catch(() => {}) } catch (_) {} }
      throw error
    }
  }
  return { begin, verify, restore, refresh, logout: revoke, clearChallenge,
    requestAdmin: (path, options) => scopedRequest(path, options),
    requestAdminPage: (path, options) => scopedRequest(path, options, undefined, true),
    requestFarmCompany: (organizationId, path, options) => scopedRequest(path, options, organizationId)
  }
}
module.exports = { createAdminAuth, responseCookie, validCookie, platformUser, modeOf, adminConfig, SESSION_COOKIE, MFA_COOKIE }
