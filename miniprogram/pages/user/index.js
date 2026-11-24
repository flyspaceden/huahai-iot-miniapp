const {displayError}=require('../../services/labels')
const f = require('../../services/farm')
const { parseScanned } = require('../../services/qr-login')
const { platformUser } = require('../../services/admin-auth')
const alerts = require('../../services/alerts')
const oaBinding = require('../../services/oa-binding')
const P = require('../../services/people')
const tokens = require('../../styles/tokens')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const expiredScope = (error, scope) => f.sessionExpired(error, scope) || error.status === 403 && error.reason_code === 'ADMIN_PLATFORM_REQUIRED' && f.sessionExpired({ status: 401 }, scope)
Page({
  data: { session: {}, me: {}, nickname: '', pending: 0, error: '', loading: false, saving: false, profileReady: false, permissions: {}, companyManage: false, isCompanyOwner: false, profileConflict:false, profileConflictReady:false, profileConflictReading:false, profileRemoteName:'', profileRemoteVersion:0, platformReady: false, logoutIncomplete: false, alertChannels: {}, oa: {}, oaBusy: false, people: { show: false, pending: 0 }, phoneText: '', loginAlertCount: 0 },
  onShow() { this.hidden = false; f.tab(this, 3); return this.reload() },
  onHide() { this.hidden = true; if(this.unsubscribeQueue){this.unsubscribeQueue();this.unsubscribeQueue=null} this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  clearEditor(){this.profileDirty=false;this.nicknameDraft=undefined;this.latestProfile=null;this.latestProfileScope=null;this.setData({profileConflict:false,profileConflictReady:false,profileConflictReading:false,profileRemoteName:'',profileRemoteVersion:0})},
  expired(error, scope, sequence) { if (this.hidden || sequence !== this.sequence || !expiredScope(error, scope)) return false; this.clearEditor(); this.sequence++; this.setData({ session: {}, me: {}, nickname: '', permissions: {}, pending: 0, profileReady: false, platformReady: false, loading: false, saving: false, error: displayError(error) }); return true },
  refreshPending(scope) {
    if(this.hidden || !same(scope))return
    try { const pending=scope.userId&&scope.organizationId?f.queue.list().filter(item=>item.state!=='SYNCED').length:0; if(!this.hidden&&same(scope))this.setData({pending}) } catch(_) { /* 只读计数失败时保留原数，不影响队列或原页面提示。 */ }
  },
  async reload() {
    if(this.unsubscribeQueue){this.unsubscribeQueue();this.unsubscribeQueue=null}
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (this.data.logoutIncomplete) { this.setData({ session: f.session.publicSnapshot(), error: this.localLogoutNotice, platformReady: false }); return }
    this.setData({ platformReady: false })
    const restoringScope = f.session.snapshot()
    if (restoringScope.authMode === 'IAM_COOKIE') {
      try { const restored = await f.ensureAdminSession(); if (this.hidden || sequence !== this.sequence || !f.session.matches(restored)) return }
      catch (error) { if (this.expired(error, restoringScope, sequence)) return; if (!this.hidden && sequence === this.sequence && same(restoringScope)) this.setData({ session: f.session.publicSnapshot(), me: {}, nickname: '', permissions: {}, pending: 0, profileReady: false, loading: false, saving: false, error: displayError(error) }); return }
    }
    const scope = f.session.snapshot(),owner=[scope.authMode,scope.userId].join(':')
    if(this.profileOwner!==owner){this.clearEditor();this.profileOwner=owner}
    if(this.latestProfileScope&&!same(this.latestProfileScope)){this.latestProfile=null;this.latestProfileScope=null;this.setData({profileConflictReady:false,profileRemoteName:'',profileRemoteVersion:0})}
    const previous=this.data.session||{},pending=previous.userId===scope.userId&&previous.organizationId===scope.organizationId?this.data.pending:0,editing=this.profileDirty&&this.data.profileReady,permissions=scope.organizationId?f.permissions():{}
    this.setData({ session: f.session.publicSnapshot(), error: '', ...(editing?{}:{me:{},nickname:''}), pending, loading: !!scope.userId&&!editing, profileReady: !!editing, saving: false, profileConflictReading:false, permissions, isCompanyOwner:!!(scope.organizationId&&f.session.load('bootstrap',{}).member&&f.session.load('bootstrap',{}).member.is_company_permission_owner===true), companyManage: !!(permissions['members.read']||permissions['company.directory.read']) })
    if(scope.organizationId&&permissions['iot.alerts.read'])this.loadAlertChannels(scope);else this.setData({alertChannels:{},oa:{}})
    if(scope.userId&&scope.organizationId)this.loadPeople(scope);else this.setData({people:{show:false,pending:0}})
    if(!this.hidden&&scope.userId&&scope.organizationId)this.unsubscribeQueue=f.queue.subscribe(()=>this.refreshPending(scope))
    this.refreshPending(scope)
    if (!scope.userId) return
    const active = () => !this.hidden && sequence === this.sequence && same(scope)
    try {
      const [me, admin] = await Promise.all([f.api.get('/me', { company: false }), scope.authMode === 'IAM_COOKIE' ? f.refreshPlatform() : null])
      if (!active()) return
      this.setLoginAlert(me.login_alert_count)
      this.setData({ phoneText: P.phoneText(me), ...(this.profileDirty?{}:{me,nickname:me.display_name||''}), profileReady: this.profileDirty?this.data.profileReady:Number.isInteger(me.version)&&me.version>=1, platformReady: scope.authMode === 'IAM_COOKIE' && platformUser(admin) && admin.user_id === scope.adminUserId })
    } catch (error) {
      if (this.expired(error, scope, sequence)) return
      if (active()) f.error(this, error)
    }
    finally { if (active()) this.setData({ loading: false }) }
  },
  // 中文组合输入只留草稿，提交表单时读取最终值，避免原生输入框被逐字回填。
  input(e) { this.nicknameDraft=e.detail.value;this.profileDirty=true },
  async save(event) {
    if (this.data.saving || !this.data.profileReady || this.data.profileConflict) return
    const values=event&&event.detail&&event.detail.value
    const name = String(values&&typeof values.nickname==='string'?values.nickname:this.profileDirty?this.nicknameDraft:this.data.nickname).trim()
    if (!name) { this.setData({ error: '请先填写姓名或昵称。' }); return }
    const scope = f.session.snapshot(), sequence = this.sequence; this.setData({ saving: true, error: '' })
    try {
      await f.api.patch('/me', { client_command_id: f.uuid(), expected_version: this.data.me.version, display_name: name }, { company: false })
      if (!same(scope) || this.hidden) return
      this.clearEditor();await this.reload(); if (same(scope) && !this.hidden) wx.showToast({ title: '资料已保存', icon: 'none' })
    } catch (error) { if (this.expired(error, scope, sequence)) return; if (same(scope) && !this.hidden) { if(error.status===409){this.latestProfile=null;this.setData({profileConflict:true,profileConflictReady:false,profileRemoteName:'',profileRemoteVersion:0})}f.error(this, error) } }
    finally { if (same(scope) && !this.hidden) this.setData({ saving: false }) }
  },
  async readProfileConflict(){
    if(!this.data.profileConflict||this.data.saving||this.data.profileConflictReading)return
    const scope=f.session.snapshot(),sequence=this.sequence,active=()=>!this.hidden&&sequence===this.sequence&&same(scope)
    this.latestProfile=null;this.setData({profileConflictReading:true,profileConflictReady:false,error:''})
    try{const me=await f.api.get('/me',{company:false});if(!active())return;if(!Number.isInteger(me.version)||me.version<1||typeof me.display_name!=='string'||me.user_id&&me.user_id!==scope.userId)throw new Error('资料版本未完整读取，请重试');this.latestProfile=me;this.latestProfileScope=scope;this.setData({profileConflictReady:true,profileRemoteName:me.display_name,profileRemoteVersion:me.version})}
    catch(error){if(this.expired(error,scope,sequence))return;if(active())f.error(this,error)}
    finally{if(active())this.setData({profileConflictReading:false})}
  },
  confirmProfileConflict(){if(this.hidden||!this.data.profileConflictReady||!this.latestProfile||!same(this.latestProfileScope))return;this.setData({me:this.latestProfile,profileConflict:false,profileConflictReady:false,profileRemoteName:'',profileRemoteVersion:0,error:''});this.latestProfile=null;this.latestProfileScope=null},
  discardProfileDraft(){if(this.data.saving||this.data.profileConflictReading)return;this.clearEditor();return this.reload()},
  // 人员管理入口：公司超级管理员和场长才有；角标显示他能处理的待批准数。读取失败就不显示入口，不影响本页。
  async loadPeople(scope = f.session.snapshot()) {
    let people = { show: false, pending: 0 }
    try { const authority = await P.api.authority(f); people = { show: authority.kind !== 'NONE', pending: authority.pendingCount } } catch (_) { /* 没有入口即可 */ }
    if (!this.hidden && same(scope)) this.setData({ people })
  },
  // “我的”页显示还能收几条微信提醒；点一下顺带攒一次（微信授权弹窗），登记后刷新次数。
  async loadAlertChannels(scope = f.session.snapshot()) {
    const value = await alerts.refreshChannels(f)
    if (!this.hidden && same(scope)) this.setData({ alertChannels: value ? alerts.channelsView(value) : { remainingText: '提醒次数暂时读不到' }, oa: oaBinding.oaView(value) })
  },
  // 绑定服务号：向后端要一次性绑定地址，在 web-view 里完成微信网页授权；回到本页时 onShow 重新读取绑定状态。
  async bindOa() {
    if (this.data.oaBusy || this.data.oa.state !== 'UNBOUND') return
    const scope = f.session.snapshot()
    this.setData({ oaBusy: true })
    try {
      const result = await oaBinding.api.bindToken(f)
      if (this.hidden || !same(scope)) return
      const url = oaBinding.safeUrl(result && result.url, f.config && f.config.apiBaseUrl)
      if (!url) throw new Error('绑定地址无效，请稍后重试')
      wx.navigateTo({ url: '/pages/webview/index?url=' + encodeURIComponent(url) })
    } catch (error) {
      if (this.hidden || !same(scope)) return
      if (error && error.reason_code === 'OA_DISABLED') this.setData({ oa: oaBinding.oaView({ wechat_oa: { enabled: false } }) })
      wx.showToast({ title: oaBinding.errorText(f, error), icon: 'none' })
    } finally {
      if (same(scope)) this.setData({ oaBusy: false })
    }
  },
  unbindOa() {
    if (this.data.oaBusy || this.data.oa.state !== 'BOUND') return
    const scope = f.session.snapshot()
    wx.showModal({
      title: '解绑服务号', content: '解绑后，预警不再发到服务号（小程序提醒和短信不受影响）。确定解绑吗？', confirmText: '解绑', confirmColor: tokens.crit,
      success: async res => {
        if (!res || !res.confirm || this.hidden || !same(scope) || this.data.oaBusy) return
        this.setData({ oaBusy: true })
        try {
          await oaBinding.api.unbind(f)
          if (this.hidden || !same(scope)) return
          wx.showToast({ title: '已解绑', icon: 'success' })
          await this.loadAlertChannels(scope)
        } catch (error) {
          if (!this.hidden && same(scope)) wx.showToast({ title: oaBinding.errorText(f, error), icon: 'none' })
        } finally {
          if (same(scope)) this.setData({ oaBusy: false })
        }
      },
    })
  },
  moreGrants() { const scope = f.session.snapshot(); alerts.collectGrant(f, { force: true }).then(result => { if (result && !this.hidden && same(scope)) this.loadAlertChannels(scope) }) },
  // 我的账号→更换手机号：只填新手机号和验证码（页面里不涉及姓名）。
  changePhone() { if (this.data.session.userId) wx.navigateTo({ url: '/pages/bindPhone/index?mode=change' }) },
  setLoginAlert(count) {
    const n = Number(count) || 0
    this.setData({ loginAlertCount: n })
    try { const bar = this.getTabBar && this.getTabBar(); if (bar && bar.setAlert) bar.setAlert(n) } catch (_) { /* 底栏红点同步失败不影响本页 */ }
  },
  scanLogin() {
    wx.scanCode({ scanType: ['qrCode', 'wxCode'], success: res => {
      const code = parseScanned(res)
      if (!code) { wx.showToast({ title: '这不是电脑后台登录二维码', icon: 'none' }); return }
      wx.navigateTo({ url: '/pages/qrLogin/index' + f.query({ code }) })
    } })
  },
  go(e) { const url=e.currentTarget.dataset.url;if(url==='/pages/company/index'&&!this.data.companyManage){wx.showToast({title:'当前账号没有公司管理权限',icon:'none'});return}f.route(url) },
  openPlatform() { const scope = f.session.snapshot(); if (this.data.platformReady && scope.authMode === 'IAM_COOKIE' && scope.authVerified && platformUser(scope.adminUser)) f.route('/platform/home/index') },
  async logout() {
    if (this.loggingOut) return
    this.clearEditor();this.loggingOut = true; this.sequence = (this.sequence || 0) + 1
    let outcome
    try { outcome = await f.logout() }
    catch (error) { outcome = error }
    finally {
      if(this.unsubscribeQueue){this.unsubscribeQueue();this.unsubscribeQueue=null}
      this.loggingOut = false
    }
    if (!outcome || outcome.localExitSucceeded !== true) {
      this.localLogoutNotice = outcome && outcome.reason_code === 'CONTEXT_CHANGED' ? f.displayError(outcome) : '本机资料锁定失败：本机退出未完成，暂勿关闭；请恢复本机存储后重试。'
      this.setData({ session: f.session.publicSnapshot(), me: {}, nickname: '', pending: 0, profileReady: false, permissions: {}, platformReady: false, loading: false, saving: false, logoutIncomplete: true, error: this.localLogoutNotice })
      return
    }
    this.setData({ session: {}, me: {}, nickname: '', pending: 0, profileReady: false, permissions: {}, platformReady: false, loading: false, saving: false, logoutIncomplete: false })
    f.loginRoot(this, outcome.serverExitSucceeded === true ? undefined : new Error('服务端退出尚未确认；本机登录已清除，请联网后重新登录。'))
  }
})
