// 人员资料：改职责和塘、停用 / 恢复、解除微信登录。能不能做由服务端的 can_manage 决定，没有权限的操作不渲染；
// 管不了时按页面已有信息说明原因。没权限类的错误只给“返回”，不给“重试”。
const f = require('../../services/farm')
const P = require('../../services/people')
Page({
  data: { loading: false, saving: false, error: '', denied: false, notice: '', member: null, restoring: false, newPhone: '', hint: '', superTip: false },
  onLoad(options = {}) { this.id = options.id || '' },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    if (!f.requireCompany(this)) return
    const sequence = this.sequence = (this.sequence || 0) + 1, scope = f.session.snapshot()
    const active = () => !this.hidden && sequence === this.sequence && f.session.matches(scope)
    this.setData({ loading: true, error: '', denied: false, notice: '' })
    try {
      // 读自己的管人范围只为说明原因，读不到不影响资料显示。
      const [member, authority] = await Promise.all([P.api.member(f, this.id), P.api.authority(f).catch(() => null)])
      if (active()) this.setData({ member, loading: false, hint: P.manageRefusal(member, authority), superTip: !!(authority && authority.kind === 'SUPER_ADMIN' && member.can_manage && !member.is_self) })
    } catch (error) { if (active()) this.fail(error) }
  },
  fail(error) { f.error(this, error); if (P.isDenied(error)) this.setData({ denied: true }) },
  leave() { wx.navigateBack() },
  edit() { const m = this.data.member; if (m && m.can_manage) wx.navigateTo({ url: '/people/add/index?member=' + encodeURIComponent(m.membership_id) }) },
  phoneInput(e) { this.cmd = null; this.setData({ newPhone: e.detail.value }) },
  stop() {
    const m = this.data.member
    if (!m || !m.can_manage || this.data.saving) return
    wx.showModal({
      title: '停用 ' + m.display_name, content: '停用后 ' + m.display_name + ' 不能再登录使用，已有记录都会保留，可以随时恢复。确定停用吗？', confirmText: '停用', confirmColor: '#D3261C',
      success: res => { if (res && res.confirm) return this.change({ status: 'SUSPENDED' }) }
    })
  },
  // 恢复：原手机号已给了别人时，服务端回 PHONE_REQUIRED_FOR_RESTORE，再要求填一个新手机号；
  // 从没填过手机号的旧成员服务端照旧恢复，不能按“没有手机号”在这里先拦（填的号会被忽略）。
  restore() {
    const m = this.data.member
    if (!m || !m.can_manage || this.data.saving) return
    return this.change({ status: 'ACTIVE' })
  },
  submitRestore() {
    const phone = P.normalizePhone(this.data.newPhone)
    if (!P.phoneValid(phone)) { this.setData({ error: '请填写正确的 11 位手机号' }); return }
    return this.change({ status: 'ACTIVE', phone })
  },
  async change(fields) {
    const m = this.data.member, scope = f.session.snapshot()
    const key = JSON.stringify([m.membership_id, m.version, fields])
    if (!this.cmd || this.cmd.key !== key) this.cmd = { key, id: f.uuid() }
    this.setData({ saving: true, error: '', notice: '' })
    try {
      await P.api.patch(f, m.membership_id, { client_command_id: this.cmd.id, expected_version: m.version, ...fields })
      if (this.hidden || !f.session.matches(scope)) return
      this.cmd = null
      this.setData({ restoring: false, newPhone: '' })
      const restored = fields.status === 'ACTIVE'
      wx.showToast({ title: restored ? '已恢复' : '已停用', icon: 'none' })
      await this.reload()
      // 恢复后说清楚恢复成了什么职责、管哪里。
      const now = this.data.member
      if (restored && !this.hidden && now && !this.data.error) this.setData({ notice: '已恢复为：' + now.roleName + ' · ' + now.scopeLabel })
    } catch (error) {
      if (this.hidden) return
      if (error.reason_code === 'PHONE_REQUIRED_FOR_RESTORE') this.setData({ restoring: true })
      if (error.reason_code === 'VERSION_CONFLICT') this.cmd = null
      this.fail(error)
    } finally { if (!this.hidden) this.setData({ saving: false }) }
  },
  unbind() {
    const m = this.data.member
    if (!m || !m.can_manage || !m.wechat_bound || this.data.saving) return
    wx.showModal({
      title: '解除微信登录', content: m.display_name + ' 手机上的小程序会立即退出，之后要重新验证手机号才能登录。确定解除吗？', confirmText: '解除', confirmColor: '#D3261C',
      success: res => { if (res && res.confirm) return this.sendUnbind() }
    })
  },
  async sendUnbind() {
    const m = this.data.member, scope = f.session.snapshot()
    if (!this.unbindCmd || this.unbindCmd.version !== m.version) this.unbindCmd = { version: m.version, id: f.uuid() }
    this.setData({ saving: true, error: '', notice: '' })
    try {
      await P.api.unbind(f, m.membership_id, { client_command_id: this.unbindCmd.id, expected_version: m.version })
      if (this.hidden || !f.session.matches(scope)) return
      this.unbindCmd = null
      wx.showToast({ title: '已解除微信登录', icon: 'none' })
      await this.reload()
    } catch (error) { if (!this.hidden) this.fail(error) }
    finally { if (!this.hidden) this.setData({ saving: false }) }
  }
})
