// 保险首页：保险公司名称、三个数字、筛选和“公司 › 基地”分组卡片。只读 GET /insurer/home 一个接口
// （它返回 404 表示已不是保险人员，页面工厂会退回登录页）；筛选在本地做，不再请求。
const s = require('../shared')
const { homeView } = require('./view')
const base = s.define({ filter: 'all', title: '', view: null }, async function (ctx) {
  const raw = await ctx.api.get('/home')
  if (!ctx.active()) return
  this.raw = raw || {}
  const local = ctx.f.session.snapshot().insurer || {}
  const view = homeView(this.raw, this.data.filter)
  ctx.set({ view, title: view.title || local.name || '首页' })
})
Page({
  ...base,
  onShow() {
    if (typeof wx.hideHomeButton === 'function') { try { wx.hideHomeButton() } catch (_) {} }
    return base.onShow.call(this)
  },
  onPullDownRefresh() { return Promise.resolve(this.reload()).finally(() => wx.stopPullDownRefresh()) },
  filter(event) {
    const filter = event.currentTarget.dataset.id
    if (!filter || filter === this.data.filter) return
    this.setData({ filter, view: this.raw ? homeView(this.raw, filter) : this.data.view })
  },
  open(event) {
    const id = event.currentTarget.dataset.id
    if (id) wx.navigateTo({ url: '/insurer/unit/index?unit_id=' + encodeURIComponent(id) })
  },
})
