function createSession(platform, storageNamespace) {
  if (storageNamespace !== undefined && (typeof storageNamespace !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(storageNamespace))) throw new Error('本地存储隔离配置无效，已停止读取本机资料')
  const prefix = storageNamespace === undefined ? 'farm' : 'farm-local:' + storageNamespace
  const sessionKey = prefix + ':session:v1'
  let current = platform.getStorageSync(sessionKey) || { userId: '', organizationId: '', token: '', user: null }
  let generation = 0
  const listeners=new Set(), blockedAuthorization=new Set()
  function notify() { for(const listener of listeners){try{listener()}catch(_){}} }
  function persist(next) {
    try { platform.setStorageSync(sessionKey, next) } catch (_) { throw new Error('登录状态暂未保存在本机，请重试') }
    current = next; generation++; notify()
  }
  function invalidate(next) {
    current = next; generation++
    let saved = true
    try { platform.setStorageSync(sessionKey, next) } catch (_) { saved = false }
    notify(); return saved
  }
  return {
    subscribe(listener) { listeners.add(listener); return ()=>listeners.delete(listener) },
    snapshot: () => ({ ...current, generation }),
    login(result) {
      const user = result && result.user || {}
      const next = { userId: user.user_id, user, token: result && result.access_token, organizationId: '', company: null }
      if (!next.userId || !next.token) throw new Error('身份服务未返回有效用户和会话')
      persist(next)
    },
    select(result, company) {
      const next = { ...current, token: result && result.access_token || current.token, organizationId: company && company.organization_id, company }
      if (!next.userId || !next.token || !next.organizationId) throw new Error('请先登录并选择有效公司')
      persist(next)
    },
    blockAuthorization() {
      if (current.userId && current.organizationId) {
        const key = this.key('authorization-blocked'); blockedAuthorization.add(key)
        try { platform.setStorageSync(key, true); return true } catch (_) { return false }
      }
    },
    clearCompany() { return invalidate({ ...current, organizationId: '', company: null }) },
    logout() { return invalidate({ userId: '', organizationId: '', token: '', user: null }) },
    key(name, scope = current) { if (!scope.userId || !scope.organizationId) throw new Error('请先选择公司'); return `${prefix}:${scope.userId}:${scope.organizationId}:${name}` },
    nextSequence(name) { const key = this.key(name), value = platform.getStorageSync(key) || 0; if (!Number.isSafeInteger(value) || value < 0 || value === Number.MAX_SAFE_INTEGER) throw new Error('本机目录版本需要核对'); platform.setStorageSync(key, value + 1); return value + 1 },
    load(name, fallback, scope) { if (scope && name !== 'queue:v1') throw new Error('仅本机队列可保留原账号和原公司资料'); if (name !== 'queue:v1') { const key = this.key('authorization-blocked'); if (blockedAuthorization.has(key) || platform.getStorageSync(key)) return fallback } return platform.getStorageSync(this.key(name, scope)) || fallback },
    save(name, value, scope) {
      if (scope && name !== 'queue:v1') throw new Error('仅本机队列可保留原账号和原公司资料')
      const target = this.key(name, scope)
      if (name !== 'bootstrap') { platform.setStorageSync(target, value); return }
      const key = this.key('authorization-blocked'); blockedAuthorization.add(key)
      try { platform.setStorageSync(target, value); platform.setStorageSync(key, false) }
      catch (_) { throw new Error('权限资料暂未保存在本机，请重新读取') }
      blockedAuthorization.delete(key)
    }
  }
}
module.exports = { createSession }
