// 锦鲤“我的鱼”改状态页：在养 / 已出售 / 已淘汰 / 已死亡四选一，当前状态预选。
// 选了非“在养”时要填日期（默认今天，不能晚于今天）；改成“已死亡”“已淘汰”保存前二次确认。成功后返回详情。
// 参数：fish_id。同一笔保存失败后重试沿用同一个 command_id；改了状态或日期就换新的，成功后清空。
const f = require('../../../services/farm')
const fish = require('../../../services/koi-fish')
const clock = require('../../../services/record-time')
const { displayError } = require('../../../services/labels')

const STATUSES = [{ code: 'KEEPING', name: '在养' }, { code: 'SOLD', name: '已出售' }, { code: 'CULLED', name: '已淘汰' }, { code: 'DEAD', name: '已死亡' }]
const CONFIRM = { DEAD: '已死亡', CULLED: '已淘汰' }
const nameOf = code => (STATUSES.find(s => s.code === code) || {}).name || ''

// 鱼池所在基地的时区，读不到按北京时间（取法同 koi/manual）。
function zoneOf(unitId) {
  const unit = (f.session.load('bootstrap', {}).units || []).find(u => u.unit_id === unitId)
  return (unit && unit.business_timezone) || 'Asia/Shanghai'
}
const todayIn = zone => clock.inspect(new Date().toISOString(), zone).date

Page({
  data: {
    fishId: '', loading: false, loaded: false, loadError: '', canManage: false, title: '',
    statuses: STATUSES, current: '', currentDate: '', status: '', statusDate: '', today: '', timeZone: 'Asia/Shanghai',
    error: '', saving: false,
  },
  onLoad(options = {}) {
    this.fishId = options.fish_id || ''
    this.commandId = null
    this.commandBody = ''
  },
  onShow() {
    if (!f.requireCompany(this)) return
    this.setData({ fishId: this.fishId })
    if (!this.fishId) { this.setData({ loadError: '缺少鱼档案，请从鱼档案页进入' }); return }
    if (!this.data.loaded) return this.load()
  },
  onHide() { this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.sequence = (this.sequence || 0) + 1; this.unloaded = true },

  async load() {
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => !this.unloaded && sequence === this.sequence && f.session.matches(scope)
    this.setData({ loading: true, loadError: '' })
    try {
      const detail = (await fish.api.detail(f, this.fishId)) || {}
      if (!active()) return
      const row = detail.fish || {}, zone = zoneOf(row.unit_id), today = todayIn(zone) || ''
      const current = nameOf(row.status) ? row.status : 'KEEPING'
      const title = fish.fishTitle(row)
      this.setData({
        loaded: true, canManage: detail.can_manage === true, title, timeZone: zone, today,
        current, currentDate: row.status_date || '', status: current,
        statusDate: current === 'KEEPING' ? '' : (row.status_date || today),
      })
      wx.setNavigationBarTitle({ title: title ? title + ' · 改状态' : '改状态' })
    } catch (error) {
      if (!active()) return
      this.setData({ loadError: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
  reload() { return this.load() },

  pickStatus(e) {
    const code = e.currentTarget.dataset.code
    if (this.data.saving || !nameOf(code)) return
    // 离场状态默认今天；原来就是这个状态时沿用原日期。
    const statusDate = code === 'KEEPING' ? '' : (code === this.data.current && this.data.currentDate) || this.data.statusDate || this.data.today
    this.setData({ status: code, statusDate, error: '' })
  },
  dateChange(e) { this.setData({ statusDate: e.detail.value, error: '' }) },

  // 校验后返回请求体（不含 command_id）；不对时返回 null 并提示。
  formBody() {
    const { status, statusDate, today, current } = this.data
    if (!nameOf(status)) { this.setData({ error: '请选状态' }); return null }
    if (status === 'KEEPING') {
      if (current === 'KEEPING') { this.setData({ error: '状态没有改动' }); return null }
      return { status }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(statusDate || '')) { this.setData({ error: '请选日期' }); return null }
    if (today && statusDate > today) { this.setData({ error: '日期不能晚于今天' }); return null }
    // 状态没变只改日期：后端不认这种改动，前端直接拦住。
    if (status === current) { this.setData({ error: '状态没变；要改日期，请先改回在养再改' }); return null }
    return { status, status_date: statusDate }
  },

  save() {
    if (this.data.saving || !this.data.loaded || !this.data.canManage) return
    this.setData({ error: '' })
    const body = this.formBody()
    if (!body) return
    if (!CONFIRM[body.status]) return this.submit(body)
    return new Promise(resolve => {
      wx.showModal({
        title: '改为' + CONFIRM[body.status] + '？',
        content: '改后这条鱼不能再拍新照片、不能换池；点错了可以再改回“在养”。',
        confirmText: '确定', cancelText: '再想想',
        success: r => { if (r && r.confirm) resolve(this.submit(body)); else resolve() },
        fail: () => resolve(),
      })
    })
  },
  async submit(body) {
    if (this.data.saving) return
    const fingerprint = JSON.stringify(body)
    if (!this.commandId || this.commandBody !== fingerprint) { this.commandId = f.uuid(); this.commandBody = fingerprint }
    const request = { command_id: this.commandId, ...body }
    const scope = f.session.snapshot()
    const active = () => !this.unloaded && f.session.matches(scope)
    this.setData({ saving: true, error: '' })
    try {
      await fish.api.setStatus(f, this.fishId, request)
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
