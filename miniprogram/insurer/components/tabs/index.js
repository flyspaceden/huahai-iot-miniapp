// 保险分包底部切换：首页、预警、报告、我的。点别的项用 redirectTo，页面栈不加深。
const ITEMS = [
  { key: 'home', text: '首页', url: '/insurer/home/index' },
  { key: 'alerts', text: '预警', url: '/insurer/alerts/index' },
  { key: 'reports', text: '报告', url: '/insurer/reports/index' },
  { key: 'me', text: '我的', url: '/insurer/me/index' },
]
Component({
  properties: { active: { type: String, value: 'home' } },
  data: { items: ITEMS },
  methods: {
    go(event) {
      const key = event.currentTarget.dataset.key
      const item = ITEMS.find(row => row.key === key)
      if (!item || key === this.data.active) return
      wx.redirectTo({ url: item.url })
    },
  },
})
