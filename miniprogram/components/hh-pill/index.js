const { pillClass } = require('./tone')
// 超过这个字数就可能被省略，点一下用提示显示全文。
const LONG_TEXT = 8
Component({
  properties: {
    tone: { type: String, value: 'ok', observer(v) { this.setData({ cls: pillClass(v) }) } },
    text: { type: String, value: '' },
  },
  data: { cls: 'pill-ok' },
  lifetimes: { attached() { this.setData({ cls: pillClass(this.data.tone) }) } },
  methods: {
    onTap() {
      const text = this.data.text || ''
      if (text.length > LONG_TEXT) wx.showToast({ title: text, icon: 'none' })
    },
  },
})
