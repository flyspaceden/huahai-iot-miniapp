const { chartLayout } = require('./layout')
const tokens = require('../../styles/tokens')

// 锦鲤指标曲线：自动读数连成线，手工读数画成圆点，绿色底是“优秀”区间，虚线是本鱼池的预警线。
// 画法照 components/hh-sparkline（canvas 2d），颜色取 styles/tokens.js。
const PADDING = { l: 36, r: 10, t: 10, b: 22 }
Component({
  properties: {
    series: { type: Array, value: [] },
    manualPoints: { type: Array, value: [] },
    bands: { type: Array, value: [] },
    alertLine: { type: Object, value: null },
  },
  data: { empty: true },
  observers: {
    'series, manualPoints, bands, alertLine'() { this.draw() },
  },
  lifetimes: { ready() { this.draw() } },
  methods: {
    draw() {
      const { series, manualPoints, bands, alertLine } = this.data
      // 是否“没有数据”按布局结果判断：读数全是无效值时也算空，显示提示文字（尺寸随意，只看有没有点）。
      const probe = chartLayout({ series, manualPoints, bands, alertLine, width: 100, height: 100, padding: PADDING })
      const empty = !probe || (!probe.line.length && !probe.dots.length)
      if (empty !== this.data.empty) this.setData({ empty })
      this.createSelectorQuery().select('#koi-chart').fields({ node: true, size: true }).exec(res => {
        const hit = res && res[0]
        if (!hit || !hit.node) return
        const canvas = hit.node, ctx = canvas.getContext('2d')
        const dpr = (wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : 2) || 2
        canvas.width = hit.width * dpr
        canvas.height = hit.height * dpr
        ctx.scale(dpr, dpr)
        ctx.clearRect(0, 0, hit.width, hit.height)
        // 没有读数时只显示“这段时间没有数据”，不画空坐标。
        if (empty) return
        const l = chartLayout({ series, manualPoints, bands, alertLine, width: hit.width, height: hit.height, padding: PADDING })
        if (!l) return
        const left = PADDING.l, right = hit.width - PADDING.r
        // 优秀区间
        if (l.bandRect) {
          // 与图例色块同一个令牌（--ok-weak），先画底，刻度线压在上面。
          ctx.fillStyle = tokens['ok-weak']
          ctx.fillRect(left, l.bandRect.y, right - left, l.bandRect.h)
        }
        // 横向刻度线和 y 轴数字
        ctx.font = '10px sans-serif'; ctx.fillStyle = tokens.muted; ctx.strokeStyle = tokens.line; ctx.lineWidth = 1
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle'
        for (const t of l.yTicks) {
          ctx.beginPath(); ctx.moveTo(left, t.y); ctx.lineTo(right, t.y); ctx.stroke()
          ctx.fillText(t.label, left - 4, t.y)
        }
        // x 轴时间：起点左对齐、中点居中、终点右对齐，避免出画布。
        ctx.textBaseline = 'top'
        l.xTicks.forEach((t, i) => {
          ctx.textAlign = i === 0 ? 'left' : i === l.xTicks.length - 1 ? 'right' : 'center'
          ctx.fillText(t.label, i === 0 ? left : i === l.xTicks.length - 1 ? right : t.x, hit.height - PADDING.b + 6)
        })
        // 预警线
        if (l.alertYs.length) {
          ctx.strokeStyle = tokens.warn; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4])
          for (const y of l.alertYs) { ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke() }
          ctx.setLineDash([])
        }
        // 自动读数曲线
        if (l.line.length) {
          ctx.strokeStyle = tokens.accent; ctx.lineWidth = 2; ctx.lineJoin = 'round'
          ctx.beginPath()
          l.line.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
          ctx.stroke()
          if (l.line.length === 1) { ctx.fillStyle = tokens.accent; ctx.beginPath(); ctx.arc(l.line[0].x, l.line[0].y, 3, 0, Math.PI * 2); ctx.fill() }
        }
        // 手工读数圆点
        ctx.fillStyle = tokens.info
        for (const p of l.dots) { ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill() }
      })
    },
  },
})
