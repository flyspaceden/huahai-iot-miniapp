function pad(n) { return n < 10 ? '0' + n : '' + n }

function formatDayKey(date = new Date()) {
  const d = typeof date === 'number' ? new Date(date) : date
  const y = d.getFullYear()
  const m = pad(d.getMonth() + 1)
  const day = pad(d.getDate())
  return `${y}-${m}-${day}`
}

function formatDisplayDay(dayKey) {
  if (!dayKey || typeof dayKey !== 'string') return dayKey || ''
  const parts = dayKey.split('-')
  if (parts.length !== 3) return dayKey
  const [y, m, d] = parts
  return `${y}年${m}月${d}日`
}

function formatTimeHM(dateOrTs) {
  const d = typeof dateOrTs === 'number' ? new Date(dateOrTs) : dateOrTs
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return ''
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function nowTs() { return Date.now() }

module.exports = {
  formatDayKey,
  formatDisplayDay,
  formatTimeHM,
  nowTs
}
