// AI 会员 · 我的申请：只给后台回 can_manage 的公司最高权限；不是就回总览，不发其他请求。
// 分三组：待确认到账 / 已生效 / 已取消；待确认的可以撤回（先弹窗确认）。
// 每次读取记下账号/公司快照和序号，账号或公司切换后旧结果一律丢弃（照总览页）。
const f = require('../../services/farm')
const ms = require('../../services/membership')
const { displayError } = require('../../services/labels')

const ACTIVE = ['ACTIVE', 'PARTIALLY_REFUNDED']

function confirm(options) {
  return new Promise(resolve => wx.showModal({ ...options, success: res => resolve(!!(res && res.confirm)), fail: () => resolve(false) }))
}

Page({
  data: { loading: false, loaded: false, error: '', errorDetail: '', pending: [], groups: [], contactText: ms.CONTACT_TEXT, cancelling: '' },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.gone = true; this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    const scope = f.session.snapshot(), active = () => !this.hidden && !this.gone && sequence === this.sequence && f.session.matches(scope)
    this.setData({ loading: true, error: '', errorDetail: '' })
    try {
      const overview = ms.overviewView(await ms.fetchOverview(f), Date.now())
      if (!active()) return
      if (!overview.canManage) return wx.navigateBack({ delta: 1, fail: () => wx.redirectTo({ url: ms.OVERVIEW_URL }) })
      const listed = await ms.fetchOrders(f)
      if (!active()) return
      const orders = (listed && Array.isArray(listed.items) ? listed.items : []).map(ms.orderView)
      const pending = orders.filter(o => o.status === 'PENDING'), done = orders.filter(o => ACTIVE.includes(o.status))
      const closed = orders.filter(o => o.status !== 'PENDING' && !ACTIVE.includes(o.status))
      const groups = [{ key: 'pending', title: '待确认到账', list: pending }, { key: 'active', title: '已生效', list: done }, { key: 'closed', title: '已取消', list: closed }].filter(g => g.list.length)
      this.setData({ pending, groups, loaded: true })
    } catch (error) {
      if (!active()) return
      this.setData({ loaded: false, error: '申请记录暂时读不到', errorDetail: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally { if (active()) this.setData({ loading: false }) }
  },
  async cancel(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id
    if (!id || this.cancelling) return
    this.cancelling = id
    try {
      if (!(await confirm({ title: '撤回申请', content: '撤回后这次申请不再办理，需要时可以重新提交。', confirmText: '撤回', cancelText: '不撤回' }))) return
      this.setData({ cancelling: id })
      await ms.cancelOrder(f, id)
      wx.showToast({ title: '已撤回', icon: 'success' })
    } catch (error) {
      wx.showToast({ title: displayError(error, '撤回没有成功，请稍后重试'), icon: 'none' })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      const wasCancelling = this.data.cancelling
      this.cancelling = ''
      if (wasCancelling) { this.setData({ cancelling: '' }); await this.reload() }
    }
  },
  back() { wx.navigateBack({ delta: 1, fail: () => wx.redirectTo({ url: ms.OVERVIEW_URL }) }) },
})
