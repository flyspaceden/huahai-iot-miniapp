// 设置登录密码：设好后可以在电脑上用手机号 + 密码登录。
const f = require('../../../services/farm')
const MIN = 8

Page({
  data: { password: '', again: '', saving: false, error: '', done: false, phone: '' },
  onLoad() { return this.loadPhone() },
  // 告诉用户电脑上登录用哪个账号：就是验证过的手机号（遮掩中间四位）；读不到就不显示。
  async loadPhone() {
    try {
      const result = await f.api.get('/me/phone', { company: false })
      const shown = result && result.phone_verified ? String(result.phone || '').replace(/^\+86/, '') : ''
      this.setData({ phone: shown })
    } catch (_) { /* 只是提示，读不到不影响设密码 */ }
  },
  // 错误提示已经是空就不再清，免得每个按键都触发重排
  input(e) { this.setData({ [e.currentTarget.dataset.field]: e.detail.value, ...(this.data.error ? { error: '' } : {}) }) },
  async save() {
    if (this.data.saving) return
    const { password, again } = this.data
    if (String(password || '').length < MIN) { this.setData({ error: '密码至少 8 位' }); return }
    // 和服务端规则一致：密码里不能有空格（包括中间的空格）。
    if (/\s/.test(String(password || ''))) { this.setData({ error: '密码不能含空格' }); return }
    if (password !== again) { this.setData({ error: '两次输入的密码不一致' }); return }
    this.setData({ saving: true, error: '' })
    try {
      await f.api.post('/me/password', { password }, { company: false })
      this.setData({ saving: false, done: true, password: '', again: '' })
    } catch (error) {
      // 403 PASSWORD_NOT_ALLOWED：没有验证手机号，或没有在用的公司
      const message = error && (error.reason_code === 'PASSWORD_NOT_ALLOWED' || error.status === 403)
        ? '请先验证手机号并加入公司'
        : error && error.reason_code === 'PASSWORD_TOO_SHORT' ? '密码至少 8 位'
          : error && error.reason_code === 'PASSWORD_POLICY' ? '密码不能含空格' : f.displayError(error)
      this.setData({ saving: false, error: message })
    }
  },
  leave() { wx.navigateBack() },
})
