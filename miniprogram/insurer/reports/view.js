// 保险“报告”页的显示数据：GET /insurer/ai-reports 的结果 → 每个基地一组，组里月度 / 季度 / 年度的报告排在一起，新的在前。
const KINDS = [{ value: 'MONTH', label: '月度' }, { value: 'QUARTER', label: '季度' }, { value: 'YEAR', label: '年度' }]
// 每个基地先露这么多份
const SHOWN = 3
const UNITS = { MONTH: '个月', QUARTER: '个季度', YEAR: '年' }
const EMPTY = '还没有 AI 分析报告。每期结束后的第二天早上 6 点自动生成。'
const text = value => typeof value === 'string' ? value.trim() : ''

// 'YYYY-MM-DD' → [年, 月, 日]（数字）；格式不对返回 null。
function ymd(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text(value))
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}
const md = value => { const d = ymd(value); return d ? d[1] + '-' + d[2] : '' }

// 没到时间的一期：“第 2 个月（12-17 至 1-16）还没到时间，1 月 17 日早上 6 点后可以看”
function upcomingText(upcoming) {
  if (!upcoming || typeof upcoming !== 'object') return ''
  const on = ymd(upcoming.available_on), index = Number(upcoming.index)
  if (!on || !Number.isInteger(index) || index < 1) return ''
  const range = md(upcoming.period_start) && md(upcoming.period_end) ? '（' + md(upcoming.period_start) + ' 至 ' + md(upcoming.period_end) + '）' : ''
  return '第 ' + index + ' ' + (UNITS[upcoming.kind] || UNITS.MONTH) + range + '还没到时间，' + on[1] + ' 月 ' + on[2] + ' 日早上 6 点后可以看'
}

// 一行报告下面的小字：编号 · 第 N 版（只在重新生成过时写） · 生成时间
function metaText(row) {
  const parts = []
  if (text(row.report_no)) parts.push('编号 ' + text(row.report_no))
  const version = Number(row.version)
  if (Number.isInteger(version) && version > 1) parts.push('第 ' + version + ' 版')
  const at = beijing(row.generated_at)
  if (at) parts.push(at + ' 生成')
  return parts.join(' · ')
}

// 带时区的时间 → 北京时间 'YYYY-MM-DD HH:MM'（后端时区可能是 UTC，不能直接截字符串）；解析不了返回 ''。
// 做法照 services/alerts.js 的 clock。
const pad = n => String(n).padStart(2, '0')
function beijing(value) {
  const t = Date.parse(text(value))
  if (!Number.isFinite(t)) return ''
  const d = new Date(t + 8 * 3600000)
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes())
}

function rowView(report) {
  return { reportId: String(report.report_id), kindText: KINDS.find(item => item.value === report.kind).label, periodLabel: text(report.period_label) || text(report.title), meta: metaText(report) }
}

// 一份报告跨两年时两年都能筛到；期间写在 period_label 里（2026-11-17 至 2026-12-16…），读不出就按生成时间
function reportOf(row, kind) {
  const days = text(row.period_label).match(/\d{4}-\d{2}-\d{2}/g) || [beijing(row.generated_at).slice(0, 10)].filter(Boolean)
  return { ...row, kind, end: days[days.length - 1] || '', years: Array.from(new Set(days.map(day => day.slice(0, 4)))) }
}
const matches = (report, { kind, year } = {}) => (!kind || report.kind === kind) && (!year || report.years.includes(year))

// 接口给几组就是几组（同一基地万一分成几组也不合并），key 带上序号免得重复
function reportGroups(raw) {
  const items = raw && Array.isArray(raw.items) ? raw.items : [], seen = {}
  return items.map(item => {
    const id = String(item.station_id || '')
    seen[id] = (seen[id] || 0) + 1
    return {
      key: seen[id] > 1 ? id + '#' + seen[id] : id,
      title: text(item.station_name) || '基地', sub: text(item.organization_name), upcoming: upcomingText(item.upcoming),
      reports: KINDS.flatMap(({ value }) => (Array.isArray(item[value]) ? item[value] : []).filter(row => row && row.report_id).map(row => reportOf(row, value)))
        .sort((a, b) => a.end < b.end ? 1 : a.end > b.end ? -1 : 0),
    }
  })
}
function groupView(group, values, expanded) {
  const found = group.reports.filter(report => matches(report, values))
  return {
    key: group.key, title: group.title, sub: group.sub, upcoming: group.upcoming, expanded: !!expanded,
    rows: (expanded ? found : found.slice(0, SHOWN)).map(rowView), empty: found.length ? '' : '还没有报告', total: found.length > SHOWN ? found.length : 0,
  }
}

module.exports = { KINDS, reportGroups, groupView, matches, upcomingText, EMPTY }
