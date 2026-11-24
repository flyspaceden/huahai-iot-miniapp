// 第一次用微信登录：填姓名和手机号，短信验证一次；以后微信直接登录。
const f = require('../../services/farm')

Page({
  data: { mode: 'bind', name: '', phone: '', code: '', challengeId: '', countdown: 0, sending: false, saving: false, error: '', sentTo: '' },
  onLoad(options = {}) { if (options.mode === 'change') this.setData({ mode: 'change' }) },
  onUnload() { if (this.timer) clearInterval(this.timer) },
  input(e) { this.setData({ [e.currentTarget.dataset.field]: e.detail.value, error: '' }) },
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
    if (!name || name === '新用户' || name === '微信用户') { this.setData({ error: '请填写真实姓名' }); return }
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
