const { validCookie, platformUser, modeOf, adminConfig } = require('./admin-auth')
function createSession(platform, storageNamespace, getConfig = () => ({})) {
  if (storageNamespace !== undefined && (typeof storageNamespace !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(storageNamespace))) throw new Error('本地存储隔离配置无效，已停止读取本机资料')
  const prefix = storageNamespace === undefined ? 'farm' : 'farm-local:' + storageNamespace
  const sessionKey = prefix + ':session:v1'
  const empty = () => ({ authMode: 'WECHAT_BEARER', userId: '', organizationId: '', token: '', user: null })
  let current = platform.getStorageSync(sessionKey) || empty()
  let generation = 0, adminVerified = false, companyVerified = false
  const listeners = new Set(), blockedAuthorization = new Set()
  function notify() { for (const listener of listeners) { try { listener() } catch (_) {} } }
  function snapshot() { const { adminCookie, csrfToken, ...visible } = current; return { ...visible, authMode: modeOf(current), generation, authVerified: modeOf(current) !== 'IAM_COOKIE' || adminVerified } }
  function matches(scope) { return !!scope && scope.generation === generation && modeOf(scope) === modeOf(current) && scope.userId === current.userId && scope.organizationId === current.organizationId }
  function assertCurrent(scope) { if (!matches(scope)) throw Object.assign(new Error('账号或公司已切换，已丢弃旧请求结果'), { reason_code: 'CONTEXT_CHANGED' }) }
  function authenticated(scope = snapshot()) { return matches(scope) && !!current.userId && (modeOf(current) === 'IAM_COOKIE' ? !!current.adminUserId && validCookie(current.adminCookie) && !!current.csrfToken : modeOf(current) === 'WECHAT_BEARER' && !!current.token) }
  function persist(next) {
    try { platform.setStorageSync(sessionKey, next) } catch (_) { throw new Error('登录状态暂未保存在本机，请重试') }
    current = next; generation++; companyVerified = false; notify()
  }
  function invalidate(next) {
    current = next; generation++; companyVerified = false
    let saved = true
    try { platform.setStorageSync(sessionKey, next) } catch (_) { saved = false }
    notify(); return saved
  }
  function adminCandidate(result) {
    if (!result || result.status !== 'AUTHENTICATED' || !platformUser(result.adminUser) || !result.businessUser || !result.businessUser.user_id || !validCookie(result.adminCookie) || !/^[A-Za-z0-9_-]{1,4096}$/.test(result.csrfToken || '')) throw new Error('身份服务未返回有效管理员和业务会话')
    return { authMode: 'IAM_COOKIE', adminUserId: result.adminUser.user_id, adminUser: result.adminUser, userId: result.businessUser.user_id, user: result.businessUser, token: '', adminCookie: result.adminCookie, csrfToken: result.csrfToken, organizationId: '', company: null }
  }
  const service = {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    snapshot,
    publicSnapshot() { const { token, ...visible } = snapshot(); return visible },
    matches, isAuthenticated: authenticated,
    authReady(scope = snapshot()) { return authenticated(scope) && (modeOf(current) !== 'IAM_COOKIE' || adminVerified) },
    companyReady(scope = snapshot()) { return this.authReady(scope) && !!current.organizationId && (modeOf(current) !== 'IAM_COOKIE' || companyVerified) },
    adminCredentials(scope = snapshot()) { assertCurrent(scope); if (modeOf(current) !== 'IAM_COOKIE' || !authenticated(scope)) throw new Error('请先登录管理员'); return { adminCookie: current.adminCookie, csrfToken: current.csrfToken } },
    authHeaders(scope = snapshot(), method = 'GET') {
      assertCurrent(scope)
      if (!authenticated(scope)) return {}
      if (modeOf(current) !== 'IAM_COOKIE') return { Authorization: 'Bearer ' + current.token }
      if (!adminVerified) throw Object.assign(new Error('管理员会话尚未在线核对，请先重新登录'), { reason_code: 'AUTH_REQUIRED' })
      return { Cookie: current.adminCookie, Origin: adminConfig(getConfig()).origin, ...(['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase()) ? {} : { 'X-CSRF-Token': current.csrfToken }) }
    },
    login(result, expected) {
      if (expected) assertCurrent(expected)
      const user = result && result.user || {}
      const next = { authMode: 'WECHAT_BEARER', userId: user.user_id, user, token: result && result.access_token, organizationId: '', company: null }
      if (!next.userId || !next.token) throw new Error('身份服务未返回有效用户和会话')
      persist(next); adminVerified = false
    },
    loginAdmin(result, expected) {
      if (expected) assertCurrent(expected)
      const next = adminCandidate(result)
      // 持久化成功之前保留原微信身份；监听只在完整提交之后触发。
      const previous = adminVerified; adminVerified = true
      try { persist(next) } catch (error) { adminVerified = previous; throw error }
    },
    restoreAdmin(result, expected) {
      assertCurrent(expected)
      const next = adminCandidate(result)
      if (modeOf(current) !== 'IAM_COOKIE' || next.userId !== current.userId || next.adminUserId !== current.adminUserId) throw new Error('恢复身份与原管理员不一致，请重新登录')
      const previous = adminVerified; adminVerified = true
      try { persist({ ...next, organizationId: current.organizationId, company: current.company }) } catch (error) { adminVerified = previous; throw error }
    },
    select(result, company) {
      const next = { ...current, token: modeOf(current) === 'IAM_COOKIE' ? '' : result && result.access_token || current.token, organizationId: company && company.organization_id, company }
      if (modeOf(current) === 'IAM_COOKIE' && (!adminVerified || !result || result.token_type !== 'IAM_COOKIE' || !result.user || result.user.user_id !== current.userId || result.organization_id !== next.organizationId || result.access_token)) throw new Error('管理员公司身份未确认，请重新选择')
      if (!authenticated() || !next.organizationId) throw new Error('请先登录并选择有效公司')
      persist(next)
    },
    blockAuthorization() {
      companyVerified = false
      if (current.userId && current.organizationId) {
        const key = this.key('authorization-blocked'); blockedAuthorization.add(key)
        try { platform.setStorageSync(key, true); return true } catch (_) { return false }
      }
    },
    clearCompany() { return invalidate({ ...current, organizationId: '', company: null }) },
    // 保险公司人员标记：{insurer_id, name} 或 null，随会话一起存在本机；退出、重新登录时随会话清掉。
    // 只是界面分流用的标记，不改登录身份，所以不换代、不影响正在读取的请求。
    setInsurer(value) {
      const insurer = value && typeof value.insurer_id === 'string' && value.insurer_id ? { insurer_id: value.insurer_id, name: String(value.name || '') } : null
      const next = { ...current, insurer }
      try { platform.setStorageSync(sessionKey, next) } catch (_) { throw new Error('登录状态暂未保存在本机，请重试') }
      current = next; notify()
    },
    logout() { adminVerified = false; return invalidate(empty()) },
    key(name, scope = current) {
      if (!scope.userId || !scope.organizationId || !['WECHAT_BEARER', 'IAM_COOKIE'].includes(modeOf(scope))) throw new Error('请先选择公司')
      // 老记录没有mode时仍沿原微信命名空间；IAM永不读写原微信草稿。
      return `${prefix}:${modeOf(scope) === 'IAM_COOKIE' ? 'IAM_COOKIE:' : ''}${scope.userId}:${scope.organizationId}:${name}`
    },
    loadJoinDraft() {
      if (!authenticated() || modeOf(current) !== 'WECHAT_BEARER') throw new Error('请先使用微信登录')
      return platform.getStorageSync(`${prefix}:WECHAT_BEARER:${current.userId}:join-draft:v1`) || null
    },
    saveJoinDraft(value) {
      if (!authenticated() || modeOf(current) !== 'WECHAT_BEARER') throw new Error('请先使用微信登录')
      platform.setStorageSync(`${prefix}:WECHAT_BEARER:${current.userId}:join-draft:v1`, value)
    },
    nextSequence(name) { const key = this.key(name), value = platform.getStorageSync(key) || 0; if (!Number.isSafeInteger(value) || value < 0 || value === Number.MAX_SAFE_INTEGER) throw new Error('本机目录版本需要核对'); platform.setStorageSync(key, value + 1); return value + 1 },
    load(name, fallback, scope) { if (scope && name !== 'queue:v1') throw new Error('仅本机队列可保留原账号和原公司资料'); if (name !== 'queue:v1') { const key = this.key('authorization-blocked'); if (blockedAuthorization.has(key) || platform.getStorageSync(key) || modeOf(current) === 'IAM_COOKIE' && !adminVerified) return fallback } return platform.getStorageSync(this.key(name, scope)) || fallback },
    save(name, value, scope) {
      if (scope && name !== 'queue:v1') throw new Error('仅本机队列可保留原账号和原公司资料')
      const target = this.key(name, scope)
      if (name !== 'bootstrap') { platform.setStorageSync(target, value); return }
      const key = this.key('authorization-blocked'); blockedAuthorization.add(key)
      try { platform.setStorageSync(target, value); platform.setStorageSync(key, false) }
      catch (_) { throw new Error('权限资料暂未保存在本机，请重新读取') }
      companyVerified = true; blockedAuthorization.delete(key)
    }
  }
  return service
}
module.exports = { createSession }
