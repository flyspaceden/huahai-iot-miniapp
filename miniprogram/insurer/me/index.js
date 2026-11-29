// 保险公司人员“我的”：姓名、所属保险公司、身份，扫码登录保险大屏，退出登录。
const s = require('../shared')
const tokens = require('../../styles/tokens')
const { parseScanned } = require('../../services/qr-login')
const base = s.define({ name: '', insurerName: '', notice: '', logoutError: '' }, async function (ctx) {
  const me = await ctx.api.get('/me')
  const local = ctx.f.session.snapshot().insurer || {}
  ctx.set({ name: me && me.display_name || '', insurerName: me && me.insurer && me.insurer.name || local.name || '' })
})
Page({
  ...base,
  onShow() {
    if (typeof wx.hideHomeButton === 'function') { try { wx.hideHomeButton() } catch (_) {} }
    return base.onShow.call(this)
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
