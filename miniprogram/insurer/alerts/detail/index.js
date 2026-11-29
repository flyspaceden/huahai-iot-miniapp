// 保险预警详情：只靠 unit_id 和 alert_id 两个参数就能独立打开（微信提醒点开也进这里）。
// 只读：没有认领、处理、备注按钮，不显示处理过程和接收人；曲线不画阈值线。
const s = require('../../shared')
const view = require('../view')
const enc = encodeURIComponent

Page({
  ...s.define({ unitId: '', alertId: '', alert: null, points: [] }, async function (ctx) {
    const { unitId, alertId } = this.data
    if (!unitId || !alertId) { ctx.set({ alert: null, points: [], error: '找不到这条预警。' }); return }
    const result = await ctx.api.get('/units/' + enc(unitId) + '/alerts/' + enc(alertId))
    const detail = view.detailView(result || {})
    ctx.set({ alert: detail, points: detail.points })
  }),
  onLoad(options) {
    this.setData({ unitId: options && options.unit_id ? String(options.unit_id) : '', alertId: options && options.alert_id ? String(options.alert_id) : '' })
  },
})
