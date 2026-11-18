const f = require('../../services/farm')
const WINDOW = 201, HALF = 100
const scopeKey = () => { const s = f.session.snapshot(); return [s.userId, s.organizationId, s.generation].join(':') }
function columnsOf(range) {
  if (!Array.isArray(range) || !range.length || Array.from(range).some(column => !Array.isArray(column) || !column.length || Array.from(column).some(label => typeof label !== 'string' && !(typeof label === 'number' && Number.isFinite(label))))) return null
  return range.map(column => column.map(String))
}
function validIndices(value, columns) { return !!columns && Array.isArray(value) && value.length === columns.length && Array.from(value).every((index, column) => Number.isSafeInteger(index) && index >= 0 && index < columns[column].length) }
function offsetFor(index, length) { return Math.max(0, Math.min(index - HALF, Math.max(0, length - WINDOW))) }
Component({
  properties: { range: { type: Array, value: [] }, value: { type: Array, value: [] }, disabled: { type: Boolean, value: false }, title: { type: String, value: '请选择' }, contextKey: { type: String, value: '' }, triggerLabel: { type: String, value: '' } },
  data: { visible: false, valid: false, ticket: 0, renderTicket: 0, renderers: [], windows: [], draftIndices: [], selectedText: '', ariaLabel: '', error: '' },
  observers: { 'range,value,disabled,title,contextKey,triggerLabel': function () { this.sync() } },
  lifetimes: { attached() { this.hidden = false; this.sync(); this.unsubscribe = f.session.subscribe ? f.session.subscribe(() => this.close(false)) : null }, detached() { this.hidden = true; this.close(false); if (this.unsubscribe) this.unsubscribe() } },
  pageLifetimes: { hide() { this.hidden = true; this.close(false) }, show() { this.hidden = false; this.sync() } },
  methods: {
    setTabBarOverlay(open) {
      if (open && !this.pickerTabBar) {
        const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [], page = pages[pages.length - 1]
        this.pickerTabBar = page && typeof page.getTabBar === 'function' ? page.getTabBar() : null
      }
      const bar = this.pickerTabBar
      if (bar && typeof bar.setPickerOpen === 'function') bar.setPickerOpen(this, open)
      if (!open) this.pickerTabBar = null
    },

    model() { const columns = columnsOf(this.properties.range); return validIndices(this.properties.value, columns) ? { columns, value: this.properties.value.slice(), signature: JSON.stringify(columns) } : null },
    labels(columns, value) { return columns.map((column, index) => column[value[index]]).join(' ') },
    contextCurrent() { return this.data.visible && !this.hidden && !this.properties.disabled && this.openScope === scopeKey() && this.openContext === this.properties.contextKey },
    current(event, checkRange = true) { const data = event && event.currentTarget && event.currentTarget.dataset || {}; return this.contextCurrent() && Number(data.ticket) === this.data.ticket && Number(data.renderTicket) === this.data.renderTicket && (!checkRange || JSON.stringify(columnsOf(this.properties.range)) === this.renderSignature) },
    sync() {
      const model = this.model(), title = this.properties.title || '请选择', label = model ? this.labels(model.columns, model.value) : ''
      this.setData({ ariaLabel: this.properties.triggerLabel || title + '，' + (label ? '当前' + label : '尚未选择') })
      if (!this.data.visible) return
      if (!this.contextCurrent()) { this.close(false); return }
      if (!model) { this._draft = null; this.renderSignature = ''; this.setData({ valid: false, renderTicket: this.data.renderTicket + 1, renderers: [], windows: [], draftIndices: [], selectedText: '', error: '选项或当前值尚未准备好，请重新读取' }); return }
      const valueSignature = JSON.stringify(model.value)
      if (this.propSignature === model.signature && this.propValue === valueSignature && this.data.valid) return
      this.propSignature = model.signature; this.propValue = valueSignature; this._draft = model.value.slice()
      const fits = this.data.windows.length === model.columns.length && model.value.every((index, column) => index >= this.data.windows[column].offset && index < this.data.windows[column].offset + this.data.windows[column].rows.length)
      if (!this.data.valid || this.renderSignature !== model.signature || !fits) this.render(model.columns)
      else this.setData({ valid: true, error: '', draftIndices: this._draft.slice(), selectedText: this.labels(model.columns, this._draft) })
    },
    render(columns, offsets) {
      if (!validIndices(this._draft, columns)) return
      const windows = columns.map((column, index) => {
        const offset = offsets ? offsets[index] : offsetFor(this._draft[index], column.length), rows = column.slice(offset, offset + WINDOW).map((label, local) => ({ index: offset + local, label })), local = this._draft[index] - offset
        return { column: index, offset, rows, hasPrevious: offset > 0, hasNext: offset + rows.length < column.length, paged: column.length > WINDOW, scrollTop: local >= 0 && local < rows.length ? Math.max(0, local - 2) * 64 : 0 }
      })
      const renderTicket = this.data.renderTicket + 1; this.renderSignature = JSON.stringify(columns)
      this.setData({ valid: true, error: '', windows, renderTicket, renderers: [{ id: renderTicket }], draftIndices: this._draft.slice(), selectedText: this.labels(columns, this._draft) })
    },
    open() {
      if (this.hidden || this.properties.disabled || this.data.visible) return
      const model = this.model()
      if (!model) { this.setData({ error: '选项或当前值尚未准备好，请重新读取' }); return }
      this.openScope = scopeKey(); this.openContext = this.properties.contextKey; this.propSignature = model.signature; this.propValue = JSON.stringify(model.value); this._draft = model.value.slice()
      this.setTabBarOverlay(true); this.setData({ visible: true, ticket: this.data.ticket + 1 }); this.render(model.columns); this.triggerEvent('open', {})
    },
    close(notify) {
      const wasOpen = this.data.visible; this.openScope = null; this.openContext = null; this._draft = null; this.renderSignature = ''
      this.setData({ visible: false, valid: false, ticket: this.data.ticket + 1, renderTicket: this.data.renderTicket + 1, renderers: [], windows: [], draftIndices: [], selectedText: '', error: '' })
      this.setTabBarOverlay(false)
      if (notify && wasOpen) this.triggerEvent('cancel', {})
    },
    cancel(event) { if (this.current(event, false)) this.close(true) },
    confirm(event) {
      if (!this.current(event) || !this.data.valid || !validIndices(this._draft, columnsOf(this.properties.range))) return
      const value = this._draft.slice(); this.close(false); this.triggerEvent('change', { value })
    },
    choose(event) {
      if (!this.current(event) || !this.data.valid) return
      const data = event.currentTarget.dataset, column = Number(data.column), index = Number(data.index), columns = columnsOf(this.properties.range), window = this.data.windows[column]
      if (!Number.isSafeInteger(column) || !Number.isSafeInteger(index) || !window || !window.rows.some(row => row.index === index) || index < 0 || index >= columns[column].length) return
      if (this._draft[column] === index) return
      const value = this._draft.slice(); value[column] = index; this._draft = value
      this.setData({ draftIndices: value.slice(), selectedText: this.labels(columns, value), error: '' }); this.triggerEvent('columnchange', { column, value: index })
    },
    pageGroup(event) {
      if (!this.current(event) || !this.data.valid) return
      const data = event.currentTarget.dataset, column = Number(data.column), direction = Number(data.direction), columns = columnsOf(this.properties.range), window = this.data.windows[column]
      if (!Number.isSafeInteger(column) || !window || ![-1, 1].includes(direction) || !window.paged) return
      const offset = Math.max(0, Math.min(window.offset + direction * WINDOW, Math.max(0, columns[column].length - WINDOW)))
      if (offset === window.offset) return
      const offsets = this.data.windows.map(item => item.offset); offsets[column] = offset; this.render(columns, offsets)
    },
    preventPageScroll() {}
  }
})
