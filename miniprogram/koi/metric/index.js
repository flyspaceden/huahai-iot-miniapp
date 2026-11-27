// 锦鲤指标详情：当前值和档位、1/3/7/30 天曲线（优秀区间 + 预警线）、当天分析、关联指标、说明文字，
// 底部“改预警线”（能配预警且是已接入探头时）和“去填数”（手工可填的指标）。
// 参数：unit_id、key。每次读取记下账号/公司快照和序号，连点时间按钮时只采用最后一次请求的结果。
const f = require('../../services/farm')
const koi = require('../../services/koi')
const alerts = require('../../services/alerts')
const { displayError } = require('../../services/labels')
const { timeText } = require('../../components/koi-chart/layout')

const RANGES = [{ key: '1d', label: '最近一天' }, { key: '3d', label: '最近三天' }, { key: '7d', label: '最近七天' }, { key: '30d', label: '最近一个月' }]
const finite = v => typeof v === 'number' && Number.isFinite(v)
// 日变化指标的“最近一天”没有曲线（每天一个点），默认看最近七天
const SWING_KEYS = ['temp_swing', 'ph_swing']

// 区间写成“8 以上 / 8 以下 / 6–8”；上下界相同时只写一个数（如余氯优秀“0”）。
function span(b) {
  if (finite(b.low) && finite(b.high)) return b.low === b.high ? String(b.low) : b.low + '–' + b.high
  if (finite(b.low)) return b.low + ' 以上'
  if (finite(b.high)) return b.high + ' 以下'
  return ''
}
// 建议范围一行字：优秀、正常写“档位：范围”，危险写“低于 x 危险 / 高于 x 危险”；“注意”档省略。
function bandsText(bands) {
  const list = (Array.isArray(bands) ? bands : []).filter(Boolean), parts = []
  for (const level of ['GREAT', 'OK']) {
    const spans = list.filter(b => b.level === level).map(span).filter(Boolean)
    if (spans.length) parts.push(koi.levelView(level).text + '：' + spans.join('、'))
  }
  for (const b of list.filter(b => b.level === 'DANGER')) {
    if (finite(b.high) && !finite(b.low)) parts.push('低于 ' + b.high + ' 危险')
    else if (finite(b.low) && !finite(b.high)) parts.push('高于 ' + b.low + ' 危险')
    else if (span(b)) parts.push(span(b) + ' 危险')
  }
  return parts.join(' · ')
}

// 当天分析的数字按当前值的小数位显示；当前值没有文字时最多两位小数。
function formatter(current) {
  const text = current && current.value_text !== undefined && current.value_text !== null ? String(current.value_text) : ''
  const m = /^-?\d+(?:\.(\d+))?$/.exec(text)
  const digits = m ? (m[1] || '').length : null
  return v => digits === null ? String(Number(v.toFixed(2))) : v.toFixed(digits)
}
function statsView(s, current, unit) {
  if (!s) return []
  const fmt = formatter(current)
  const num = v => finite(v) ? fmt(v) : '—'
  // 差值：四舍五入后为 0 写“持平”，没有对比值写“—”。
  const delta = v => {
    if (!finite(v)) return { value: '—', unit: '' }
    const text = fmt(Math.abs(v))
    if (Number(text) === 0) return { value: '持平', unit: '' }
    return { value: (v > 0 ? '上升 ' : '下降 ') + text, unit }
  }
  const min = s.min || {}, max = s.max || {}
  const cells = [
    { label: '最低值（' + (timeText(min.t) || '—') + '）', value: num(min.v), unit },
    { label: '最高值（' + (timeText(max.t) || '—') + '）', value: num(max.v), unit },
    { label: '当天均值', value: num(s.mean), unit },
    { label: '当天最大差值', value: num(s.spread), unit },
    { label: '比上一小时', ...delta(s.vs_prev_hour) },
    { label: '比昨天同一时刻', ...delta(s.vs_yesterday) },
  ]
  if (finite(s.vs_last_week)) cells.push({ label: '比上周同一天', ...delta(s.vs_last_week) })
  return cells.map(c => ({ ...c, unit: c.value === '—' ? '' : c.unit }))
}

