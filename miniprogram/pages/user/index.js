const {displayError}=require('../../services/labels')
const f = require('../../services/farm')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
Page({
  data: { session: {}, me: {}, nickname: '', pending: 0, error: '', loading: false, saving: false, profileReady: false, permissions: {} },
  onShow() { this.hidden = false; f.tab(this, 3); return this.reload() },
  onHide() { this.hidden = true; if(this.unsubscribeQueue){this.unsubscribeQueue();this.unsubscribeQueue=null} this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  expired(error, scope, sequence) { if (this.hidden || sequence !== this.sequence || error.status !== 401 || !f.sessionExpired(error, scope)) return false; this.sequence++; this.setData({ session: {}, me: {}, permissions: {}, pending: 0, profileReady: false, loading: false, saving: false, error: displayError(error) }); return true },
  refreshPending(scope) {
    if(this.hidden || !same(scope))return
    try { const pending=scope.userId&&scope.organizationId?f.queue.list().filter(item=>item.state!=='SYNCED').length:0; if(!this.hidden&&same(scope))this.setData({pending}) } catch(_) { /* 只读计数失败时保留原数，不影响队列或原页面提示。 */ }
  },
  async reload() {
    if(this.unsubscribeQueue){this.unsubscribeQueue();this.unsubscribeQueue=null}
    const sequence = this.sequence = (this.sequence || 0) + 1, scope = f.session.snapshot()
    const previous=this.data.session||{},pending=previous.userId===scope.userId&&previous.organizationId===scope.organizationId?this.data.pending:0
    this.setData({ session: scope, error: '', me: {}, nickname: '', pending, loading: !!scope.userId, profileReady: false, saving: false, permissions: scope.organizationId ? f.permissions() : {} })
    if(!this.hidden&&scope.userId&&scope.organizationId)this.unsubscribeQueue=f.queue.subscribe(()=>this.refreshPending(scope))
    this.refreshPending(scope)
    if (!scope.userId) return
    const active = () => !this.hidden && sequence === this.sequence && same(scope)
    try {
      const me = await f.api.get('/me', { company: false })
      if (!active()) return
      this.setData({ me, nickname: me.display_name || '', profileReady: Number.isInteger(me.version) && me.version >= 1 })
    } catch (error) { if (this.expired(error, scope, sequence)) return; if (active()) f.error(this, error) }
    finally { if (active()) this.setData({ loading: false }) }
  },
  input(e) { this.setData({ nickname: e.detail.value }) },
  async save() {
    if (this.data.saving || !this.data.profileReady) return
    const name = this.data.nickname.trim()
    if (!name) { this.setData({ error: '请先填写姓名或昵称。' }); return }
    const scope = f.session.snapshot(), sequence = this.sequence; this.setData({ saving: true, error: '' })
    try {
      await f.api.patch('/me', { client_command_id: f.uuid(), expected_version: this.data.me.version, display_name: name }, { company: false })
      if (!same(scope) || this.hidden) return
      await this.reload(); if (same(scope) && !this.hidden) wx.showToast({ title: '资料已保存', icon: 'none' })
    } catch (error) { if (this.expired(error, scope, sequence)) return; if (same(scope) && !this.hidden) f.error(this, error) }
    finally { if (same(scope) && !this.hidden) this.setData({ saving: false }) }
  },
  copy() { if (this.data.session.userId) wx.setClipboardData({ data: this.data.session.userId }) },
  go(e) { f.route(e.currentTarget.dataset.url) },
  async logout() {
    if (this.loggingOut) return
    this.loggingOut = true; const scope = f.session.snapshot(), sequence = this.sequence
    try { await f.api.post('/auth/logout', {}, { company: false }) }
    catch (error) { if (this.expired(error, scope, sequence)) return; if (same(scope) && !this.hidden) this.setData({ error: '服务端退出尚未确认；本机资料已锁定，请联网后重新登录。' }) }
    finally { if (same(scope)) { f.session.logout(); this.setData({ session: {}, me: {}, nickname: '', pending: 0, profileReady: false, permissions: {} }); wx.reLaunch({ url: '/pages/login/index' }) } this.loggingOut = false }
  }
})
