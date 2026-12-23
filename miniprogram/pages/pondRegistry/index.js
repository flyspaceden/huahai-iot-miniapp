const {displayError}=require('../../services/labels')
const f = require('../../services/farm')
const { createList, listEvents, blank, compare } = require('../../services/list-view')
const { allItems } = require('../../services/pagination')
const recordTime = require('../../services/record-time')
const { zoneForStation } = require('../history/display')
const pendingKey = 'pond-registry-command-v1'
const failedKey = 'pond-registry-failed-v1'
const text = value => typeof value === 'string' ? value : ''
const chinese = value => displayError(text(value),'')
const owned = (scope, row) => row && row.owner_user_id === scope.userId && row.owner_organization_id === scope.organizationId
const validArea = (value, unit) => /^\d+(?:\.\d{1,3})?$/.test(value) && Number.isFinite(Number(value)) && Number(value) > 0 && ['亩', '平方米', '公顷'].includes(unit)
// 三种单位换成亩再比大小；没填面积的排最后
const MU = { 亩: 1, 平方米: 0.0015, 公顷: 15 }
const areaSize = row => row.area_value == null || !MU[row.area_unit] ? null : Number(row.area_value) * MU[row.area_unit]
// 修改记录一次先放这么多条
const HISTORY = 20
const areaText = row => row.area_value != null && text(row.area_unit) ? String(row.area_value) + ' ' + row.area_unit : '面积未填写'
function unitView(row) {
  const keys = ['unit_id', 'station_id', 'group_id', 'unit_type', 'code', 'name', 'area_value', 'area_unit', 'status', 'version']
  if (!row || !text(row.unit_id) || !text(row.station_id) || !text(row.group_id) || !Number.isSafeInteger(row.version) || row.version < 1 || !['ACTIVE', 'INACTIVE'].includes(row.status)) throw new Error('塘口档案未完整读取，请重试')
  if (row.code_aliases !== undefined && (!Array.isArray(row.code_aliases) || row.code_aliases.some(code => typeof code !== 'string'))) throw new Error('塘号历史未完整读取，请重试')
  return { code_aliases: row.code_aliases || [], aliasLabel: (row.code_aliases || []).join('、'), ...Object.fromEntries(keys.map(key => [key, row[key]])), areaDisplay: areaText(row), statusDisplay: row.status === 'ACTIVE' ? '使用中' : '已停用' }
}
function historyView(row, zone) {
  const before = row.before_value || {}, after = row.after_value || {}, changes = []
  for (const [key, label] of [['code', '塘号'], ['name', '塘名'], ['status', '状态']]) if (before[key] !== after[key]) {
    const display = value => key === 'status' ? ({ ACTIVE: '使用中', INACTIVE: '已停用' })[value] || '未填写' : text(value) || '未填写'
    changes.push(label + '：' + display(before[key]) + ' → ' + display(after[key]))
  }
  if (before.area_value !== after.area_value || before.area_unit !== after.area_unit) changes.push('面积：' + areaText(before) + ' → ' + areaText(after))
  const raw = text(row.created_at), time = recordTime.inspect(raw, zone)
  return { created_at: raw, created_at_display: time.displayLabel || '时间待核对', reason: text(row.reason), changes: changes.join('；') }
}

