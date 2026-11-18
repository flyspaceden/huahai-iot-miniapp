const { scalePoints } = require('./scale')
Component({
  properties: {
    points: { type: Array, value: [], observer() { this.draw() } },
    threshold: { type: Number, value: null, observer() { this.draw() } },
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
        const th = typeof this.data.threshold === 'number' ? this.data.threshold : undefined
        const { points, thresholdY } = scalePoints(this.data.points, hit.width, hit.height, th)
        if (thresholdY != null) {
          ctx.strokeStyle = '#D3261C'; ctx.lineWidth = 1; ctx.setLineDash([4, 3])
          ctx.beginPath(); ctx.moveTo(0, thresholdY); ctx.lineTo(hit.width, thresholdY); ctx.stroke(); ctx.setLineDash([])
        }
        if (!points.length) return
        ctx.strokeStyle = '#0E8586'; ctx.lineWidth = 2; ctx.lineJoin = 'round'
        ctx.beginPath()
        points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
        ctx.stroke()
      })
    },
  },
})
