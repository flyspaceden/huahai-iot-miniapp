// 第一次用微信登录：填姓名和手机号，短信验证一次；以后微信直接登录。
const f = require('../../services/farm')

Page({
  data: { mode: 'bind', name: '', phone: '', code: '', challengeId: '', countdown: 0, sending: false, saving: false, error: '', sentTo: '', currentPhone: '' },
  onLoad(options = {}) {
    if (options.mode !== 'change') return
    this.setData({ mode: 'change' })
    if (typeof wx.setNavigationBarTitle === 'function') wx.setNavigationBarTitle({ title: '更换手机号' })
    return this.loadCurrentPhone()
  },
  // 更换手机号时先告诉用户现在绑的是哪个号（遮掩中间四位）；读不到就不显示。
  async loadCurrentPhone() {
    try {
      const result = await f.api.get('/me/phone', { company: false })
      const shown = result && result.phone_verified ? String(result.phone || '').replace(/^\+86/, '') : ''
      this.setData({ currentPhone: shown })
    } catch (_) { /* 只是提示，读不到不影响更换 */ }
  },
  onUnload() { if (this.timer) clearInterval(this.timer) },
  input(e) {
    const field = e.currentTarget.dataset.field
    // 发过验证码后又改了手机号：旧验证码作废，必须给新号码重新获取，避免拿旧号的码去验新号。
    const reset = field === 'phone' && this.data.challengeId && e.detail.value !== this.data.phone ? { challengeId: '', sentTo: '', code: '', countdown: 0 } : {}
    if (reset.challengeId === '' && this.timer) { clearInterval(this.timer); this.timer = null }
    // 错误提示已经是空就不再清，免得每个按键都触发重排
    this.setData({ [field]: e.detail.value, ...(this.data.error ? { error: '' } : {}), ...reset })
  },
  tick() {
    if (this.timer) clearInterval(this.timer)
    this.setData({ countdown: 60 })
    this.timer = setInterval(() => {
      const next = this.data.countdown - 1
      this.setData({ countdown: next > 0 ? next : 0 })
      if (next <= 0) clearInterval(this.timer)
    }, 1000)
  },
  async sendCode() {
    if (this.data.sending || this.data.countdown > 0) return
    const phone = String(this.data.phone || '').replace(/\s/g, '')
    if (!/^1[3-9]\d{9}$/.test(phone)) { this.setData({ error: '请填写正确的 11 位手机号' }); return }
    this.setData({ sending: true, error: '' })
    try {
      const result = await f.api.post('/me/phone/codes', { phone }, { company: false })
      this.setData({ challengeId: result.challenge_id, sentTo: result.phone })
      this.tick()
    } catch (error) {
      this.setData({ error: f.displayError(error) })
    } finally {
      this.setData({ sending: false })
    }
  },
  // 更换手机号：只填新手机号和验证码，不改姓名；新号属于别人等情况由服务端原样提示。
  async change() {
    const phone = String(this.data.phone || '').replace(/\s/g, '')
    const code = String(this.data.code || '').trim()
    if (!/^1[3-9]\d{9}$/.test(phone)) { this.setData({ error: '请填写正确的 11 位手机号' }); return }
    if (!this.data.challengeId) { this.setData({ error: '请先获取验证码' }); return }
    if (!/^\d{6}$/.test(code)) { this.setData({ error: '请填写短信里的 6 位验证码' }); return }
    this.setData({ saving: true, error: '' })
    try {
      const result = await f.api.post('/me/phone/change', { phone, challenge_id: this.data.challengeId, code }, { company: false })
      const shown = String(result && result.phone_masked || '').replace(/^\+86/, '') || phone.slice(0, 3) + '****' + phone.slice(-4)
      wx.showToast({ title: '已更换为 ' + shown, icon: 'none' })
      setTimeout(() => wx.navigateBack(), 800)
    } catch (error) {
      this.setData({ error: f.displayError(error), saving: false })
    }
  },
  async save() {
    if (this.data.saving) return
    if (this.data.mode === 'change') return this.change()
    const name = String(this.data.name || '').trim()
    const phone = String(this.data.phone || '').replace(/\s/g, '')
    const code = String(this.data.code || '').trim()
    if (!name || name === '新用户' || name === '微信用户') { this.setData({ error: '请填写姓名' }); return }
    if (!/^1[3-9]\d{9}$/.test(phone)) { this.setData({ error: '请填写正确的 11 位手机号' }); return }
    if (!this.data.challengeId) { this.setData({ error: '请先获取验证码' }); return }
    if (!/^\d{6}$/.test(code)) { this.setData({ error: '请填写短信里的 6 位验证码' }); return }
    this.setData({ saving: true, error: '' })
    try {
      const result = await f.api.post('/me/phone', { phone, challenge_id: this.data.challengeId, code, display_name: name }, { company: false })
      // 认领预先建好的人员或换绑时，服务端直接给出新登录状态；没有就按原流程回登录页。
      let entered = false
      try { if (result && result.session) { f.session.login(result.session); entered = true } } catch (_) { entered = false }
      // 手机号服务端已验证；换发会话失败时不提示错误，回登录页用微信重新登录即可落到认领后的人员。
      wx.showToast({ title: '手机号已验证', icon: 'success' })
      setTimeout(() => wx.reLaunch({ url: entered ? '/pages/login/index?from=bind' : '/pages/login/index' }), 600)
    } catch (error) {
      this.setData({ error: f.displayError(error), saving: false })
    }
  },
})
