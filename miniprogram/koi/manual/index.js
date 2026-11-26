// 锦鲤手工填数：试剂盒测完填 KH、GH、余氯、氨氮、亚硝酸盐、硝酸盐，保存后显示档位，余氯有读数时立即弹窗提醒；
// 下面列当前指标最近 10 条记录，自己录的或有预警配置权限的人可以作废（二次确认）。
// 参数：unit_id，可选 key 预选指标。
// 同一笔保存失败后重试沿用同一个 command_id（后端据此去重）；改了指标、数值或时间就换新的。
const f = require('../../services/farm')
const koi = require('../../services/koi')
const { displayError } = require('../../services/labels')
const { timeText } = require('../../components/koi-chart/layout')

const INDICATORS = [
  { key: 'kh', name: 'KH 碱度' }, { key: 'gh', name: 'GH 硬度' }, { key: 'chlorine', name: '余氯' },
  { key: 'tan', name: '氨氮' }, { key: 'nitrite', name: '亚硝酸盐' }, { key: 'nitrate', name: '硝酸盐' },
]
const UNIT = 'mg/L'
const LIMIT = 10
const VALUE_ERROR = '请填一个不小于 0 的数'
const nameOf = key => (INDICATORS.find(i => i.key === key) || {}).name || key || ''

// 只收不小于 0 的普通小数写法（如 120、0.05、.5），其余一律拦下。
function parseValue(text) {
  const raw = String(text === undefined || text === null ? '' : text).trim()
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(raw)) return null
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : null
}

// 鱼池所在基地的时区，读不到按北京时间。
function unitInfo(unitId) {
  const unit = (f.session.load('bootstrap', {}).units || []).find(u => u.unit_id === unitId)
  return { zone: (unit && unit.business_timezone) || 'Asia/Shanghai', unitName: (unit && unit.name) || '' }
}