Page({
  ...listEvents,
  data: { failedCommands: [], session: {}, available: false, loading: false, detailLoading: false, saving: false, canRead: false, canCreate: false, canUpdate: false, createdReceipt: null, error: '', notice: '', stations: [], groups: [], ponds: blank(), selected: null, history: [], formOpen: false, creating: false, formStationId: '', formStationName: '', formGroupId: '', formGroupName: '', formCode: '', formName: '', formArea: '', formUnit: '', formReason: '', pickerOpen: false, pickerOptions: [], pickerIndex: 0, pickerTicket: 0, pickerTitle: '', pending: false },
  onLoad(options) { this.initialStation = text(options.station_id) },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1; this.mutation = null; this.cancelPicker(); this.setData({ saving: false }) },
  onUnload() { this.onHide(); this.unloaded = true },
  // 点开一口塘时名单收起来，返回时回到原来的位置
  listShown() { return this.data.available && this.data.canRead && !this.data.formOpen && !this.data.detailLoading },
  onPageScroll(event) { if (this.listShown()) this.listTop = event.scrollTop },
  onReachBottom() { if (this.listShown()) return this.ponds.more() },
  setup() {
    this.listTop = 0
    this.ponds = createList(this, 'ponds', { name: '塘口档案', unit: '口', id: 'unit_id', search: '塘号、塘名', empty: '当前范围未找到塘口档案', scope: () => f.session.snapshot().generation,
      text: row => [row.code, row.name, ...row.code_aliases],
      filters: [
        { key: 'status', label: '状态', kind: 'tabs', initial: 'ACTIVE', always: true, options: [{ value: 'ACTIVE', label: '使用中' }, { value: 'INACTIVE', label: '已停用' }], of: row => row.status },
        { key: 'station', label: '基地', of: row => row.station_id }],
      sorts: [{ key: 'code', label: '按塘号', by: row => row.code || row.name }, { key: '-area', label: '面积从大到小', by: areaSize }],
      view: row => {
        const station = this.data.stations.find(item => item.station_id === row.station_id), title = row.code || row.name
        // 塘名就是塘号的不写第二遍
        return { unit_id: row.unit_id, title, aliasLabel: row.aliasLabel, areaDisplay: row.areaDisplay, line: [![title, title + '号塘'].includes(row.name) && row.name, station ? station.name : '所属基地', row.status !== 'ACTIVE' && '已停用'].filter(Boolean).join(' · ') }
      } })
  },
  clear(error = '') {
    this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1; this.mutation = null; this.units = []; this.profileHistory = []; this.command = null; this.cancelPicker(); if (this.ponds) this.ponds.set([])
    this.setData({ failedCommands: [], available: false, loading: false, detailLoading: false, saving: false, canRead: false, canCreate: false, canUpdate: false, createdReceipt: null, stations: [], groups: [], selected: null, history: [], historyMore: false, formOpen: false, formCode: '', formName: '', formArea: '', formUnit: '', formReason: '', formStationId: '', formGroupId: '', formStationName: '', formGroupName: '', pending: false, notice: '', error })
  },
  current(scope, sequence) { return !this.hidden && !this.unloaded && scope.generation === f.session.snapshot().generation && sequence === this.sequence },
  scrollToForm(scope, sequence, detail, unitId) {
    if (!this.current(scope, sequence) || detail !== this.detailSequence || !this.data.available || !this.data.formOpen || this.data.loading || this.data.detailLoading || this.data.saving) return
    if (unitId ? this.data.creating || !this.data.canRead || (this.data.selected || {}).unit_id !== unitId : !this.data.creating || !this.data.canCreate) return
    if (typeof wx.pageScrollTo === 'function') { try { wx.pageScrollTo({ selector: '#pond-registry-form', duration: 200 }) } catch (_) {} }
  },
  fail(error, scope, sequence) {
    if (sequence !== this.sequence || (!this.current(scope, sequence) && !f.sessionExpired(error, scope))) return
    if ([401, 403].includes(error.status)) this.clear(chinese(error.message) || '当前塘口档案暂不可访问')
    else this.setData({ error: chinese(displayError(error)) || '读取未完成，请重试' })
  },
  async reload() {
    const sequence = (this.sequence || 0) + 1; this.sequence = sequence; this.detailSequence = (this.detailSequence || 0) + 1; this.mutation = null
    if (!f.requireCompany(this)) { this.clear(); return }
    const scope = f.session.snapshot(), same = this.generation === scope.generation, keep = same && this.data.selected ? this.data.selected.unit_id : ''
    this.generation = scope.generation; this.units = []; this.profileHistory = []; this.cancelPicker(); if (!same || !this.ponds) this.setup()
    this.setData({ failedCommands: [], available: false, loading: true, detailLoading: false, saving: false, canRead: false, canCreate: false, canUpdate: false, createdReceipt: null, selected: null, history: [], historyMore: false, formOpen: false, error: '', notice: '', ...(same ? {} : { stations: [], groups: [], ponds: blank(), formCode: '', formName: '', formArea: '', formUnit: '', formReason: '', formStationId: '', formGroupId: '', formStationName: '', formGroupName: '', pending: false }) })
    const active = () => this.current(scope, sequence)
    const scopedApi = { get: async path => { if (!active()) throw new Error('公司或页面已切换'); const value = await f.api.get(path); if (!active()) throw new Error('公司或页面已切换'); return value } }
    try {
      const boot = await scopedApi.get('/bootstrap'), permissions = boot && boot.member && boot.member.permissions
      if (!Array.isArray(permissions)) throw new Error('权限未完整读取，请重试')
      const canRead = permissions.includes('structure.unit.read')
      if (!canRead && !permissions.includes('structure.unit.create')) { this.clear('暂无塘口档案查看或新增权限'); return }
      const [units, stationRows, groupRows, options] = await Promise.all([canRead ? allItems(scopedApi, '/units?limit=100') : [], canRead && permissions.includes('structure.station.read') ? allItems(scopedApi, '/stations?limit=100') : [], canRead && permissions.includes('structure.group.read') ? allItems(scopedApi, '/groups?limit=100') : [], permissions.includes('structure.unit.create') ? scopedApi.get('/pond-maps/options') : null])
      const stations = permissions.includes('structure.unit.create') && options ? options.stations : stationRows, groups = permissions.includes('structure.unit.create') && options ? options.groups : groupRows
      if (!active()) return
      if (!Array.isArray(stations) || !Array.isArray(groups) || stations.some(row => !row || !text(row.station_id) || !text(row.name)) || groups.some(row => !row || !text(row.group_id) || !text(row.station_id) || !text(row.name))) throw new Error('基地或管理组未完整读取，请重试')
      const canCreate = permissions.includes('structure.unit.create') && Boolean(options && options.capabilities && options.capabilities.create_unit === true)
      if (!canRead && !canCreate) { this.clear('暂无塘口档案新增权限'); return }
      this.units = units.filter(row => row.unit_type === 'POND').map(unitView)
      const initial = stations.find(row => row.station_id === this.initialStation)
      this.initialStation = ''; f.session.save('bootstrap', boot)
      this.command = f.session.load(pendingKey, null)
      if (!owned(scope, this.command) || !['POST', 'PATCH'].includes(this.command.method) || !this.command.body || !text(this.command.body.client_command_id)) this.command = null
      this.setData({ failedCommands: f.session.load(failedKey, []).filter(row => owned(scope, row)), available: true, canRead, canCreate, canUpdate: canRead && permissions.includes('structure.unit.update'), stations, groups, pending: Boolean(this.command), notice: this.command ? '上次档案请求结果尚未确认，请继续确认原请求。' : '' })
      this.ponds.options('station', stations.map(row => ({ value: row.station_id, label: row.name })).sort((a, b) => compare(a.label, b.label)))
      this.ponds.set(this.units)
      if (initial) this.ponds.change({ type: 'pick', values: { station: initial.station_id } })
      if (keep && this.units.some(row => row.unit_id === keep)) await this.openUnit(keep)
      else if (same) this.toList()
    } catch (error) { this.fail(error, scope, sequence) } finally { if (active()) this.setData({ loading: false }) }
  },
  toList() { this.setData({}, () => { if (!this.hidden && !this.unloaded && this.listShown() && typeof wx.pageScrollTo === 'function') { try { wx.pageScrollTo({ scrollTop: this.listTop || 0, duration: 0 }) } catch (_) {} } }) },
  openPicker(kind, options, index, title) {
    if (!this.data.available || this.data.saving || this.data.pending || this.hidden || this.unloaded || this.generation !== f.session.snapshot().generation) return
    const ticket = this.data.pickerTicket + 1; this.pickerScope = { kind, ticket, generation: this.generation, sequence: this.sequence }
    this.setData({ pickerOpen: true, pickerOptions: options.map((row, n) => ({ ...row, picker_id: String(n) })), pickerIndex: Math.max(0, index), pickerTitle: title, pickerTicket: ticket })
  },
  formStationPicker() { if (this.data.creating && this.data.canCreate) { const options = this.data.stations.filter(row => row.status !== 'INACTIVE'); this.openPicker('station', options, options.findIndex(row => row.station_id === this.data.formStationId), '塘口档案所属基地') } },
  formGroupPicker() { if (this.data.creating && this.data.canCreate) { const options = this.data.groups.filter(row => row.station_id === this.data.formStationId && row.status !== 'INACTIVE'); this.openPicker('group', options, options.findIndex(row => row.group_id === this.data.formGroupId), '选择已有管理组') } },
  formUnitPicker() { if (this.data.creating ? this.data.canCreate : this.data.canUpdate) this.openPicker('unit', ['亩', '平方米', '公顷'].map(name => ({ name })), ['亩', '平方米', '公顷'].indexOf(this.data.formUnit), '选择面积单位') },
  pickerActive(event) { const p = this.pickerScope; return p && this.data.pickerOpen && p.sequence === this.sequence && p.generation === f.session.snapshot().generation && Number(event.currentTarget.dataset.ticket) === p.ticket },
  choosePicker(event) { if (this.pickerActive(event)) { const i = Number(event.currentTarget.dataset.index); if (Number.isInteger(i) && this.data.pickerOptions[i]) this.setData({ pickerIndex: i }) } },
  cancelPicker(event) { if (event && !this.pickerActive(event)) return; this.pickerScope = null; this.setData({ pickerOpen: false, pickerOptions: [] }) },
  confirmPicker(event) {
    if (!this.pickerActive(event)) return
    const row = this.data.pickerOptions[this.data.pickerIndex], kind = this.pickerScope.kind; this.cancelPicker()
    if (!row || this.data.saving || this.command) return
    if (kind === 'station') this.setData({ formStationId: row.station_id, formStationName: row.name, formGroupId: '', formGroupName: '' })
    else if (kind === 'group') this.setData({ formGroupId: row.group_id, formGroupName: row.name })
    else this.setData({ formUnit: row.name })
  },
  preventPageScroll() {},
  newPond() {
    if (!this.data.available || !this.data.canCreate || this.data.saving || this.command || this.hidden || this.unloaded || this.generation !== f.session.snapshot().generation) return
    this.detailSequence = (this.detailSequence || 0) + 1; this.cancelPicker(); this.profileHistory = []; const picked = this.ponds.values.station, station = this.data.stations.find(row => row.station_id === picked && row.status !== 'INACTIVE')
    const scope = f.session.snapshot(), sequence = this.sequence, detail = this.detailSequence
    this.setData({ creating: true, formOpen: true, selected: null, createdReceipt: null, history: [], historyMore: false, detailLoading: false, formCode: '', formName: '', formArea: '', formUnit: '', formReason: '', formStationId: station ? station.station_id : '', formStationName: station ? station.name : '', formGroupId: '', formGroupName: '', error: '', notice: '' }, () => this.scrollToForm(scope, sequence, detail, ''))
  },
  async openUnit(event) {
    const id = typeof event === 'string' ? event : event.currentTarget.dataset.id, listed = (this.units || []).find(row => row.unit_id === id)
    if (!listed || !this.data.available || !this.data.canRead || this.data.saving || this.hidden || this.unloaded || this.generation !== f.session.snapshot().generation) return
    const scope = f.session.snapshot(), sequence = this.sequence, detail = (this.detailSequence || 0) + 1; this.detailSequence = detail
    const userSelected = typeof event !== 'string'; let loaded = false
    const active = () => this.current(scope, sequence) && detail === this.detailSequence
    this.profileHistory = []; this.cancelPicker(); this.setData({ detailLoading: true, selected: null, history: [], historyMore: false, formOpen: false, error: '' })
    try {
      const row = unitView(await f.api.get('/units/' + encodeURIComponent(id)))
      if (!active()) return
      if (row.unit_id !== id || row.unit_type !== 'POND' || row.station_id !== listed.station_id || row.group_id !== listed.group_id) throw new Error('塘口档案归属未完整读取，请重试')
      this.setData({ selected: row, creating: false, formOpen: true, formCode: text(row.code), formName: text(row.name), formArea: row.area_value == null ? '' : String(row.area_value), formUnit: text(row.area_unit), formReason: '', formStationId: row.station_id, formStationName: (this.data.stations.find(x => x.station_id === row.station_id) || {}).name || '原所属基地', formGroupId: row.group_id, formGroupName: (this.data.groups.find(x => x.group_id === row.group_id) || {}).name || '原管理组' })
      const history = await allItems({ get: async path => { if (!active()) throw new Error('页面已切换'); const value = await f.api.get(path); if (!active()) throw new Error('页面已切换'); return value } }, '/units/' + encodeURIComponent(id) + '/profile-history?limit=100')
      if (active()) {
        const bootstrap = f.session.load('bootstrap', {}), stationZone = zoneForStation(row.station_id, (bootstrap.organization || {}).organization_id === scope.organizationId ? bootstrap : {})
        const zone = !stationZone || stationZone === 'UNKNOWN' ? 'UTC' : stationZone
        this.profileHistory = history.map(entry => historyView(entry, zone)); this.historyLimit = HISTORY; this.setData({ history: this.profileHistory.slice(0, HISTORY), historyMore: history.length > HISTORY }); loaded = true
      }
    } catch (error) { if (active() || f.sessionExpired(error, scope)) { if (error.status === 404) this.setData({ selected: null, formOpen: false, history: [] }); this.fail(error, scope, sequence) } } finally { if (active()) this.setData({ detailLoading: false }, userSelected && loaded ? () => this.scrollToForm(scope, sequence, detail, id) : undefined) }
  },
  moreHistory() { if (this.data.selected && !this.data.detailLoading && !this.hidden && !this.unloaded && this.generation === f.session.snapshot().generation) { this.historyLimit += HISTORY; this.setData({ history: (this.profileHistory || []).slice(0, this.historyLimit), historyMore: (this.profileHistory || []).length > this.historyLimit }) } },
  input(event) { if (this.data.available && !this.command && this.generation === f.session.snapshot().generation && (this.data.creating ? this.data.canCreate : this.data.canUpdate)) { const field = event.currentTarget.dataset.field; if (['formCode', 'formName', 'formArea', 'formReason'].includes(field)) this.setData({ [field]: text(event.detail.value) }) } },
  // 填了还没保存的，返回名单前问一声
  unsaved() {
    const row = this.data.selected, { formCode: code, formName: name, formArea: area, formUnit: unit, formReason: reason } = this.data
    if (!this.data.formOpen || this.command) return false
    return Boolean(reason) || (row ? code !== text(row.code) || name !== text(row.name) || area !== (row.area_value == null ? '' : String(row.area_value)) || unit !== text(row.area_unit) : Boolean(code || name || area))
  },
  cancelForm() {
    if (this.data.saving) return
    const detail = this.detailSequence, back = () => { this.detailSequence = (this.detailSequence || 0) + 1; this.cancelPicker(); this.setData({ formOpen: false, selected: null, history: [], detailLoading: false }); this.toList() }
    if (!this.unsaved()) return back()
    wx.showModal({ title: '还没保存', content: '现在返回，刚才填的就没了。', confirmText: '返回名单', cancelText: '接着填', success: choice => { if (choice.confirm && detail === this.detailSequence) back() } })
  },
  async save(event) {
    if (!this.data.available || this.data.loading || this.data.detailLoading || this.data.saving || this.command || this.hidden || this.unloaded || this.generation !== f.session.snapshot().generation) return
    const status = event && event.currentTarget && event.currentTarget.dataset.status, row = this.data.selected, creating = this.data.creating
    if (creating ? !this.data.canCreate : !this.data.canUpdate || !row) return
    // 长度上限由输入框原生 maxlength 控制，提交时仍按原上限截断
    const code = this.data.formCode.slice(0, 64).trim(), name = this.data.formName.slice(0, 200).trim(), value = this.data.formArea.slice(0, 64).trim(), unit = this.data.formUnit, reason = this.data.formReason.slice(0, 2000).trim(), body = { client_command_id: f.uuid() }
    if (creating) {
      const group = this.data.groups.find(x => x.group_id === this.data.formGroupId && x.station_id === this.data.formStationId && x.status !== 'INACTIVE'), station = this.data.stations.find(x => x.station_id === this.data.formStationId && x.status !== 'INACTIVE')
      if (!group || !station || !code || /[\x00-\x1f\x7f]/.test(code) || !validArea(value, unit)) { this.setData({ error: '请选择基地和管理组，填写塘号与正数面积、最多3位小数及单位' }); return }
      Object.assign(body, { group_id: group.group_id, unit_type: 'POND', code, name: name || code + '号塘', area_value: value, area_unit: unit })
    } else {
      if (!reason) { this.setData({ error: '请填写修改、停用或恢复的原因' }); return }
      Object.assign(body, { expected_version: row.version, reason })
      if (status) {
        if (!['ACTIVE', 'INACTIVE'].includes(status) || status === row.status) return
        if (code !== text(row.code) || name !== text(row.name) || value !== (row.area_value == null ? '' : String(row.area_value)) || unit !== text(row.area_unit)) { this.setData({ error: '还有未保存的档案修改，请先保存或重新读取，再停用或恢复' }); return }
        body.status = status
      }
      else {
        if (code !== text(row.code)) { if (!code || /[\x00-\x1f\x7f]/.test(code)) { this.setData({ error: '塘号不能为空或包含控制字符' }); return } body.code = code }
        if (name !== text(row.name)) { if (!name) { this.setData({ error: '塘名不能为空' }); return } body.name = name }
        if (value !== (row.area_value == null ? '' : String(row.area_value)) || unit !== text(row.area_unit)) { if (!validArea(value, unit)) { this.setData({ error: '面积须为正数、最多3位小数且单位明确' }); return } body.area_value = value; body.area_unit = unit }
        if (Object.keys(body).length === 3) { this.setData({ notice: '塘口档案没有变化' }); return }
      }
    }
    const scope = f.session.snapshot(), command = { owner_user_id: scope.userId, owner_organization_id: scope.organizationId, method: creating ? 'POST' : 'PATCH', unit_id: creating ? '' : row.unit_id, station_id: this.data.formStationId, group_id: this.data.formGroupId, body }
    try { f.session.save(pendingKey, command) } catch (_) { this.setData({ error: '本机未能保存请求记录，请清理存储后重试' }); return }
    this.command = command; this.setData({ pending: true }); return this.retry()
  },
  async restoreFailed(event) {
    if (this.command || this.data.saving || this.data.loading || this.hidden || this.unloaded) return
    const scope = f.session.snapshot(), command = this.data.failedCommands.find(row => row.body.client_command_id === event.currentTarget.dataset.id)
    if (!command || !owned(scope, command) || this.generation !== scope.generation) return
    if (command.method === 'POST') {
      if (!this.data.canCreate) return
      this.newPond()
      this.setData({ formStationId: command.station_id, formStationName: (this.data.stations.find(row => row.station_id === command.station_id) || {}).name || '原选择基地', formGroupId: command.group_id, formGroupName: (this.data.groups.find(row => row.group_id === command.group_id) || {}).name || '原选择管理组' })
    } else {
      if (!this.data.canUpdate) return
      await this.openUnit(command.unit_id)
      if (scope.generation !== f.session.snapshot().generation || this.hidden || this.unloaded || this.command || !this.data.selected || this.data.selected.unit_id !== command.unit_id) return
    }
    const body = command.body
    this.setData({ formCode: body.code ?? this.data.formCode, formName: body.name ?? this.data.formName, formArea: body.area_value ?? this.data.formArea, formUnit: body.area_unit ?? this.data.formUnit, formReason: body.reason || '', notice: body.status ? '原停用／恢复未完成，请核对后再次选择操作。' : '已恢复失败草稿，请核对当前档案后保存。' })
  },
  async retry() {
    const command = this.command, scope = f.session.snapshot(), sequence = this.sequence
    if (!command || !owned(scope, command) || !this.data.available || this.data.loading || this.data.detailLoading || this.data.saving || this.hidden || this.unloaded || this.generation !== scope.generation || (command.method === 'POST' ? !this.data.canCreate : !this.data.canUpdate)) return
    this.detailSequence = (this.detailSequence || 0) + 1; this.cancelPicker()
    const attempt = {}; this.mutation = attempt; const active = () => this.mutation === attempt && this.current(scope, sequence)
    this.setData({ saving: true, error: '', notice: '正在保存塘口档案…' })
    try {
      const path = '/units' + (command.method === 'PATCH' ? '/' + encodeURIComponent(command.unit_id) : ''), raw = await (command.method === 'PATCH' ? f.api.patch(path, command.body) : f.api.post(path, command.body))
      if (!active()) return
      const row = unitView(raw)
      if (row.unit_type !== 'POND' || row.station_id !== command.station_id || row.group_id !== command.group_id || (command.method === 'PATCH' && (row.unit_id !== command.unit_id || row.version <= command.body.expected_version))) throw new Error('保存回执尚未确认，请继续确认原请求')
      f.session.save(pendingKey, null); this.command = null; this.setData({ pending: false, saving: false, notice: row.status === 'INACTIVE' ? '塘口档案已停用，可恢复，原记录保留。' : '塘口档案已保存。' })
      if (this.data.canRead) { this.units = [row, ...(this.units || []).filter(x => x.unit_id !== row.unit_id)]; this.ponds.set(this.units); await this.openUnit(row.unit_id) }
      else this.setData({ createdReceipt: row, formOpen: false, selected: null, history: [] })
    } catch (error) {
      if (!active() && !f.sessionExpired(error, scope)) return
      if ([401, 403].includes(error.status)) { this.fail(error, scope, sequence); return }
      const known = error.status >= 400 && error.status < 500 && error.retryable !== true
      if (known) {
        const failed = f.session.load(failedKey, [])
        if (!failed.some(row => row.body.client_command_id === command.body.client_command_id)) failed.push({ ...command, command_id: command.body.client_command_id, error: chinese(displayError(error)), failed_at: new Date().toISOString() })
        try { f.session.save(failedKey, failed) } catch (_) { this.setData({ error: '失败记录尚未保存，原请求保留；请恢复本机空间后再核对。' }); return }
        this.setData({ failedCommands: failed })
        try { f.session.save(pendingKey, null) } catch (_) { this.setData({ error: '失败草稿已保留，请重新读取后核对原请求。' }); return }
        this.command = null; this.setData({ pending: false })
      }
      this.setData({ error: chinese(displayError(error)) || '保存结果尚未确认', notice: known ? '请重新读取档案后核对；本次未覆盖新版本。' : '请求结果尚未确认，请继续确认原请求，不要重复新建。' })
    } finally { if (this.mutation === attempt) { this.mutation = null; if (this.current(scope, sequence)) this.setData({ saving: false }) } }
  }
})
