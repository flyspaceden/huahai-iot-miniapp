// AI 水质分析：读取塘口分析结果并换成页面可直接显示的结构。数值文字一律用接口给的 *_text，不在这里取整。
const DASH = '—'
const LEVELS = { LOW: ['低', 'is-low'], MEDIUM: ['中', 'is-medium'], HIGH: ['高', 'is-high'] }
const LIMITATION = '由水温、pH、溶氧推算，不是探头实测。倒藻、连续阴雨、刚换水时误差会变大；用药、换水前请以化验为准。AI 分析结果不触发预警。'
const GRADES = { ROUGH: '粗估', FIRM: '较准' }

function read(f, unitId) {
  return f.api.get('/units/' + encodeURIComponent(unitId) + '/water-analysis')
}

const text = value => typeof value === 'string' ? value : ''
const two = n => (n < 10 ? '0' : '') + n

// 今天的分析只显示时分；不是本机今天的再带上月日。now 可传入，便于测试。
function analyzedText(at, now = new Date()) {
  const date = new Date(at)
  if (!at || Number.isNaN(date.getTime())) return ''
  const today = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
  return (today ? '' : two(date.getMonth() + 1) + '-' + two(date.getDate()) + ' ') + two(date.getHours()) + ':' + two(date.getMinutes()) + ' 分析'
}

function analysisView(raw, now) {
  if (!raw || typeof raw !== 'object' || (raw.status !== 'OK' && raw.status !== 'NO_DATA') || !Array.isArray(raw.items) || !raw.items.length) return null
  const ok = raw.status === 'OK', items = raw.items.filter(item => item && typeof item === 'object')
  const find = key => items.find(item => item.key === key)
  const value = item => ok && text(item.value_text) ? item.value_text : ''
  const withUnit = item => value(item) ? value(item) + (text(item.unit) ? ' ' + item.unit : '') : DASH
  const range = item => value(item) && text(item.low_text) && text(item.high_text) ? item.low_text + '–' + item.high_text : ''
  const level = ok && LEVELS[raw.level] || ['', '']
  const cells = ['tan', 'no2'].map(find).filter(Boolean).map(item => ({
    key: item.key, label: text(item.label), valueText: value(item) || DASH, unit: text(item.unit),
    note: range(item) ? '范围 ' + range(item) : '暂无分析'
  }))
  const rows = ['nh3', 'tan_limit'].map(find).filter(Boolean).map(item => ({
    label: text(item.label),
    text: withUnit(item) + (value(item) && text(item.extra_text) ? '（' + item.extra_text + '）' : '')
  }))
  const table = items.map(item => ({
    label: text(item.label), valueText: withUnit(item),
    rangeText: range(item) ? range(item) + (text(item.unit) ? ' ' + item.unit : '') : '',
    gradeText: GRADES[item.grade] || ''
  }))
  table.push({ label: '有毒氨占比', valueText: ok && text(raw.fraction_text) ? raw.fraction_text : DASH, rangeText: '', gradeText: '较准' })
  return {
    ok, levelText: level[0], levelClass: level[1], cells, rows,
    conclusion: ok ? text(raw.conclusion) : '', advice: ok ? text(raw.advice) : '',
    analyzedText: analyzedText(raw.analyzed_at, now),
    detail: {
      table,
      inputs: (Array.isArray(raw.inputs) ? raw.inputs : []).filter(item => item && typeof item === 'object').map(item => ({ label: text(item.label), text: text(item.value_text) || DASH })),
      limitation: text(raw.limitation) || LIMITATION
    }
  }
}

module.exports = { read, analysisView }
