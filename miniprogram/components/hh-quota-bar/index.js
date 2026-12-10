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
    // 先用缓存里“当前选中公司”的值（过期的也用，页面不跳）；这家公司还没有值就先不显示（换公司后不会显示上一家的用量）。
    // 读回来后再按当前公司取一次值显示，途中切了公司也不会把旧公司的数据显示出来。
    refresh() {
      const store = quota.store(f), sequence = this.sequence = (this.sequence || 0) + 1
      this.apply(store.peek())
      return store.load().then(() => { if (!this.gone && sequence === this.sequence) this.apply(store.peek()) }, () => {})
    },
    apply(view) {
      const show = quota.showBar(view)
      const next = show ? { show: true, percent: view.percent, tone: view.tone, width: view.width } : { show: false, percent: 0, tone: '', width: 0 }
      const d = this.data
      if (d.show !== next.show || d.percent !== next.percent || d.tone !== next.tone || d.width !== next.width) this.setData(next)
    },
    onTap() {
      // 弹窗内容按点击时的当前公司现取，不用组件上可能过时的值
      const view = quota.store(f).peek()
      if (!quota.showBar(view)) return
      wx.showModal({
        title: quota.TITLE, content: quota.modalContent(view, quota.companyName(f.session.snapshot())), confirmText: '查看额度', cancelText: '关闭',
        success: res => { if (res && res.confirm) quota.openOverview(wx) },
      })
    },
  },
})
