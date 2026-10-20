function createSession(platform, storageNamespace) {
  if (storageNamespace !== undefined && (typeof storageNamespace !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(storageNamespace))) throw new Error('本地存储隔离配置无效，已停止读取本机资料')
  const prefix = storageNamespace === undefined ? 'farm' : 'farm-local:' + storageNamespace
  const sessionKey = prefix + ':session:v1'
  let current = platform.getStorageSync(sessionKey) || { userId: '', organizationId: '', token: '', user: null }
  let generation = 0
  const listeners=new Set()
  function persist() { platform.setStorageSync(sessionKey, current); generation++; for(const listener of listeners){try{listener()}catch(_){}} }
  return {
    subscribe(listener) { listeners.add(listener); return ()=>listeners.delete(listener) },
    snapshot: () => ({ ...current, generation }),
    login(result) {
      const user = result.user || {}
      current = { userId: user.user_id, user, token: result.access_token, organizationId: '', company: null }
      if (!current.userId || !current.token) throw new Error('身份服务未返回有效用户和会话')
      persist()
    },
    select(result, company) {
      current = { ...current, token: result.access_token || current.token, organizationId: company.organization_id, company }
      persist()
    },
    blockAuthorization() { if (current.userId && current.organizationId) platform.setStorageSync(this.key('authorization-blocked'), true) },
    clearCompany() { current = { ...current, organizationId: '', company: null }; persist() },
    logout() { current = { userId: '', organizationId: '', token: '', user: null }; persist() },
    key(name) { if (!current.userId || !current.organizationId) throw new Error('请先选择公司'); return `${prefix}:${current.userId}:${current.organizationId}:${name}` },
    nextSequence(name) { const key = this.key(name), value = platform.getStorageSync(key) || 0; if (!Number.isSafeInteger(value) || value < 0 || value === Number.MAX_SAFE_INTEGER) throw new Error('本机目录版本需要核对'); platform.setStorageSync(key, value + 1); return value + 1 },
    load(name, fallback) { if (name !== 'queue:v1' && platform.getStorageSync(this.key('authorization-blocked'))) return fallback; return platform.getStorageSync(this.key(name)) || fallback },
    save(name, value) { if (name === 'bootstrap') platform.setStorageSync(this.key('authorization-blocked'), false); platform.setStorageSync(this.key(name), value) }
  }
}
module.exports = { createSession }
