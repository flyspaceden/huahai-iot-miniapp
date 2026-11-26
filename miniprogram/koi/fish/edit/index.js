// 锦鲤“我的鱼”鱼档案资料页：有 fish_id 是编辑，没有是新建。
// 字段：编号（必填）、品种（必选）、所在鱼池（只在新建时显示，必选；只有一个鱼池时自动选中）、出生年份、性别、来源、
// 生产者（来源选“购入”才显示）、备注。空项一律传 null。
// 同一笔保存失败后重试沿用同一个 command_id（后端据此去重）；改了任何内容就换新的，保存成功后清空。
const f = require('../../../services/farm')
const fish = require('../../../services/koi-fish')
const { displayError } = require('../../../services/labels')

const CODE_MAX = 32
const YEAR_SPAN = 30
const SEXES = [{ code: 'MALE', name: '雄' }, { code: 'FEMALE', name: '雌' }, { code: '', name: '不清楚' }]
const ORIGINS = [{ code: 'SELF_BRED', name: '自繁' }, { code: 'PURCHASED', name: '购入' }, { code: '', name: '不填' }]
const CODE_TAKEN = '这个编号已经用过了'
const CONFLICT = '资料已被别人改过，已为你刷新'

// 出生年份：第一项“不填”，后面从今年往前共 30 年；已有年份不在范围内时补在末尾，免得编辑时丢掉。
function yearChoices(extra) {
  const now = new Date().getFullYear(), list = [{ value: null, label: '不填' }]
  for (let i = 0; i < YEAR_SPAN; i++) list.push({ value: now - i, label: (now - i) + ' 年' })
  if (Number.isInteger(extra) && !list.some(y => y.value === extra)) list.push({ value: extra, label: extra + ' 年' })
  return list
}
const text = v => String(v === undefined || v === null ? '' : v).trim()
const orNull = v => text(v) || null

