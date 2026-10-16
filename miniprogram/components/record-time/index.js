const clock = require('../../services/record-time')
const pad = (value, width = 2) => String(value).padStart(width, '0')
const years = Array.from({ length: 9999 }, (_, index) => pad(index + 1, 4) + '年')
const months = Array.from({ length: 12 }, (_, index) => pad(index + 1) + '月')
const days = Array.from({ length: 31 }, (_, index) => pad(index + 1) + '日')
function monthDays(year, month) {
  const date = new Date(0)
  date.setUTCFullYear(year, month, 0)
  return date.getUTCDate()
}
function pickerPatch(date) {
  const [year, month, day] = date ? date.split('-').map(Number) : [1, 1, 1]
  return { dateIndexes: [year - 1, month - 1, day - 1], 'dateRange[2]': days.slice(0, monthDays(year, month)) }
}
function checkedDate(indexes) {
  if (!Array.isArray(indexes) || indexes.length !== 3 || !indexes.every(Number.isInteger) || indexes[0] < 0 || indexes[0] >= years.length || indexes[1] < 0 || indexes[1] >= months.length || indexes[2] < 0 || indexes[2] >= monthDays(indexes[0] + 1, indexes[1] + 1)) throw new Error('请选择正确的发生日期。')
  return pad(indexes[0] + 1, 4) + '-' + pad(indexes[1] + 1) + '-' + pad(indexes[2] + 1)
}
Component({
  properties: { value: { type: String, value: '' }, timeZone: { type: String, value: '' }, stationName: { type: String, value: '' }, disabled: { type: Boolean, value: false } },
  data: { date: '', time: '', display: '', canPick: false, basis: 'PHONE', zoneLabel: '手机时间', warning: '', advancedOpen: false, advancedDraft: '', error: '', dateRange: [years, months, days], dateIndexes: [0, 0, 0] },
  observers: { 'value,timeZone': function () { this.syncValue() } },
  lifetimes: { attached() { this.syncValue() } },
  methods: {
    syncValue() {
      this.valueRevision = (this.valueRevision || 0) + 1
      this.currentValue = this.properties.value || ''
      const { value: ignored, ...view } = clock.inspect(this.currentValue, this.properties.timeZone)
      this.setData({ ...view, ...pickerPatch(view.date), advancedDraft: this.currentValue, error: '', advancedOpen: this.data.advancedOpen || !view.canPick })
    },
    commit(value) {
      if (this.properties.disabled) return
      this.valueRevision = (this.valueRevision || 0) + 1
      const changed = value !== this.currentValue
      this.currentValue = value
      const { value: ignored, ...view } = clock.inspect(value, this.properties.timeZone)
      this.setData({ ...view, ...pickerPatch(view.date), advancedDraft: value, error: '' })
      if (changed) this.triggerEvent('change', { value })
    },
    dateOpen() {
      if (this.properties.disabled || !this.data.canPick) return
      this.datePickerRevision = this.valueRevision
      this.setData(pickerPatch(this.data.date))
    },
    dateContextCurrent() { return Number.isInteger(this.datePickerRevision) && this.datePickerRevision === this.valueRevision },
    dateColumnChange(e) {
      if (this.properties.disabled || !this.data.canPick) return
      if (!this.dateContextCurrent()) { this.setData(pickerPatch(this.data.date)); return }
      const { column, value } = e && e.detail || {}
      if (!Number.isInteger(column) || column < 0 || column > 2 || !Number.isInteger(value) || value < 0 || value >= this.data.dateRange[column].length) { this.setData({ error: '请选择正确的发生日期。' }); return }
      const indexes = this.data.dateIndexes.slice()
      indexes[column] = value
      const count = monthDays(indexes[0] + 1, indexes[1] + 1)
      indexes[2] = Math.min(indexes[2], count - 1)
      this.setData({ dateIndexes: indexes, 'dateRange[2]': days.slice(0, count), error: '' })
    },
    dateCancel() {
      if (this.properties.disabled) return
      this.datePickerRevision = null
      this.setData(pickerPatch(this.data.date))
    },
    dateChange(e) {
      if (this.properties.disabled || !this.data.canPick) return
      if (!this.dateContextCurrent()) { this.setData(pickerPatch(this.data.date)); return }
      try { this.commit(clock.replaceDate(this.currentValue, checkedDate(e && e.detail && e.detail.value), this.properties.timeZone)) }
      catch (error) { this.setData({ ...pickerPatch(this.data.date), error: error.message, advancedOpen: true }) }
      this.datePickerRevision = null
    },
    timeChange(e) {
      if (this.properties.disabled) return
      try { this.commit(clock.replaceTime(this.currentValue, e.detail.value, this.properties.timeZone)) }
      catch (error) { this.setData({ error: error.message, advancedOpen: true }) }
    },
    now() { if (!this.properties.disabled) this.commit(new Date().toISOString()) },
    toggleAdvanced() { if (!this.properties.disabled) this.setData({ advancedOpen: !this.data.advancedOpen }) },
    advancedInput(e) { if (!this.properties.disabled) this.setData({ advancedDraft: e.detail.value }) },
    applyAdvanced() {
      if (this.properties.disabled) return
      try { this.commit(clock.advanced(this.data.advancedDraft)) }
      catch (error) { this.setData({ error: error.message }) }
    }
  }
})
