const clock = require('../../services/record-time')
Component({
  properties: { value: { type: null, value: null } },
  data: { label: '时区未识别' },
  observers: { value() { this.updateLabel() } },
  lifetimes: { attached() { this.updateLabel() } },
  methods: { updateLabel() { this.setData({ label: clock.zoneLabel(this.properties.value) }) } }
})
