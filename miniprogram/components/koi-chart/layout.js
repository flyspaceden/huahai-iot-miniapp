// 锦鲤指标曲线的布局换算（纯函数，不碰画布）：把读数、优秀区间、预警线换成画布坐标。
// 时间一律按北京时间显示，与看板摘要时间（services/koi.js）口径一致。
const DAY = 86400000
const pad = n => String(n).padStart(2, '0')
const beijing = ms => new Date(ms + 8 * 3600 * 1000)
const finite = v => typeof v === 'number' && Number.isFinite(v)

// 时间显示：HH:mm / MM/DD / MM/DD HH:mm；时间读不出返回空串。
function timeText(value, format = 'time') {
  const ms = typeof value === 'number' ? value : Date.parse(value || '')
  if (!Number.isFinite(ms)) return ''
  const d = beijing(ms), hm = pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()), md = pad(d.getUTCMonth() + 1) + '/' + pad(d.getUTCDate())
  return format === 'date' ? md : format === 'datetime' ? md + ' ' + hm : hm
}

// 读数值只认数字或非空的数字字符串；null、空串、非数字一律丢掉（Number(null) 是 0，不能直接转）。
function numeric(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '') { const n = Number(v); return Number.isFinite(n) ? n : null }
  return null
}
// 读数点整理成 {ms, v}，丢掉时间或数值不合法的，按时间排好。
function clean(points) {
  return (Array.isArray(points) ? points : [])
    .map(p => ({ ms: Date.parse(p && p.t), v: p ? numeric(p.v) : null }))
    .filter(p => Number.isFinite(p.ms) && finite(p.v))
    .sort((a, b) => a.ms - b.ms)
}

// 刻度步长取 1/2/5×10^n。
function niceStep(raw) {
  if (!(raw > 0)) return 1
  const p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p
}
const decimalsOf = step => Math.max(0, -Math.floor(Math.log10(step) + 1e-9))

function chartLayout({ series, manualPoints, bands, alertLine, width, height, padding } = {}) {
  const line = clean(series), dots = clean(manualPoints)
  const great = (Array.isArray(bands) ? bands : []).find(b => b && b.level === 'GREAT') || null
  const alerts = alertLine ? [alertLine.low, alertLine.high].filter(finite) : []
  // y 轴要包住：数据、优秀区间有限的边、预警线。
  const values = line.concat(dots).map(p => p.v)
    .concat(great ? [great.low, great.high].filter(finite) : [])
    .concat(alerts)
  if (!values.length) return null
  let lo = Math.min(...values), hi = Math.max(...values)
  const room = hi > lo ? (hi - lo) * 0.1 : Math.abs(hi) * 0.1 || 1
  const yMin = lo - room, yMax = hi + room
  const P = { l: 0, r: 0, t: 0, b: 0, ...(padding || {}) }
  const left = P.l, right = width - P.r, top = P.t, bottom = height - P.b
  const Y = v => bottom - ((v - yMin) / (yMax - yMin)) * (bottom - top)

  // x 轴按数据实际的时间跨度；只有一个时刻时放在正中。
  const times = line.concat(dots).map(p => p.ms)
  const tMin = times.length ? Math.min(...times) : 0, tMax = times.length ? Math.max(...times) : 0
  const X = ms => tMax > tMin ? left + ((ms - tMin) / (tMax - tMin)) * (right - left) : (left + right) / 2
  const xTicks = []
  if (times.length) {
    const format = tMax - tMin <= DAY ? 'time' : 'date'
    for (const ms of [tMin, (tMin + tMax) / 2, tMax]) xTicks.push({ x: X(ms), label: timeText(ms, format) })
  }

  // “优秀”区间只取落在图内的部分；一边不封顶时延到图边。
  let bandRect = null
  if (great) {
    const bLow = Math.max(finite(great.low) ? great.low : yMin, yMin), bHigh = Math.min(finite(great.high) ? great.high : yMax, yMax)
    if (bHigh > bLow) bandRect = { y: Y(bHigh), h: Y(bLow) - Y(bHigh) }
  }

  const step = niceStep((yMax - yMin) / 4), digits = decimalsOf(step), yTicks = []
  for (let v = Math.ceil(yMin / step) * step; v <= yMax + step * 1e-9; v += step) {
    const value = Number(v.toFixed(digits))
    yTicks.push({ y: Y(value), label: value.toFixed(digits) })
  }

  return {
    yMin, yMax,
    line: line.map(p => ({ x: X(p.ms), y: Y(p.v) })),
    dots: dots.map(p => ({ x: X(p.ms), y: Y(p.v) })),
    bandRect,
    alertYs: alerts.map(Y),
    yTicks, xTicks,
  }
}

module.exports = { chartLayout, timeText }
