// 直接填一块地的土壤化验值（氮磷钾）：上面是表单，下面是填过的，可以修改、停用、恢复。
// 能不能填看后端给的 can_edit；提交重试沿用同一个命令编号；别人先改过（409）就重读列表，只保留自己动过的项。
const f = require('../../services/farm')
const s = require('../shared')
const soil = require('../soil-form')

const enc = encodeURIComponent
const sameScope = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const blank = () => ({ sampled_on: s.dayOf(Date.now()), n_value: '', p_value: '', k_value: '', institution: '' })
const unsure = error => !error.status || error.status >= 500 || error.status === 408

Page({
  data: { unitId: '', unitName: '', fields: soil.FIELDS, minDay: soil.MIN_DAY, maxDay: '', maxInstitution: soil.MAX_INSTITUTION, form: { sampled_on: '', n_value: '', p_value: '', k_value: '', institution: '' }, editing: null, canEdit: false, items: [], loading: false, loaded: false, loadError: '', error: '', busy: '' },
  onLoad(options = {}) {
    this.unitId = options.unit_id || ''
    this.commands = s.commandHolder(() => f.uuid(), soil.buildBody)
    this.statusCommands = s.commandHolder(() => f.uuid(), soil.buildBody)
    this.setData({ form: blank(), maxDay: s.dayOf(Date.now()) })
  },
  onShow() {
    if (!f.requireCompany(this)) return
    // 离开期间换过登录或公司：旧请求的结果不会再写进来，这里把“保存中”放开
    if (this.data.busy && !(this.writing && sameScope(this.writing))) this.setData({ busy: '' })
    const unit = (f.session.load('bootstrap', {}).units || []).find(u => u.unit_id === this.unitId)
    this.setData({ unitId: this.unitId, unitName: unit ? unit.name : '', maxDay: s.dayOf(Date.now()) })
    if (!this.unitId) { this.setData({ items: [], canEdit: false, loadError: '没有指定地块，请从地块详情进入' }); return }
    return this.reload()
  },
  onHide() { this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.gone = true; this.onHide() },
  onPullDownRefresh() { return Promise.resolve(this.reload()).finally(() => wx.stopPullDownRefresh()) },
  path(entryId) { return '/units/' + enc(this.unitId) + '/soil-nutrient-entries' + (entryId ? '/' + enc(entryId) : '') },
  async reload() {
    if (!this.unitId || this.gone) return
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => sequence === this.sequence && sameScope(scope)
    this.setData({ loading: true, loadError: '' })
    try {
      const page = await f.api.get(this.path())
      if (!active()) return
      this.setData({ items: ((page && page.items) || []).map(soil.entryView), canEdit: !!page && page.can_edit === true, loaded: true })
      return true
    } catch (error) {
      if (!active()) return
      // 看不到这块地了就清掉；只是网络不好时留着已经读到的内容和正在填的数
      if (error.status === 403 || error.status === 404) this.setData({ items: [], canEdit: false, loaded: false })
      this.setData({ loadError: error.status === 404 ? '这块地不存在，或你没有查看权限' : f.displayError(error) })
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
  dayChange(e) { this.setData({ form: { ...this.data.form, sampled_on: e.detail.value }, error: '' }) },
  valueInput(e) {
    const key = e.currentTarget.dataset.key
    if (!soil.FIELDS.some(field => field.key === key)) return
    this.setData({ form: { ...this.data.form, [key]: e.detail.value } })
  },
  institutionInput(e) { this.setData({ form: { ...this.data.form, institution: e.detail.value } }) },
  row(e) { return this.data.items.find(item => item.entry_id === e.currentTarget.dataset.id) },
  edit(e) {
    const row = this.row(e)
    if (!row || row.inactive || this.data.busy || !this.data.canEdit) return
    this.setData({
      editing: { entry_id: row.entry_id, version: row.version, status: row.status, base: soil.formOf(row) },
      form: soil.formOf(row),
      error: '',
    })
    if (typeof wx.pageScrollTo === 'function') wx.pageScrollTo({ scrollTop: 0 })
  },
  cancelEdit() { if (!this.data.busy) this.setData({ editing: null, form: blank(), error: '' }) },
  async submit() {
    if (this.data.busy || !this.data.canEdit || !this.unitId) return
    const { editing } = this.data, form = { ...this.data.form, ...editing }
    try { soil.validate(form) } catch (error) { this.setData({ error: error.message }); return }
    const entryId = editing ? editing.entry_id : ''
    const body = this.commands.body(form, entryId)
    this.setData({ error: '' })
    await this.write('form', async () => {
      await (entryId ? f.api.patch(this.path(entryId), body) : f.api.post(this.path(), body))
    }, () => {
      this.commands.settle()
      this.setData({ editing: null, form: blank() })
      wx.showToast({ title: '已保存', icon: 'none' })
    }, async (error, active) => {
      this.commands.failed(error)
      if (error.status !== 409) {
        this.setData({ error: f.displayError(error) + (unsure(error) ? '。内容不变再点一次保存不会重复记录。' : '') })
        // 不确定存没存进去：重读列表让人看得到；重读失败只写 loadError，不盖掉上面的提示
        if (unsure(error)) await this.reload()
        return
      }
      const fresh = await this.reload()
      if (!active()) return
      // 重读成功才合并并换成最新版本号，核对后再点就能存；没读到就保持旧版本号，不会盖掉别人的改动
      const latest = fresh && entryId ? this.data.items.find(item => item.entry_id === entryId) : null
      if (!latest) { this.setData({ error: f.displayError(error) }); return }
      const base = soil.formOf(latest), { form: merged, changed } = soil.merge(this.data.form, editing.base, base)
      this.setData({
        editing: { entry_id: entryId, version: latest.version, status: latest.status, base }, form: merged,
        error: changed.length ? changed.join('，') + '，请核对后再保存' : '这条刚被改过，你没改的项已换成最新内容，请核对后再保存',
      })
    })
  },
  // 停用要确认一次；恢复不用
  toggle(e) {
    const row = this.row(e)
    if (!row || this.data.busy || !this.data.canEdit || this.data.editing && this.data.editing.entry_id === row.entry_id) return
    if (row.inactive) return this.setStatus(row, 'ACTIVE')
    return new Promise(resolve => wx.showModal({
      title: '停用 ' + row.sampled_on + ' 的化验值？', content: '停用后不再显示这次化验值，以后可以恢复', confirmText: '停用', confirmColor: '#A33D31',
      success: result => resolve(result && result.confirm ? this.setStatus(row, 'INACTIVE') : null), fail: () => resolve(null),
    }))
  },
  setStatus(row, status) {
    if (this.data.busy || this.gone) return
    const body = this.statusCommands.body({ ...row, status }, row.entry_id)
    return this.write(row.entry_id, () => f.api.patch(this.path(row.entry_id), body), () => {
      this.statusCommands.settle()
      wx.showToast({ title: status === 'ACTIVE' ? '已恢复' : '已停用', icon: 'none' })
    }, async error => {
      this.statusCommands.failed(error)
      wx.showToast({ title: error.status === 409 ? '这条刚被改过，请核对最新内容' : f.displayError(error), icon: 'none' })
      if (error.status === 409) await this.reload()
    })
  },
  // 写入共用：切了公司或离开页面后，迟到的结果一律不写进界面
  async write(name, send, done, failed) {
    const scope = this.writing = f.session.snapshot()
    const active = () => !this.gone && sameScope(scope)
    this.setData({ busy: name })
    try {
      await send()
      if (!active()) return
      done()
      await this.reload()
    } catch (error) {
      if (active()) await failed(error, active)
    } finally {
      if (active()) this.setData({ busy: '' })
    }
  },
})
