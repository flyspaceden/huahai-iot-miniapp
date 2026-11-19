// 把数据点缩放进 width×height 的画布；留 pad 边距，y 轴向下。
// 阈值（一个数或一组数）参与取值范围，保证阈值线一定画在框内。
function scalePoints(points, width, height, threshold, pad) {
  pad = pad == null ? 4 : pad
  const vals = (points || []).filter(v => typeof v === 'number' && isFinite(v))
  const lines = (Array.isArray(threshold) ? threshold : [threshold]).filter(v => typeof v === 'number' && isFinite(v))
  if (!vals.length || width <= pad * 2 || height <= pad * 2) return { points: [], thresholdY: null, thresholdYs: [] }
  const all = vals.concat(lines)
  let min = Math.min(...all), max = Math.max(...all)
  if (max === min) { min -= 1; max += 1 }
  const w = width - pad * 2, h = height - pad * 2
  const y = v => pad + h - ((v - min) / (max - min)) * h
  const out = vals.map((v, i) => ({ x: vals.length === 1 ? width / 2 : pad + (i / (vals.length - 1)) * w, y: y(v) }))
  const ys = lines.map(y)
  return { points: out, thresholdY: ys.length ? ys[0] : null, thresholdYs: ys }
}
module.exports = { scalePoints }
