// 确认登录电脑后台：扫到电脑上的二维码后，在手机上确认。保险公司人员这里是“登录保险大屏”，确认或取消后回保险“我的”页。
const f = require('../../services/farm')
const { fromScene, savePending, takePending } = require('../../services/qr-login')
const UNAVAILABLE = '二维码已失效，请在电脑上刷新'
const INSURER_ME = '/insurer/me/index'

Page({
  data: { state: 'loading', name: '', message: '', busy: false, redirecting: false, insurer: false },
  onLoad(options = {}) {
    this.code = fromScene(options.scene) || fromScene(options.code)
    this.started = false
  },
  onShow() { return this.start() },
  ready() { try { return f.session.authReady() } catch (_) { return false } },
  isInsurer() { try { return !!f.session.snapshot().insurer } catch (_) { return false } },
  async start() {
    if (this.started) return
    takePending() // 清掉可能残留的待办短码
    if (!this.code) { this.setData({ state: 'failed', message: UNAVAILABLE }); return }
    // 还没登录：先去登录，登录（含第一次验证手机号）后会自动回到本页继续。
    // 第一次直接带去登录页，只显示“正在带你登录…”；从登录页退回来仍没登录，才显示“去登录”按钮，不反复强拉。
    if (!this.ready()) {
      savePending(this.code)
      if (this.redirected) { this.setData({ state: 'needLogin', redirecting: false }); return }
      this.redirected = true
      this.setData({ state: 'needLogin', redirecting: true })
      wx.navigateTo({ url: '/pages/login/index' })
      return
    }
    this.started = true
    this.setData({ state: 'loading', message: '', insurer: this.isInsurer() })
    try {
      const result = await f.api.post('/me/qr-login/' + encodeURIComponent(this.code) + '/scan', {}, { company: false })
      this.setData({ state: 'confirm', name: (result && result.display_name) || '' })
    } catch (error) { this.fail(error) }
  },
  fail(error) {
    if (error && error.status === 409) { this.setData({ state: 'failed', message: UNAVAILABLE }); return }
    if (error && error.status === 403) { this.setData({ state: 'notAllowed', message: (error.message || '请先在小程序里加入公司') }); return }
    this.setData({ state: 'failed', message: f.displayError(error) })
  },
  goLogin() { if (this.code && !this.ready()) savePending(this.code); wx.navigateTo({ url: '/pages/login/index' }) },
  async confirm() {
    if (this.data.busy) return
    this.setData({ busy: true })
    try {
      await f.api.post('/me/qr-login/' + encodeURIComponent(this.code) + '/confirm', {}, { company: false })
      this.setData({ state: 'done', busy: false })
      if (this.data.insurer) this.leave()
    } catch (error) { this.setData({ busy: false }); this.fail(error) }
  },
  async cancel() {
    if (this.data.busy) return
    this.setData({ busy: true })
    try { await f.api.post('/me/qr-login/' + encodeURIComponent(this.code) + '/cancel', {}, { company: false }) } catch (_) { /* 取消失败也离开，二维码两分钟后自动失效 */ }
    this.setData({ busy: false })
    this.leave()
  },
  leave() {
    const back = typeof getCurrentPages === 'function' && getCurrentPages().length > 1
    if (back) wx.navigateBack()
    else if (this.data.insurer) wx.reLaunch({ url: INSURER_ME })
    else wx.switchTab({ url: '/pages/user/index' })
  },
})
