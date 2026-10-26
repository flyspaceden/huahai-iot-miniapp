const {displayError}=require('../../services/labels')
const { years, months, days, monthDays, pickerPatch, checkedDate } = require('../../services/calendar-date')
const clock = require('../../services/record-time')
Component({
  properties: { value: { type: String, value: '' }, timeZone: { type: String, value: '' }, disabled: { type: Boolean, value: false } },
  data: { dateRange: [years, months, days], dateIndexes: [0, 0, 0], canPick: false, error: '' },
  observers: { 'value,timeZone,disabled': function () { this.syncValue() } },
  lifetimes: { attached() { this.visible = true; this.syncValue() }, detached() { this.visible = false; this.invalidate() } },
  pageLifetimes: { show() { this.visible = true; this.syncValue() }, hide() { this.visible = false; this.invalidate() } },
  methods: {
    invalidate() { this.revision = (this.revision || 0) + 1; this.openRevision = null },
    seedDate() {
      if (this.currentValue) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(this.currentValue) || checkedDate(pickerPatch(this.currentValue).dateIndexes) !== this.currentValue) throw Error('请选择正确的日期。')
        return this.currentValue
      }
      if (!this.properties.timeZone) throw Error('请先核对基地时区。')
      const current = clock.inspect(new Date().toISOString(), this.properties.timeZone)
      if (!current.canPick) throw Error('基地时区暂时无法核对，请先完善设置。')
      return current.date
    },
    resetDraft() {
      try { this.setData({ ...pickerPatch(this.seedDate()), canPick: true, error: '' }) }
      catch (error) { this.setData({ ...pickerPatch(''), canPick: false, error: displayError(error) }) }
    },
    syncValue() { this.invalidate(); this.currentValue = this.properties.value || ''; this.resetDraft() },
    currentPopup() { return this.visible === true && !this.properties.disabled && this.data.canPick && Number.isInteger(this.openRevision) && this.openRevision === this.revision },
    open() { if (!this.visible || this.properties.disabled || !this.data.canPick) return; this.resetDraft(); this.openRevision = this.revision },
    columnChange(e) {
      if (!this.currentPopup()) return
      const { column, value } = e && e.detail || {}
      if (!Number.isInteger(column) || column < 0 || column > 2 || !Number.isInteger(value) || value < 0 || value >= this.data.dateRange[column].length) { this.setData({ error: '请选择正确的日期。' }); return }
      const indexes = this.data.dateIndexes.slice(); indexes[column] = value
      const count = monthDays(indexes[0] + 1, indexes[1] + 1); indexes[2] = Math.min(indexes[2], count - 1)
      this.setData({ dateIndexes: indexes, 'dateRange[2]': days.slice(0, count), error: '' })
    },
    cancel() { if (!this.visible || this.properties.disabled) return; this.openRevision = null; this.resetDraft() },
    confirm(e) {
      if (!this.currentPopup()) return
      this.openRevision = null
      try {
        const value = checkedDate(e && e.detail && e.detail.value), changed = value !== this.currentValue
        this.currentValue = value; this.revision = (this.revision || 0) + 1; this.resetDraft()
        if (changed) this.triggerEvent('change', { value })
      } catch (_) { this.resetDraft(); this.setData({ error: '请选择正确的日期。' }) }
    }
  }
})
