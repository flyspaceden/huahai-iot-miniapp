Component({
  data: {
    selected: 0,
    list: [
      { pagePath: '/pages/home/index', text: '主页', icon: 'home-o' },
      { pagePath: '/pages/gallery/index', text: '图库', icon: 'photo-o' },
      { pagePath: '/pages/user/index', text: '用户', icon: 'user-o' }
    ]
  },
  methods: {
    switchTab(e) {
      const index = e.currentTarget.dataset.index
      const path = this.data.list[index].pagePath
      wx.switchTab({ url: path })
      this.setData({ selected: index })
    },
    setSelectedByRoute(route) {
      const idx = this.data.list.findIndex(i => i.pagePath.endsWith(route))
      if (idx >= 0) this.setData({ selected: idx })
    }
  }
})
