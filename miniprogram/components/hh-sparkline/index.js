const { scalePoints } = require('./scale')
const tokens = require('../../styles/tokens')
Component({
  properties: {
    points: { type: Array, value: [], observer() { this.draw() } },
    threshold: { type: Number, value: null, observer() { this.draw() } },
    // 多条提醒线（预警 / 严重的上下限），与 threshold 合并画虚线。
    thresholds: { type: Array, value: [], observer() { this.draw() } },
  },
  lifetimes: { ready() { this.draw() } },
  methods: {
    draw() {
      this.createSelectorQuery().select('#hh-spark').fields({ node: true, size: true }).exec(res => {
        const hit = res && res[0]
        if (!hit || !hit.node) return
        const canvas = hit.node, ctx = canvas.getContext('2d')
        const dpr = (wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : 2) || 2
        canvas.width = hit.width * dpr
        canvas.height = hit.height * dpr
        ctx.scale(dpr, dpr)
        ctx.clearRect(0, 0, hit.width, hit.height)
        const lines = (this.data.thresholds || []).concat(typeof this.data.threshold === 'number' ? [this.data.threshold] : [])
        const { points, thresholdYs } = scalePoints(this.data.points, hit.width, hit.height, lines)
        if (thresholdYs.length) {
          ctx.strokeStyle = tokens.crit; ctx.lineWidth = 1; ctx.setLineDash([4, 3])
          for (const ty of thresholdYs) { ctx.beginPath(); ctx.moveTo(0, ty); ctx.lineTo(hit.width, ty); ctx.stroke() }
          ctx.setLineDash([])
        }
        if (!points.length) return
        ctx.strokeStyle = tokens.accent; ctx.lineWidth = 2; ctx.lineJoin = 'round'
        ctx.beginPath()
        points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
        ctx.stroke()
      })
    },
  },
})