function detailView(res = {}) {
  const indicator = res.indicator || {}, current = res.current || {}
  const tile = koi.tileView(current), unit = indicator.unit || current.unit || ''
  const line = res.alert_line || null
  const target = res.alert_target || null
  return {
    name: indicator.name || current.name || '',
    unit,
    valueText: tile.valueText,
    levelText: tile.pillText,
    levelTone: tile.tone,
    sourceHint: tile.hint,
    rangeText: bandsText(res.bands),
    updatedText: current.observed_at ? timeText(current.observed_at, 'datetime') + ' 更新' : '',
    series: Array.isArray(res.series) ? res.series : [],
    // 探头来源切换期间后端给 series_notice（取不到曲线的原因），曲线区改显示这句提示；null/缺字段时照旧画曲线。
    seriesNotice: typeof res.series_notice === 'string' ? res.series_notice.trim() : '',
    manualPoints: Array.isArray(res.manual_points) ? res.manual_points : [],
    bands: Array.isArray(res.bands) ? res.bands : [],
    alertLine: line,
    hasGreat: (res.bands || []).some(b => b && b.level === 'GREAT'),
    hasAlertLine: !!line && (finite(line.low) || finite(line.high)),
    stats: statsView(res.day_stats, current, unit),
    related: (res.related || []).map(koi.tileView),
    texts: [['指标介绍', 'intro'], ['对锦鲤的影响', 'effect'], ['偏高或偏低了怎么办', 'action']]
      .map(([title, k]) => ({ title, body: (res.texts && res.texts[k]) || '' })).filter(t => t.body),
    showAlertButton: res.can_configure_alert === true && !!(target && target.channel_id),
    // 有提交权限（接口 can_submit_manual，缺字段按 false）且该指标能手工填，才显示“去填数”。
    showManualButton: res.can_submit_manual === true && (current.manual_allowed === true || indicator.kind === 'MANUAL'),
  }
}

Page({
  data: {
    key: '', unitId: '', range: '1d', ranges: RANGES, loading: false, error: '', loaded: false,
    name: '', unit: '', valueText: '—', levelText: '', levelTone: 'muted', sourceHint: '', rangeText: '', updatedText: '',
    series: [], seriesNotice: '', manualPoints: [], bands: [], alertLine: null, hasGreat: false, hasAlertLine: false,
    stats: [], related: [], texts: [], showAlertButton: false, showManualButton: false,
  },
  onLoad(options = {}) {
    this.unitId = options.unit_id || ''
    this.key = options.key || ''
    this.range = SWING_KEYS.includes(this.key) ? '7d' : '1d'
  },
  onShow() {
    if (!f.requireCompany(this)) return
    return this.reload()
  },
  onHide() { this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.sequence = (this.sequence || 0) + 1 },
  async reload() {
    if (!this.unitId || !this.key) { this.setData({ error: '缺少鱼池或指标，请从鱼池首页进入' }); return }
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => sequence === this.sequence && f.session.matches(scope)
    const unitId = this.unitId, key = this.key, range = this.range
    this.setData({ loading: true, error: '', key, unitId, range })
    try {
      const res = await koi.api.indicator(f, unitId, key, range)
      if (!active()) return
      const view = detailView(res)
      this.alertTarget = res.alert_target || null
      this.setData({ ...view, loaded: true })
      const unit = (f.session.load('bootstrap', {}).units || []).find(u => u.unit_id === unitId)
      wx.setNavigationBarTitle({ title: [unit && unit.name, view.name].filter(Boolean).join(' · ') || '指标详情' })
    } catch (error) {
      if (!active()) return
      this.setData({ error: displayError(error) })
      // 登录失效等情况交给统一的错误处理（会回登录页）。
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
  pickRange(e) {
    const range = e.currentTarget.dataset.range
    if (!RANGES.some(r => r.key === range) || (range === this.range && !this.data.error)) return
    this.range = range
    return this.reload()
  },
  openRelated(e) {
    const key = e.currentTarget.dataset.key
    if (!key || key === this.key) return
    this.key = key
    // 新指标结果回来前，先收起上一个指标的“改预警线 / 去填数”，免得点到旧探头。
    this.alertTarget = null
    this.setData({ showAlertButton: false, showManualButton: false })
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    return this.reload()
  },
  openAlert() {
    const t = this.alertTarget
    if (!this.data.showAlertButton || !t) return
    alerts.openMonitor(f, { unit_id: this.unitId, gateway_id: t.gateway_id, channel_id: t.channel_id })
  },
  openManual() {
    if (!this.data.showManualButton) return
    f.route('/koi/manual/index' + f.query({ unit_id: this.unitId, key: this.key }))
  },
  retry() { return this.reload() },
})