Page({
  data: {
    unitId: '', key: 'kh', indicators: INDICATORS, unit: UNIT, value: '', measuredAt: '', timeZone: 'Asia/Shanghai',
    saving: false, error: '', result: null,
    records: [], listLoading: false, listError: '', listLoaded: false, voidingId: '',
  },
  onLoad(options = {}) {
    this.unitId = options.unit_id || ''
    this.key = INDICATORS.some(i => i.key === options.key) ? options.key : 'kh'
    this.commandId = null
    this.commandBody = ''
    this.voidCommands = {}
    this.measuredAt = new Date().toISOString()
    this.timePicked = false
  },
  onShow() {
    if (!f.requireCompany(this)) return
    // 测量时间默认“现在”：没自己挑过时间、也没有待重试的保存时，回到页面就刷新成现在（页面放在后台久了不会停在旧时间）；
    // 有待重试的保存时不动，免得换时间后重试换了 command_id、后端记成两笔。
    if (!this.timePicked && !this.commandId && !this.data.saving) this.measuredAt = new Date().toISOString()
    const { zone, unitName } = unitInfo(this.unitId)
    this.setData({ unitId: this.unitId, key: this.key, measuredAt: this.measuredAt, timeZone: zone })
    wx.setNavigationBarTitle({ title: unitName ? unitName + ' · 手工测试' : '手工测试' })
    if (!this.unitId) { this.setData({ error: '缺少鱼池，请从鱼池首页进入' }); return }
    return this.loadList()
  },
  onHide() { this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.sequence = (this.sequence || 0) + 1; this.unloaded = true },

  // 最近记录：记下账号/公司快照和序号，切指标连点时只采用最后一次请求的结果。
  async loadList() {
    if (!this.unitId) return
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => sequence === this.sequence && f.session.matches(scope)
    this.setData({ listLoading: true, listError: '' })
    try {
      const res = await koi.api.manualList(f, this.unitId, this.key, LIMIT)
      if (!active()) return
      this.setData({ records: f.items(res).slice(0, LIMIT).map(item => this.recordView(item)), listLoaded: true })
    } catch (error) {
      if (!active()) return
      this.setData({ listError: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      if (active()) this.setData({ listLoading: false })
    }
  },
  // 作废按钮：以后端给的 can_void 为准；旧后端没有这个字段时，按有预警配置权限或本人录的（有 recorded_by 比用户编号，
  // 否则比姓名）判断，最终以后端 403 为准。
  recordView(item = {}) {
    const level = koi.levelView(item.level)
    const scope = f.session.snapshot(), user = scope.user || {}
    const mine = item.recorded_by ? item.recorded_by === scope.userId : !!item.recorded_by_name && item.recorded_by_name === user.display_name
    const canConfigure = !!f.permissions()['iot.alerts.configure']
    const allowed = typeof item.can_void === 'boolean' ? item.can_void === true : (canConfigure || mine)
    return {
      id: item.reading_id || '',
      name: nameOf(item.indicator),
      valueText: item.value === undefined || item.value === null ? '—' : String(item.value),
      levelText: level.text, tone: level.tone,
      timeText: timeText(item.measured_at, 'datetime') || '',
      who: item.recorded_by_name || '',
      voided: item.voided === true,
      canVoid: item.voided !== true && !!item.reading_id && allowed,
    }
  },

  pickIndicator(e) {
    const key = e.currentTarget.dataset.key
    if (this.data.saving || !INDICATORS.some(i => i.key === key) || key === this.key) return
    this.key = key
    this.setData({ key, result: null, error: '', records: [], listLoaded: false })
    return this.loadList()
  },
  valueInput(e) { this.setData({ value: e.detail.value, error: '' }) },
  timeChange(e) { this.timePicked = true; this.measuredAt = e.detail.value; this.setData({ measuredAt: e.detail.value }) },

  async save() {
    if (this.data.saving) return
    if (!this.unitId) { this.setData({ error: '缺少鱼池，请从鱼池首页进入' }); return }
    const value = parseValue(this.data.value)
    if (value === null) { this.setData({ error: VALUE_ERROR }); return }
    const indicator = this.key, measuredAt = this.measuredAt || new Date().toISOString()
    // 同一笔（指标 + 数值 + 时间不变）重试沿用 command_id；内容变了换新的，免得后端当成同一笔。
    const fingerprint = [indicator, value, measuredAt].join('|')
    if (!this.commandId || this.commandBody !== fingerprint) { this.commandId = f.uuid(); this.commandBody = fingerprint }
    const body = { command_id: this.commandId, indicator, value, measured_at: measuredAt }
    const scope = f.session.snapshot()
    const active = () => !this.unloaded && f.session.matches(scope)
    this.setData({ saving: true, error: '', result: null })
    try {
      const res = (await koi.api.submitManual(f, this.unitId, body)) || {}
      if (!active()) return
      this.commandId = null; this.commandBody = ''
      const level = koi.levelView(res.level)
      this.measuredAt = new Date().toISOString()
      this.timePicked = false
      this.setData({
        value: '', measuredAt: this.measuredAt,
        result: { name: nameOf(indicator), valueText: String(res.value !== undefined && res.value !== null ? res.value : value), unit: UNIT, levelText: level.text || '不评级', tone: level.tone },
      })
      // 余氯有读数时后端给 warning：立即弹窗，只有“知道了”。
      if (typeof res.warning === 'string' && res.warning) wx.showModal({ title: '余氯提醒', content: res.warning, showCancel: false, confirmText: '知道了' })
      else wx.showToast({ title: '已保存', icon: 'success' })
      if (indicator === this.key) this.loadList()
    } catch (error) {
      if (!active()) return
      f.error(this, error)
    } finally {
      if (active()) this.setData({ saving: false })
    }
  },

  voidReading(e) {
    const id = e.currentTarget.dataset.id
    const row = this.data.records.find(r => r.id === id)
    if (!row || !row.canVoid || this.data.voidingId) return
    return new Promise(resolve => {
      wx.showModal({
        title: '作废这条记录？',
        content: row.name + ' ' + row.valueText + ' ' + UNIT + (row.timeText ? '（' + row.timeText + '）' : '') + '，作废后不再参与评级和曲线。',
        confirmText: '作废', cancelText: '不作废',
        success: r => { if (r && r.confirm) resolve(this.doVoid(id)); else resolve() },
        fail: () => resolve(),
      })
    })
  },
  async doVoid(id) {
    if (this.data.voidingId) return
    // 同一条记录重试作废沿用同一个 command_id。
    const commandId = this.voidCommands[id] || (this.voidCommands[id] = f.uuid())
    const scope = f.session.snapshot()
    const active = () => !this.unloaded && f.session.matches(scope)
    this.setData({ voidingId: id, listError: '' })
    try {
      await koi.api.voidManual(f, id, commandId)
      if (!active()) return
      delete this.voidCommands[id]
      wx.showToast({ title: '已作废', icon: 'success' })
      this.loadList()
    } catch (error) {
      if (!active()) return
      this.setData({ listError: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      if (active()) this.setData({ voidingId: '' })
    }
  },
  retryList() { return this.loadList() },
})
