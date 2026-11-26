// 锦鲤“我的鱼”加参赛记录：比赛名（必填）、年份（必选，今年往前 30 年，默认今年）、组别（选填）、名次（必填）。成功后返回详情。
// 参数：fish_id。同一笔保存失败后重试沿用同一个 command_id；改了内容就换新的，成功后清空。
const f = require('../../../services/farm')
const fish = require('../../../services/koi-fish')
const { displayError } = require('../../../services/labels')

const YEAR_SPAN = 30
const LIMITS = { show_name: 60, class_name: 40, placing: 40 }
function yearChoices() {
  const now = new Date().getFullYear(), list = []
  for (let i = 0; i < YEAR_SPAN; i++) list.push({ value: now - i, label: (now - i) + ' 年' })
  return list
}
const text = v => String(v === undefined || v === null ? '' : v).trim()

Page({
  data: { fishId: '', years: yearChoices(), yearIndex: 0, showName: '', className: '', placing: '', error: '', saving: false },
  onLoad(options = {}) {
    this.fishId = options.fish_id || ''
    this.commandId = null
    this.commandBody = ''
  },
  onShow() {
    if (!f.requireCompany(this)) return
    this.setData({ fishId: this.fishId })
    if (!this.fishId) this.setData({ error: '缺少鱼档案，请从鱼档案页进入' })
  },
  onUnload() { this.unloaded = true },

  nameInput(e) { this.setData({ showName: e.detail.value, error: '' }) },
  classInput(e) { this.setData({ className: e.detail.value, error: '' }) },
  placingInput(e) { this.setData({ placing: e.detail.value, error: '' }) },
  yearChange(e) { this.setData({ yearIndex: Number(e.detail.value), error: '' }) },

  formBody() {
    const d = this.data, showName = text(d.showName), className = text(d.className), placing = text(d.placing)
    const year = d.years[d.yearIndex]
    if (!showName) { this.setData({ error: '请填比赛名' }); return null }
    if (showName.length > LIMITS.show_name) { this.setData({ error: '比赛名最多 ' + LIMITS.show_name + ' 个字' }); return null }
    if (!year) { this.setData({ error: '请选年份' }); return null }
    if (className.length > LIMITS.class_name) { this.setData({ error: '组别最多 ' + LIMITS.class_name + ' 个字' }); return null }
    if (!placing) { this.setData({ error: '请填名次' }); return null }
    if (placing.length > LIMITS.placing) { this.setData({ error: '名次最多 ' + LIMITS.placing + ' 个字' }); return null }
    return { show_name: showName, show_year: year.value, class_name: className || null, placing }
  },

  async save() {
    if (this.data.saving) return
    if (!this.fishId) { this.setData({ error: '缺少鱼档案，请从鱼档案页进入' }); return }
    this.setData({ error: '' })
    const body = this.formBody()
    if (!body) return
    const fingerprint = JSON.stringify(body)
    if (!this.commandId || this.commandBody !== fingerprint) { this.commandId = f.uuid(); this.commandBody = fingerprint }
    const request = { command_id: this.commandId, ...body }
    const scope = f.session.snapshot()
    const active = () => !this.unloaded && f.session.matches(scope)
    this.setData({ saving: true })
    try {
      await fish.api.addShow(f, this.fishId, request)
      if (!active()) return
      this.commandId = null; this.commandBody = ''
      wx.showToast({ title: '已保存', icon: 'success' })
      wx.navigateBack()
    } catch (error) {
      // 只在失败时复位 saving；成功后保持 true，防止返回动画期间再点又用新 command_id 写一条。
      if (!active()) return
      this.setData({ error: displayError(error), saving: false })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    }
  },
})
