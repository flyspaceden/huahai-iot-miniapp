// 保险“报告”页的显示数据：GET /insurer/ai-reports 的结果 → 每个基地一组，组里“月度 / 季度 / 年度”三个小标题。
const SECTIONS = [['MONTH', '月度'], ['QUARTER', '季度'], ['YEAR', '年度']]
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

function rowView(row) {
  return { reportId: String(row.report_id), periodLabel: text(row.period_label) || text(row.title), meta: metaText(row) }
}

function reportsView(raw) {
  const items = raw && Array.isArray(raw.items) ? raw.items : []
  const groups = items.map(item => ({
    key: String(item.station_id || ''),
    title: text(item.station_name) || '基地',
    sub: text(item.organization_name),
    sections: SECTIONS.map(([kind, name]) => {
      const rows = (Array.isArray(item[kind]) ? item[kind] : []).filter(row => row && row.report_id).map(rowView)
      return { kind, name, rows, empty: rows.length ? '' : '还没有报告' }
    }),
    upcoming: upcomingText(item.upcoming),
  }))
  return { groups, empty: groups.length ? '' : EMPTY }
}

module.exports = { reportsView, upcomingText, EMPTY }
