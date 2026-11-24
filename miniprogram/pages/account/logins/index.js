// 登录记录：最近 30 天登录电脑后台的记录；可一键退出其他电脑。
const f = require('../../../services/farm')
const METHODS = { QR: '扫码', SMS: '短信', PASSWORD: '密码' }
const pad = n => String(n).padStart(2, '0')
function timeText(value) {
  const d = new Date(value)
  if (isNaN(d.getTime())) return ''
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const view = item => ({
  id: item.login_id,
  time: timeText(item.occurred_at),
  method: METHODS[item.method] || '登录',
  device: item.device_label || '未知设备',
  ip: item.ip_masked || '',
  isNew: !!item.is_new_device,
  active: item.active !== false,
})

Page({
  data: { items: [], loading: true, busy: false, error: '' },
  onShow() { return this.load() },
  async load() {
    this.setData({ loading: true, error: '' })
    try {
      // 后端读取时会把“未看过”清零，这里同步清掉本页和“我的”页的红点。
      const result = await f.api.get('/me/logins', { company: false })
      this.setData({ items: ((result && result.items) || []).map(view), loading: false })
      this.clearDot()
    } catch (error) {
      this.setData({ loading: false, error: f.displayError(error) })
    }
  },
  clearDot() {
    try {
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
      pages.forEach(p => { if (p && p !== this && p.data && p.data.loginAlertCount) p.setData({ loginAlertCount: 0 }) })
    } catch (_) { /* 红点只是提示，清不掉下次进“我的”会重读 */ }
  },
  signOutOthers() {
    if (this.data.busy) return
    wx.showModal({
      title: '退出其他电脑',
      content: '其他电脑会立即退出登录，需要重新登录。确定吗？',
      confirmText: '退出',
      success: res => { if (res && res.confirm) return this.doSignOut() },
    })
  },
  async doSignOut() {
    if (this.data.busy) return
    this.setData({ busy: true })
    try {
      await f.api.post('/me/computers/sign-out', {}, { company: false })
      wx.showToast({ title: '其他电脑已退出', icon: 'none' })
      this.setData({ busy: false })
      await this.load()
    } catch (error) {
      this.setData({ busy: false })
      wx.showToast({ title: f.displayError(error), icon: 'none' })
    }
  },
})
