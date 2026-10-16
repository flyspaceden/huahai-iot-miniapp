Component({
  data: { selected: 0, list: [
    { pagePath: '/pages/home/index', text: '工作台' },
    { pagePath: '/pages/daily/context/index', text: '生产' },
    { pagePath: '/pages/gallery/index', text: '照片' },
    { pagePath: '/pages/user/index', text: '我的' }
  ] },
  methods: { switchTab(e) {
    const index = Number(e.currentTarget.dataset.index)
    if (!Number.isInteger(index) || !this.data.list[index]) return
    wx.switchTab({ url: this.data.list[index].pagePath })
  } }
})
