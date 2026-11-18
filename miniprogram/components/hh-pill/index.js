const { pillClass } = require('./tone')
Component({
  properties: {
    tone: { type: String, value: 'ok', observer(v) { this.setData({ cls: pillClass(v) }) } },
    text: { type: String, value: '' },
  },
  data: { cls: 'pill-ok' },
  lifetimes: { attached() { this.setData({ cls: pillClass(this.data.tone) }) } },
})
