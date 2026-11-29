// 保险公司人员“我的”：姓名、所属保险公司、身份，预警提醒设置，扫码登录保险大屏，退出登录。
const s = require('../shared')
const tokens = require('../../styles/tokens')
const { parseScanned } = require('../../services/qr-login')
const { safeUrl } = require('../../services/oa-binding')
const { channelsView, templateIds } = require('./view')
// 改开关用 PATCH、解绑用 DELETE：shared.js 的 api 只有 get、post，这里照它补 /insurer 前缀和 {company:false}。
const write = {
  patch: (path, data) => s.f.api.patch('/insurer' + path, data, { company: false }),
  remove: path => s.f.api.request('/insurer' + path, { method: 'DELETE', company: false }),
}
const SUB_RESULTS = ['accept', 'reject', 'ban', 'filter']
const toast = title => wx.showToast({ title, icon: 'none' })
const errorText = error => s.f.displayError ? s.f.displayError(error) : '没有成功，请再试一次'
const base = s.define({ name: '', insurerName: '', notice: '', logoutError: '', channelsLoading: false, channelsError: '', channelsReady: false, view: channelsView(null), pushBusy: false, oaBusy: false, subBusy: false, switchColor: tokens.accent }, async function (ctx) {
  const [me] = await Promise.all([ctx.api.get('/me'), this.loadChannels(ctx)])
  const local = ctx.f.session.snapshot().insurer || {}
  ctx.set({ name: me && me.display_name || '', insurerName: me && me.insurer && me.insurer.name || local.name || '' })
})
Page({
  ...base,
  onShow() {
    if (typeof wx.hideHomeButton === 'function') { try { wx.hideHomeButton() } catch (_) {} }
    return base.onShow.call(this)
  },
  // 预警提醒一块单独读：读不到只在这一块显示“重试”，不影响上面的姓名和下面的扫码、退出。
  async loadChannels(ctx = this.ctx) {
    if (!ctx) return
    ctx.set({ channelsLoading: true, channelsError: '' })
    try { this.applyChannels(ctx, await ctx.api.get('/me/alert-channels')) }
    catch (error) { ctx.set({ channelsError: errorText(error) }) }
    finally { ctx.set({ channelsLoading: false }) }
  },
  retryChannels() { if (!this.data.channelsLoading) return this.loadChannels() },
  applyChannels(ctx, raw) {
    if (!ctx.active()) return
    this.templateIds = templateIds(raw)
    ctx.set({ view: channelsView(raw), channelsReady: true })
  },
  // 接收预警提醒的开关：先拨过去，保存失败就弹回原样并提示。
  async togglePush(e) {
    const ctx = this.ctx, before = this.data.view.pushOn, on = !!(e && e.detail && e.detail.value)
    // 开关在界面上已经拨过去了：数据先跟过去再改回来，界面才会弹回。
    if (!ctx || this.pushBusy) { this.setData({ 'view.pushOn': on }); this.setData({ 'view.pushOn': before }); return }
    this.pushBusy = true
    this.setData({ 'view.pushOn': on, pushBusy: true })
    try { this.applyChannels(ctx, await write.patch('/me', { alert_push: on })) }
    catch (error) {
      this.setData({ 'view.pushOn': before })
      if (!this.hidden) toast(on ? '没能打开提醒，请再试一次' : '没能关掉提醒，请再试一次')
    } finally { this.pushBusy = false; this.setData({ pushBusy: false }) }
  },
  // 去绑定服务号：取一次性绑定地址，只在 web-view 里打开同域名的；回到本页时 onShow 会重新读绑定状态。
  async bindOa() {
    const ctx = this.ctx
    if (!ctx || this.oaBusy || this.data.view.oa.action !== 'bind') return
    this.oaBusy = true; this.setData({ oaBusy: true })
    try {
      const result = await ctx.api.post('/me/alert-channels/wechat-oa/bind-token', {})
      if (!ctx.active()) return
      const url = safeUrl(result && result.url, s.f.config && s.f.config.apiBaseUrl)
      if (!url) { toast('绑定地址无效，请稍后重试'); return }
      wx.navigateTo({ url: '/pages/webview/index?url=' + encodeURIComponent(url) })
    } catch (error) {
      if (!ctx.active()) return
      if (error && error.reason_code === 'OA_UNAVAILABLE') { ctx.set({ 'view.oa': channelsView(null).oa }); toast('服务号暂未开通'); return }
      toast(errorText(error))
    } finally { this.oaBusy = false; this.setData({ oaBusy: false }) }
  },
  // 解除服务号绑定：先确认。
  unbindOa() {
    const ctx = this.ctx
    if (!ctx || this.oaBusy || this.data.view.oa.action !== 'unbind') return
    wx.showModal({
      title: '解除绑定', content: '解除后，预警不再发到微信服务号。确定解除吗？', confirmText: '解除', confirmColor: tokens.crit,
      success: async res => {
        if (!res || !res.confirm || !ctx.active() || this.oaBusy) return
        this.oaBusy = true; this.setData({ oaBusy: true })
        try { this.applyChannels(ctx, await write.remove('/me/alert-channels/wechat-oa')) }
        catch (error) { if (ctx.active()) toast(errorText(error)) }
        finally { this.oaBusy = false; this.setData({ oaBusy: false }) }
      },
    })
  },
  // 增加小程序提醒次数：点按钮时直接调起微信订阅授权（微信要求在点击里同步调用），结果报给后端。
  // 授权完成时页面已经离开（ctx.active() 为假）也照样报，免得用户允许了的次数丢掉；只是不再更新界面、不弹提示。
  addReminders() {
    const ctx = this.ctx, ids = this.templateIds || []
    if (!ctx || this.subBusy || !this.data.view.miniapp.show || !ids.length) return
    if (typeof wx.requestSubscribeMessage !== 'function') { toast('当前微信版本不支持，请升级微信'); return }
    this.subBusy = true; this.setData({ subBusy: true })
    const done = () => { this.subBusy = false; this.setData({ subBusy: false }) }
    return new Promise(resolve => {
      const finish = () => { done(); resolve() }
      try {
        wx.requestSubscribeMessage({
          tmplIds: ids,
          success: async res => {
            try {
              const template_results = {}
              for (const id of ids) if (SUB_RESULTS.includes(res && res[id])) template_results[id] = res[id]
              if (!Object.keys(template_results).length) return
              this.applyChannels(ctx, await ctx.api.post('/me/alert-subscriptions', { client_command_id: s.f.uuid(), template_results }))
              if (ctx.active() && !Object.values(template_results).includes('accept')) toast('没有允许提醒，次数没有增加')
            } catch (error) { if (ctx.active()) toast(errorText(error)) }
            finally { finish() }
          },
          fail: err => {
            if (!/cancel/i.test(String(err && err.errMsg || ''))) toast('没能打开提醒授权，请再试一次')
            finish()
          },
        })
      } catch (_) { toast('没能打开提醒授权，请再试一次'); finish() }
    })
  },
  // 扫大屏上的登录二维码：认出是登录码就去确认页；不是就在按钮上方提示。
  scanLogin() {
    wx.scanCode({ scanType: ['qrCode', 'wxCode'], success: res => {
      const code = parseScanned(res)
      if (!code) { this.setData({ notice: '这不是大屏的登录码' }); return }
      this.setData({ notice: '' })
      wx.navigateTo({ url: '/pages/qrLogin/index' + s.f.query({ code }) })
    }, fail: err => {
      // 自己取消不提示；没给相机权限时告诉他去哪里打开。
      const msg = String(err && err.errMsg || '')
      if (/cancel/i.test(msg)) return
      if (/auth|deny|denied|permission|authorize/i.test(msg)) { wx.showModal({ title: '打不开相机', content: '请在微信设置里允许使用相机，再回来扫码。', showCancel: false, confirmText: '知道了' }); return }
      wx.showToast({ title: '没能打开扫码，请再试一次', icon: 'none' })
    } })
  },
  confirmLogout() {
    if (this.loggingOut) return
    wx.showModal({
      title: '退出登录', content: '确定要退出登录吗？', confirmText: '退出', confirmColor: tokens.crit,
      success: res => { if (res && res.confirm) this.logout() },
    })
  },
  async logout() {
    if (this.loggingOut) return
    this.loggingOut = true; this.sequence = (this.sequence || 0) + 1
    let outcome
    try { outcome = await s.f.logout() } catch (error) { outcome = error } finally { this.loggingOut = false }
    if (!outcome || outcome.localExitSucceeded !== true) {
      this.setData({ logoutError: outcome && outcome.reason_code === 'CONTEXT_CHANGED' ? '账号刚刚换过，没有退出现在的账号，请看清后再试。' : '退出没有成功，请再试一次。退出完成前先别关掉小程序。' })
      return
    }
    s.f.loginRoot(this, outcome.serverExitSucceeded === true ? undefined : new Error('已经退出了，但当时网络不好，没确认成功。联网后重新登录就行。'))
  },
})
