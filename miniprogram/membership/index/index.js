// AI 会员总览：公司所有成员都能看状态和本周用量百分比；只有后台回 can_manage 的人看到办理按钮。
// 收费服务暂时不可用（unavailable）不算出错，只显示“暂时看不到会员状态”。保险公司视角后台回 404，显示没有查看权限。
// 每次读取记下账号/公司快照和序号，账号或公司切换后旧结果一律丢弃（照 koi/monthly）。
const f = require('../../services/farm')
const ms = require('../../services/membership')
const { displayError } = require('../../services/labels')
const quota = require('../../services/quota-bar')

const EMPTY = { status: '', statusText: '', statusTone: 'muted', expiresText: '', percent: null, percentTone: '', warnText: '', resetText: '', bonusText: '', entitledText: '', paid: false, canAddon: false, canManage: false, pending: [], unavailable: false }

Page({
  data: { ...EMPTY, loading: false, loaded: false, error: '', errorDetail: '', denied: false },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  // 离开会员页（返回上一页）：额度细线重新读取，办理、加量后的变化马上看得到
  onUnload() { this.gone = true; this.onHide(); quota.invalidate() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    const scope = f.session.snapshot(), active = () => !this.hidden && !this.gone && sequence === this.sequence && f.session.matches(scope)
    this.setData({ loading: true, error: '', errorDetail: '', denied: false })
    try {
      const data = await ms.fetchOverview(f), v = ms.overviewView(data, Date.now())
      if (!active()) return
      // 本页读到的总览顺带更新额度细线的缓存，不再多发一次请求
      quota.prime(data)
      this.setData({ ...v, loaded: true })
    } catch (error) {
      if (!active()) return
      if (error && error.status === 404) this.setData({ ...EMPTY, loaded: false, denied: true, error: '没有查看权限' })
      else this.setData({ ...EMPTY, loaded: false, error: '会员状态暂时读不到', errorDetail: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally { if (active()) this.setData({ loading: false }) }
  },
  // 办理按钮只在 canManage 时出现；这里再守一道，普通成员不会进办理页
  go(e) {
    const url = e && e.currentTarget && e.currentTarget.dataset.url
    if (!url || !this.data.canManage) return
    f.route(url)
  },
})
