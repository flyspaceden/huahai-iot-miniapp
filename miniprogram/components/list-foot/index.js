// 长列表的末尾：读取中 / 没读出来 / 一条都没有 / 还有多少 / 到底了，都在这里说；看了很多以后给一个“回到顶部”。
Component({
  properties: { foot: { type: Object, value: { state: 'loading', text: '' } } },
  methods: {
    tap() { if (['more', 'failed'].includes(this.properties.foot.state)) this.triggerEvent('act') },
    act() { this.triggerEvent('act') },
    toTop() { if (typeof wx !== 'undefined' && wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 200 }) },
  },
})
