const {displayError}=require('../../services/labels')
const f = require('../../services/farm')
const { parseScanned } = require('../../services/qr-login')
const { platformUser } = require('../../services/admin-auth')
const alerts = require('../../services/alerts')
const oaBinding = require('../../services/oa-binding')
const P = require('../../services/people')
const roles = require('../../services/roles')
const { isScreenViewer, businessTypeOf } = require('../../services/permissions')
const link = require('../management-link')
const tokens = require('../../styles/tokens')
const quota = require('../../services/quota-bar')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
// 身份卡上显示的职责：公司超级管理员优先；认不出的职责代码不显示（不写“已登录”之类的空话）。
// 身份卡上的职责：锦鲤公司按“管理员”“员工”叫（与人员名单同一套叫法，见 services/people.js），水产公司照原名
const roleText = (bootstrap, owner) => {
  const koi = businessTypeOf(bootstrap) === 'KOI'
  if (owner) return koi ? P.roleName('COMPANY_ADMIN', true) : '公司超级管理员'
  const code = bootstrap && bootstrap.member && bootstrap.member.role_code
  return code && roles.fallback.some(r => r.code === code) ? (koi ? P.roleName(code, true) : roles.nameOf(code)) : ''
}
// 退出或登录失效后清掉上一位用户的资料，免得下一个人短暂看到。
const signedOut = () => ({ session: {}, me: {}, nickname: '', permissions: {}, pending: 0, profileReady: false, platformReady: false, loading: false, saving: false, phoneText: '', phoneState: '', loginAlertCount: 0, alertChannels: {}, oa: {}, oaBusy: false, people: { show: false, pending: 0 }, roleText: '', companyManage: false, isCompanyOwner: false, nameOpen: false, pcOpen: false, koiEntries: [], showBatchHistory: false, showReports: false, showMembership: false, quota: quota.cardView(null) })
// 锦鲤公司“鱼池”一组：鱼池管理要有现有的塘口档案查看或新增权限；设备与报修由设备页自己判断权限。
const koiEntries = permissions => [
  ...(permissions['structure.unit.read'] || permissions['structure.unit.create'] ? [{ name: '鱼池管理', url: '/pages/company/structure/index', icon: '/assets/ui/pond.png' }] : []),
  { name: '设备与报修', url: '/pages/devices/index', icon: '/assets/ui/sensor.png' }
]
// 按公司类型决定“我的”页显示哪些入口：锦鲤公司多“鱼池”一组、不显示批次历史和报告；水产公司照旧按权限。
// AI 会员：有公司的用户都显示（能不能办理由总览页按后台 can_manage 决定），平台管理员身份（IAM_COOKIE）、保险公司人员下不显示。
const entryView = (bootstrap, permissions, hasCompany, platformAdmin = false) => {
  const koi = hasCompany && businessTypeOf(bootstrap) === 'KOI'
  return { koiEntries: koi ? koiEntries(permissions) : [], showBatchHistory: !koi && !!permissions['production.read'], showReports: hasCompany && !koi && !!(permissions['reports.read'] || permissions['lab.read'] || permissions['lab.edit']), showMembership: hasCompany && !platformAdmin }
}
const expiredScope = (error, scope) => f.sessionExpired(error, scope) || error.status === 403 && error.reason_code === 'ADMIN_PLATFORM_REQUIRED' && f.sessionExpired({ status: 401 }, scope)
Page({
  data: { session: {}, me: {}, nickname: '', pending: 0, error: '', loading: false, saving: false, profileReady: false, permissions: {}, companyManage: false, isCompanyOwner: false, profileConflict:false, profileConflictReady:false, profileConflictReading:false, profileRemoteName:'', profileRemoteVersion:0, platformReady: false, logoutIncomplete: false, alertChannels: {}, oa: {}, oaBusy: false, people: { show: false, pending: 0 }, phoneText: '', phoneState: '', loginAlertCount: 0, roleText: '', nameOpen: false, pcOpen: false, koiEntries: [], showBatchHistory: false, showReports: false, showMembership: false, quota: quota.cardView(null) },
  onShow() { this.hidden = false; f.tab(this, 3); return this.reload() },
  onHide() { this.hidden = true; if(this.unsubscribeQueue){this.unsubscribeQueue();this.unsubscribeQueue=null} this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  clearEditor(){this.profileDirty=false;this.nicknameDraft=undefined;this.latestProfile=null;this.latestProfileScope=null;this.setData({profileConflict:false,profileConflictReady:false,profileConflictReading:false,profileRemoteName:'',profileRemoteVersion:0})},
  expired(error, scope, sequence) { if (this.hidden || sequence !== this.sequence || !expiredScope(error, scope)) return false; this.clearEditor(); this.sequence++; this.setData({ ...signedOut(), error: displayError(error) }); return true },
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
      catch (error) { if (this.expired(error, restoringScope, sequence)) return; if (!this.hidden && sequence === this.sequence && same(restoringScope)) this.setData({ session: f.session.publicSnapshot(), me: {}, nickname: '', permissions: {}, koiEntries: [], showBatchHistory: false, showReports: false, showMembership: false, pending: 0, profileReady: false, loading: false, saving: false, error: displayError(error) }); return }
    }
    const scope = f.session.snapshot(),owner=[scope.authMode,scope.userId].join(':')
    if(this.profileOwner!==owner){this.clearEditor();this.profileOwner=owner;this.setData({phoneText:'',phoneState:'',loginAlertCount:0,nameOpen:false,pcOpen:false})}
    if(this.latestProfileScope&&!same(this.latestProfileScope)){this.latestProfile=null;this.latestProfileScope=null;this.setData({profileConflictReady:false,profileRemoteName:'',profileRemoteVersion:0})}
    const bootstrap=scope.organizationId?f.session.load('bootstrap',{})||{}:{},owner_=!!(bootstrap.member&&bootstrap.member.is_company_permission_owner===true)
    const previous=this.data.session||{},pending=previous.userId===scope.userId&&previous.organizationId===scope.organizationId?this.data.pending:0,editing=this.profileDirty&&this.data.profileReady,permissions=scope.organizationId?f.permissions():{}
    this.setData({ session: f.session.publicSnapshot(), error: '', ...(editing?{}:{me:{},nickname:''}), pending, loading: !!scope.userId&&!editing, profileReady: !!editing, saving: false, profileConflictReading:false, permissions, ...entryView(bootstrap, permissions, !!scope.organizationId, scope.authMode === 'IAM_COOKIE' || !!scope.insurer), isCompanyOwner:owner_, roleText: roleText(bootstrap, owner_), ...(isScreenViewer(bootstrap)?{pcOpen:true}:{}), companyManage: !!(permissions['members.read']||permissions['company.directory.read']) })
    if(scope.organizationId&&permissions['iot.alerts.read'])this.loadAlertChannels(scope);else this.setData({alertChannels:{},oa:{}})
    if(scope.userId&&scope.organizationId)this.loadPeople(scope);else this.setData({people:{show:false,pending:0}})
    if(this.data.showMembership)this.loadQuota(scope);else this.setData({quota:quota.cardView(null)})
    if(!this.hidden&&scope.userId&&scope.organizationId)this.unsubscribeQueue=f.queue.subscribe(()=>this.refreshPending(scope))
    this.refreshPending(scope)
    if (!scope.userId) return
    const active = () => !this.hidden && sequence === this.sequence && same(scope)
    try {
      const [me, admin] = await Promise.all([f.api.get('/me', { company: false }), scope.authMode === 'IAM_COOKIE' ? f.refreshPlatform() : null])
      if (!active()) return
      this.setLoginAlert(me.login_alert_count)
      const phoneText=P.phoneText(me)
      this.setData({ phoneText, phoneState: phoneText ? 'VERIFIED' : 'NONE', ...(this.profileDirty?{}:{me,nickname:me.display_name||''}), profileReady: this.profileDirty?this.data.profileReady:Number.isInteger(me.version)&&me.version>=1, platformReady: scope.authMode === 'IAM_COOKIE' && platformUser(admin) && admin.user_id === scope.adminUserId })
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
    let conflict = false
    try {
      await f.api.patch('/me', { client_command_id: f.uuid(), expected_version: this.data.me.version, display_name: name }, { company: false })
      if (!same(scope) || this.hidden) return
      this.clearEditor();this.setData({ nameOpen: false });await this.reload(); if (same(scope) && !this.hidden) wx.showToast({ title: '资料已保存', icon: 'none' })
    } catch (error) { if (this.expired(error, scope, sequence)) return; if (same(scope) && !this.hidden) { if(error.status===409){conflict=true;this.latestProfile=null;this.setData({profileConflict:true,profileConflictReady:false,profileRemoteName:'',profileRemoteVersion:0})}else f.error(this, error) } }
    finally { if (same(scope) && !this.hidden) this.setData({ saving: false }) }
    // 姓名被别人先改了：自动读最新姓名给他看，不让旧输入直接盖过去。
    if (conflict && same(scope) && !this.hidden) await this.readProfileConflict()
  },
  async readProfileConflict(){
    if(!this.data.profileConflict||this.data.saving||this.data.profileConflictReading)return
    const scope=f.session.snapshot(),sequence=this.sequence,active=()=>!this.hidden&&sequence===this.sequence&&same(scope)
    this.latestProfile=null;this.setData({profileConflictReading:true,profileConflictReady:false,error:''})
    try{const me=await f.api.get('/me',{company:false});if(!active())return;if(!Number.isInteger(me.version)||me.version<1||typeof me.display_name!=='string'||me.user_id&&me.user_id!==scope.userId)throw new Error('资料版本未完整读取，请重试');this.latestProfile=me;this.latestProfileScope=scope;this.profileDirty=false;this.nicknameDraft=undefined;this.setData({profileConflictReady:true,profileRemoteName:me.display_name,profileRemoteVersion:me.version,me,nickname:me.display_name})}
    catch(error){if(this.expired(error,scope,sequence))return;if(active())f.error(this,error)}
    finally{if(active())this.setData({profileConflictReading:false})}
  },
  confirmProfileConflict(){if(this.hidden||!this.data.profileConflictReady||!this.latestProfile||!same(this.latestProfileScope))return;const shown=this.data.me||{},me=Number.isInteger(shown.version)&&shown.version>=this.latestProfile.version?shown:this.latestProfile;this.setData({me,profileConflict:false,profileConflictReady:false,profileRemoteName:'',profileRemoteVersion:0,error:''});this.latestProfile=null;this.latestProfileScope=null},
  // 姓名一行：点一下展开修改，再点或点“取消”收起，未保存的输入不留。
  toggleName(){if(this.data.nameOpen)return this.closeName();this.setData({nameOpen:true,error:''})},
  closeName(){if(this.data.saving||this.data.profileConflictReading)return;this.clearEditor();this.setData({nameOpen:false,nickname:(this.data.me&&this.data.me.display_name)||''})},
  // 电脑后台登录：扫码、登录密码、登录记录收在一起，不用电脑的人只看到一行。
  togglePc(){this.setData({pcOpen:!this.data.pcOpen})},
  copyBackend(){if(this.data.companyManage)return link.copyBackend(wx)},
  discardProfileDraft(){if(this.data.saving||this.data.profileConflictReading)return;this.clearEditor();return this.reload()},
  // 人员管理入口：公司超级管理员和场长才有；角标显示他能处理的待批准数。读取失败就不显示入口，不影响本页。
  async loadPeople(scope = f.session.snapshot()) {
    let people = { show: false, pending: 0 }
    try { const authority = await P.api.authority(f); people = { show: authority.kind !== 'NONE', pending: authority.pendingCount } } catch (_) { /* 没有入口即可 */ }
    if (!this.hidden && same(scope)) this.setData({ people })
  },
  // AI 额度卡片：和页面顶上的细线共用 60 秒缓存；读不到就保持原来的说明文字，不报错。
  async loadQuota(scope = f.session.snapshot()) {
    // 换了账号或公司：先清掉上一家的用量，免得短暂看到
    const key = [scope.authMode, scope.userId, scope.organizationId].join(':')
    if (this.quotaKey !== key) { this.quotaKey = key; this.setData({ quota: quota.cardView(null) }) }
    // 有缓存（过期的也算）先显示，读回来再按当前公司更新
    const store = quota.store(f), cached = store.peek()
    if (cached) this.setData({ quota: quota.cardView(cached) })
    try { await store.load() } catch (_) { /* 读不到就不显示用量 */ }
    if (!this.hidden && same(scope) && this.data.showMembership) this.setData({ quota: quota.cardView(store.peek() || null) })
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
  // 用户主动点“增加提醒次数”：弹一次微信授权，登记后刷新还能收几条。
  moreGrants() { const scope = f.session.snapshot(); alerts.collectGrant(f, { force: true }).then(result => { if (result && !this.hidden && same(scope)) this.loadAlertChannels(scope) }) },
  // 我的账号→更换手机号：只填新手机号和验证码（页面里不涉及姓名）。
  changePhone() { if (this.data.session.userId) wx.navigateTo({ url: '/pages/bindPhone/index?mode=change' }) },
  // 还没验证手机号：去验证（绑定模式）。
  verifyPhone() { if (this.data.session.userId) wx.navigateTo({ url: '/pages/bindPhone/index' }) },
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
    }, fail: err => {
      // 自己取消不提示；没给相机权限时告诉他去哪里打开。
      const msg = String(err && err.errMsg || '')
      if (/cancel/i.test(msg)) return
      if (/auth|deny|denied|permission|authorize/i.test(msg)) { wx.showModal({ title: '打不开相机', content: '请在微信设置里允许使用相机，再回来扫码。', showCancel: false, confirmText: '知道了' }); return }
      wx.showToast({ title: '没能打开扫码，请再试一次', icon: 'none' })
    } })
  },
  go(e) { const url=e.currentTarget.dataset.url;if(url==='/pages/company/index'&&!this.data.companyManage){wx.showToast({title:'当前账号没有公司管理权限',icon:'none'});return}f.route(url) },
  openPlatform() { const scope = f.session.snapshot(); if (this.data.platformReady && scope.authMode === 'IAM_COOKIE' && scope.authVerified && platformUser(scope.adminUser)) f.route('/platform/home/index') },
  // 退出前先确认；本机还有没上传的记录时说清楚：记录按账号和公司留在这部手机上，下次同一账号进同一公司再上传。
  confirmLogout() {
    if (this.loggingOut) return
    let pending = this.data.pending || 0
    try { const s = f.session.snapshot(); if (s.userId && s.organizationId) pending = f.queue.list().filter(item => item.state !== 'SYNCED').length } catch (_) { /* 读不到就用页面上的数 */ }
    wx.showModal({
      title: '退出登录',
      content: pending > 0 ? '还有 ' + pending + ' 条记录没上传，退出后会保留在本机，下次用这个账号登录、进入同一家公司后再上传。确定退出吗？' : '确定要退出登录吗？',
      confirmText: '退出', confirmColor: tokens.crit,
      success: res => { if (res && res.confirm) this.logout() },
    })
  },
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
      this.localLogoutNotice = outcome && outcome.reason_code === 'CONTEXT_CHANGED' ? '账号刚刚换过，没有退出现在的账号，请看清后再试。' : '退出没有成功，请再试一次。退出完成前先别关掉小程序。'
      this.setData({ ...signedOut(), session: f.session.publicSnapshot(), logoutIncomplete: true, error: this.localLogoutNotice })
      return
    }
    this.setData({ ...signedOut(), logoutIncomplete: false })
    try { const bar = this.getTabBar && this.getTabBar(); if (bar && bar.setAlert) bar.setAlert(0); if (bar && bar.setApprovals) bar.setApprovals(0) } catch (_) { /* 底栏红点清不掉不影响退出 */ }
    f.loginRoot(this, outcome.serverExitSucceeded === true ? undefined : new Error('已经退出了，但当时网络不好，没确认成功。联网后重新登录就行。'))
  }
})
