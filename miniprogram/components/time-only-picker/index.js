const {displayError}=require('../../services/labels')
const clock = require('../../services/record-time')
const pad = value => String(value).padStart(2, '0')
const hours = Array.from({ length: 24 }, (_, index) => pad(index) + '时')
const minutes = Array.from({ length: 60 }, (_, index) => pad(index) + '分')
function indexes(value) {
  if (!/^\d{2}:\d{2}$/.test(value)) throw Error('请选择正确的小时和分钟。')
  const result = value.split(':').map(Number)
  if (result[0] > 23 || result[1] > 59) throw Error('请选择正确的小时和分钟。')
  return result
}
Component({
  properties: { value: { type: String, value: '' }, timeZone: { type: String, value: '' }, disabled: { type: Boolean, value: false }, triggerLabel: { type: String, value: '' }, contextKey: { type: String, value: '' } },
  data: { timeRange: [hours, minutes], timeIndexes: [0, 0], canPick: false, error: '' },
  observers: { 'value,timeZone,disabled,contextKey': function () { this.syncValue() } },
  lifetimes: { attached() { this.visible = true; this.syncValue() }, detached() { this.visible = false; this.invalidate() } },
  pageLifetimes: { show() { this.visible = true; this.syncValue() }, hide() { this.visible = false; this.invalidate() } },
  methods: {
    invalidate() { this.revision = (this.revision || 0) + 1; this.openRevision = null },
    resetDraft() {
      try {
        let value = this.properties.value
        if (!value) {
          const current = clock.inspect(new Date().toISOString(), this.properties.timeZone)
          if (!current.canPick) throw Error('当前时区暂时无法核对，请先完善设置。')
          value = current.time
        }
        this.setData({ timeIndexes: indexes(value), canPick: true, error: '' })
      } catch (error) { this.setData({ timeIndexes: [0, 0], canPick: false, error: displayError(error) }) }
    },
    syncValue() { this.invalidate(); this.resetDraft() },
    currentPopup() { return this.visible === true && !this.properties.disabled && this.data.canPick && Number.isInteger(this.openRevision) && this.openRevision === this.revision },
    open() { if (!this.visible || this.properties.disabled || !this.data.canPick) return; this.resetDraft(); this.openRevision = this.revision },
    columnChange(e) {
      if (!this.currentPopup()) return
      const { column, value } = e && e.detail || {}
      if (!Number.isInteger(column) || column < 0 || column > 1 || !Number.isInteger(value) || value < 0 || value >= this.data.timeRange[column].length) return
      const result = this.data.timeIndexes.slice(); result[column] = value
      this.setData({ timeIndexes: result })
    },
    cancel() { if (!this.visible || this.properties.disabled) return; this.openRevision = null; this.resetDraft() },
    confirm(e) {
      if (!this.currentPopup()) return
      this.openRevision = null
      const result = e && e.detail && e.detail.value
      if (!Array.isArray(result) || result.length !== 2 || !Number.isInteger(result[0]) || !Number.isInteger(result[1]) || result[0] < 0 || result[0] > 23 || result[1] < 0 || result[1] > 59) { this.resetDraft(); this.setData({ error: '请选择正确的小时和分钟。' }); return }
      // 仍由父组件的原时区逻辑验证；拒绝后重新打开只读父属性。
      this.triggerEvent('change', { value: pad(result[0]) + ':' + pad(result[1]) })
      this.resetDraft()
    }
  }
})
