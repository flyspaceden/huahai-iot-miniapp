// 保险首页：保险公司名称、三个数字、搜索 / 筛选 / 排序和按“公司 › 基地”排在一起的卡片。只读 GET /insurer/home 一个接口
// （它返回 404 表示已不是保险人员，页面工厂会退回登录页）；数据一次给全，筛、排、分批画都在本机做，不再请求。
const s = require('../shared')
const { createList, listEvents, blank } = require('../../services/list-view')
const { homeView, card, STATUSES, EMPTY_NONE } = require('./view')
const base = s.define({ title: '', stats: null, list: blank() }, async function (ctx) {
  this.list.wait()
  const raw = await ctx.api.get('/home')
  if (!ctx.active()) return
  const home = homeView(raw), local = ctx.f.session.snapshot().insurer || {}
  ctx.set({ stats: home.stats, title: home.title || local.name || '首页' })
  this.list.options('station', home.stations)
  this.list.options('type', home.types)
  this.list.set(home.rows)
})
Page({
  ...base,
  ...listEvents,
  onLoad() {
    this.list = createList(this, 'list', {
      name: '塘和地块', unit: '个', id: 'unit_id', search: '搜塘、地块名', scope: s.scopeKey, empty: EMPTY_NONE,
      text: row => [row.name, row.code],
      filters: [
        { key: 'status', label: '状态', kind: 'tabs', options: STATUSES, of: row => row.states },
        { key: 'station', label: '基地', of: row => row.station },
        { key: 'type', label: '类型', of: row => row.unit_type },
      ],
      // 每一种排法里同一个基地都挨在一起，基地标题只出一次
      sorts: [
        { key: 'alert', label: '有预警的在前', by: row => row.rank.alert },
        { key: 'offline', label: '设备离线的在前', by: row => row.rank.offline },
        { key: 'name', label: '按名称', by: row => row.rank.name },
      ],
      view: card, reload: () => this.reload(),
    })
  },
  onShow() {
    if (typeof wx.hideHomeButton === 'function') { try { wx.hideHomeButton() } catch (_) {} }
    return base.onShow.call(this)
  },
  onPullDownRefresh() { return Promise.resolve(this.reload()).finally(() => wx.stopPullDownRefresh()) },
  onReachBottom() { return this.list.more() },
  open(event) {
    const id = event.currentTarget.dataset.id
    if (id) wx.navigateTo({ url: '/insurer/unit/index?unit_id=' + encodeURIComponent(id) })
  },
})
