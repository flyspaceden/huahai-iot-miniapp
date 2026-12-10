// AI 额度细线（全局组件，每个页面 wxml 最上方一行 <hh-quota-bar/>）：
// 页面顶部固定一条 3px 细线，灰底，彩色长度 = 本周已用百分比；点一下弹出说明，可去 AI 会员页。
// 读取和缓存见 services/quota-bar.js；不能显示时什么也不渲染、不报错、不弹提示。
const f = require('../../services/farm')
const quota = require('../../services/quota-bar')

Component({
  data: { show: false, percent: 0, tone: '', width: 0 },
  lifetimes: {
    attached() {
      this.gone = false; this.visible = true
      // 别处调了 invalidate()：正在显示的页面马上重读，后台页面等回到前台再读
      this.off = quota.store(f).subscribe(() => { if (this.visible) this.refresh() })
      this.refresh()
    },
    detached() { this.gone = true; if (this.off) { this.off(); this.off = null } },
  },
  pageLifetimes: {
    show() { this.visible = true; this.refresh() },
    hide() { this.visible = false },
  },
  methods: {
    refresh() {
      const store = quota.store(f), sequence = this.sequence = (this.sequence || 0) + 1
      const cached = store.peek()
      if (cached !== undefined) this.apply(cached)
      return store.load().then(view => { if (!this.gone && sequence === this.sequence) this.apply(view) }, () => {})
    },
    apply(view) {
      this.view = quota.showBar(view) ? view : null
      const next = this.view ? { show: true, percent: view.percent, tone: view.tone, width: view.width } : { show: false, percent: 0, tone: '', width: 0 }
      const d = this.data
      if (d.show !== next.show || d.percent !== next.percent || d.tone !== next.tone || d.width !== next.width) this.setData(next)
    },
    onTap() {
      const view = this.view
      if (!view) return
      wx.showModal({
        title: quota.TITLE, content: quota.modalContent(view), confirmText: '查看额度', cancelText: '关闭',
        success: res => { if (res && res.confirm) quota.openOverview(wx) },
      })
    },
  },
})