Page({
  data: {
    fishId: '', editing: false, loading: false, loaded: false, loadError: '', canManage: false,
    varieties: [], pools: [], years: yearChoices(), sexes: SEXES, origins: ORIGINS,
    code: '', varietyIndex: -1, poolIndex: -1, yearIndex: 0, sex: '', origin: '', breeder: '', note: '',
    codeError: '', error: '', saving: false,
  },
  onLoad(options = {}) {
    this.fishId = options.fish_id || ''
    this.commandId = null
    this.commandBody = ''
    this.version = null
  },
  onShow() {
    if (!f.requireCompany(this)) return
    this.setData({ fishId: this.fishId, editing: !!this.fishId })
    wx.setNavigationBarTitle({ title: this.fishId ? '编辑鱼档案' : '新建鱼档案' })
    // 只在没读过时读取，免得回到页面时覆盖正在填的内容；切了账号/公司时 requireCompany 已把 loaded 重置。
    if (!this.data.loaded) return this.load()
  },
  onHide() { this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.sequence = (this.sequence || 0) + 1; this.unloaded = true },

  // 读取选项（品种、鱼池）；编辑时同时读这条鱼的现有资料填进表单。
  async load() {
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => !this.unloaded && sequence === this.sequence && f.session.matches(scope)
    this.setData({ loading: true, loadError: '' })
    try {
      const [options, detail] = await Promise.all([fish.api.options(f), this.fishId ? fish.api.detail(f, this.fishId) : null])
      if (!active()) return
      const opts = options || {}
      const varieties = Array.isArray(opts.varieties) ? opts.varieties : []
      const pools = Array.isArray(opts.pools) ? opts.pools : []
      const patch = { varieties, pools, loaded: true, codeError: '', error: '' }
      if (this.fishId) {
        const row = (detail && detail.fish) || {}
        this.version = row.version
        const birth = Number.isInteger(row.birth_year) ? row.birth_year : null, years = yearChoices(birth)
        Object.assign(patch, {
          canManage: !!detail && detail.can_manage === true, years,
          code: row.code || '', varietyIndex: varieties.findIndex(v => v.code === row.variety),
          yearIndex: Math.max(0, years.findIndex(y => y.value === birth)),
          sex: row.sex || '', origin: row.origin || '', breeder: row.breeder || '', note: row.note || '',
        })
      } else {
        patch.canManage = opts.can_manage === true
        // 只有一个鱼池时自动选中；鱼池清单变短后原来的选择失效。
        if (pools.length === 1) patch.poolIndex = 0
        else if (this.data.poolIndex >= pools.length) patch.poolIndex = -1
      }
      this.setData(patch)
    } catch (error) {
      if (!active()) return
      this.setData({ loadError: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
  reload() { return this.load() },

  codeInput(e) { this.setData({ code: e.detail.value, codeError: '', error: '' }) },
  breederInput(e) { this.setData({ breeder: e.detail.value, error: '' }) },
  noteInput(e) { this.setData({ note: e.detail.value, error: '' }) },
  varietyChange(e) { this.setData({ varietyIndex: Number(e.detail.value), error: '' }) },
  poolChange(e) { this.setData({ poolIndex: Number(e.detail.value), error: '' }) },
  yearChange(e) { this.setData({ yearIndex: Number(e.detail.value), error: '' }) },
  pickSex(e) { if (!this.data.saving) this.setData({ sex: e.currentTarget.dataset.code || '', error: '' }) },
  pickOrigin(e) { if (!this.data.saving) this.setData({ origin: e.currentTarget.dataset.code || '', error: '' }) },

  // 组请求体（不含 command_id）；填得不对时返回 null，并把提示放到编号下面或保存按钮上方。
  formBody() {
    const d = this.data, code = text(d.code)
    if (!code) { this.setData({ codeError: '请填编号' }); return null }
    if (code.length > CODE_MAX) { this.setData({ codeError: '编号最多 ' + CODE_MAX + ' 个字' }); return null }
    const variety = d.varieties[d.varietyIndex]
    if (!variety) { this.setData({ error: '请选品种' }); return null }
    const year = d.years[d.yearIndex]
    const profile = {
      code, variety: variety.code,
      birth_year: year && Number.isInteger(year.value) ? year.value : null,
      sex: d.sex || null, origin: d.origin || null,
      // 生产者只在来源是“购入”时填，其余情况传 null。
      breeder: d.origin === 'PURCHASED' ? orNull(d.breeder) : null,
      note: orNull(d.note),
    }
    if (this.fishId) return { expected_version: this.version, ...profile }
    const pool = d.pools[d.poolIndex]
    if (!pool) { this.setData({ error: '请选所在鱼池' }); return null }
    return { ...profile, unit_id: pool.unit_id }
  },

  async save() {
    if (this.data.saving || !this.data.loaded || !this.data.canManage) return
    this.setData({ codeError: '', error: '' })
    const body = this.formBody()
    if (!body) return
    // 同一笔（内容不变）重试沿用 command_id；内容变了换新的。
    const fingerprint = JSON.stringify(body)
    if (!this.commandId || this.commandBody !== fingerprint) { this.commandId = f.uuid(); this.commandBody = fingerprint }
    const request = { command_id: this.commandId, ...body }
    const scope = f.session.snapshot()
    const active = () => !this.unloaded && f.session.matches(scope)
    let conflict = false
    this.setData({ saving: true })
    try {
      const res = (this.fishId ? await fish.api.updateProfile(f, this.fishId, request) : await fish.api.create(f, request)) || {}
      if (!active()) return
      this.commandId = null; this.commandBody = ''
      wx.showToast({ title: '已保存', icon: 'success' })
      if (!this.fishId && res.fish_id) wx.redirectTo({ url: '/koi/fish/detail/index?fish_id=' + encodeURIComponent(res.fish_id) })
      else wx.navigateBack()
    } catch (error) {
      if (!active()) return
      // 只在失败时复位 saving；成功后保持 true，防止跳转动画期间再点又用新 command_id 写一条。
      this.setData({ saving: false })
      const code = error && error.reason_code
      if (code === 'KOI_FISH_CODE_TAKEN') this.setData({ codeError: CODE_TAKEN })
      else if (code === 'VERSION_CONFLICT') conflict = true
      else {
        this.setData({ error: displayError(error) })
        if (code === 'AUTH_REQUIRED') f.error(this, error)
      }
    }
    // 被别人改过：丢掉这次的 command_id，重新读取现有资料再让用户核对。
    if (conflict) {
      this.commandId = null; this.commandBody = ''
      wx.showToast({ title: CONFLICT, icon: 'none' })
      await this.load()
      if (active()) this.setData({ error: CONFLICT })
    }
  },
})
