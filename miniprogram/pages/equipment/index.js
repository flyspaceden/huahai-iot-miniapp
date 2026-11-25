const {displayError}=require('../../services/labels')
const f = require('../../services/farm')
const inputDraft = require('../../services/input-draft')
const recordTime = require('../../services/record-time')
const root = '/collection', pendingKey = 'collection-command-v1'
const actions = { REGISTER: ['register', '确认登记探头'], DEPLOY: ['deploy', '整盒换塘'], TRANSFER: ['transfer', '更换盒子'], CORRECT: ['correct', '更正登记'], VOID: ['void', '撤销登记'], REVIEW: ['review', '事后复核'], CONTROL_PAUSE: ['control_pause', '暂停原控制关系'], CONTROL_RECONFIRM: ['control_reconfirm', '重新确认控制关系'] }
const labels = { POSTED: '已登记', VOIDED: '已撤销', PENDING: '待复核', EXEMPT: '本人提交，免复核', VERIFIED: '复核无误', NEEDS_CORRECTION: '需要更正', PENDING_CONFIGURATION: '待更新配置', REQUIRES_ADMISSION: '待完成设备准入', WAITING_DEVICE: '等待设备同步', APPLIED: '设备已应用', NOT_CONFIGURED: '尚未配置', PAUSED: '控制关系已暂停', RECONFIRMED: '控制关系已确认', DEPLOY: '整盒换塘', REGISTER: '探头登记', TRANSFER: '探头换盒', CORRECT: '登记更正', VOID: '登记撤销' }
const metrics = { 41201: '水温', 41202: '酸碱度（pH）', 41203: '浊度', 41204: '电导率', 41206: '溶解氧', 41207: '氨氮', 41208: '亚硝酸盐', 41209: '蓝绿藻浓度' }
const text = value => typeof value === 'string' ? value : ''
const id = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value)
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const expectedValid = value => Array.isArray(value) && value.length > 0 && value.length <= 8 && value.every(row => row && ['GATEWAY', 'SENSOR'].includes(row.kind) && id(row.id) && Number.isSafeInteger(row.version) && row.version >= 0) && new Set(value.map(row => row.kind + ':' + row.id)).size === value.length
const technicalRef = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)
const candidateValid = row => row && technicalRef(row.technical_asset_id) && technicalRef(row.bus_id) && Number.isInteger(row.modbus_address) && row.modbus_address >= 1 && row.modbus_address <= 247
const targetCandidates = (target, source) => (target && target.registration_candidates || []).filter(row => candidateValid(row) && (row.physical_asset_id === null || id(source && (source.physical_asset_id || source.equipment_id)) && row.physical_asset_id === (source.physical_asset_id || source.equipment_id)))
const registerCandidates = source => (source.registration_candidates || []).filter(row => candidateValid(row) && (row.registration_state === 'NEW' && row.physical_asset_id === null || row.registration_state === 'RESTORABLE' && id(row.physical_asset_id) && expectedValid(row.expected)))
function mergeExpected(expected, extra) { if (extra.length && !expectedValid(extra)) throw new Error('设备版本未确认，请重新读取'); for (const row of extra) { const old = expected.find(item => item.kind === row.kind && item.id === row.id); if (old && old.version !== row.version) throw new Error('设备版本已变化，请重新读取'); if (!old) expected.push({ ...row }) } if (!expectedValid(expected)) throw new Error('设备版本未确认，请重新读取') }
const message = error => displayError(error,'操作未完成，请重新读取后核对')
const status = value => labels[typeof value === 'string' ? value : value && (value.status || value.state)] || '状态待核对'
const zone = row => text(row && row.business_timezone) || text(row && row.current_deployment && row.current_deployment.business_timezone) || 'UNKNOWN'
function time(value, timeZone) { const view = recordTime.inspect(value, timeZone && timeZone !== 'UNKNOWN' ? timeZone : 'UTC'); return view.displayLabel || '时间待核对' }
function place(row) { const d = row && (row.current_deployment || row); return d ? [d.station_name, d.unit_code, d.unit_name].filter(Boolean).join(' / ') || (d.unit_id ? '塘名待读取' : '尚未登记塘') : '尚未登记塘' }
const needsReview = row => row && row.discrepancy && row.discrepancy.state === 'NEEDS_REVIEW'
function registrationOutputs(row) {
  const current = row && row.current_installation, ids = current && current.channel_instance_ids
  if (!row || row.kind !== 'SENSOR' || needsReview(row) || !current || current.resolution_state !== 'RESOLVED' || !id(current.gateway_id) || !Array.isArray(ids) || !ids.length || !ids.every(id) || new Set(ids).size !== ids.length) return []
  const matches = ids.map(key => (Array.isArray(row.channels) ? row.channels : []).filter(channel => channel && channel.channel_instance_id === key && channel.gateway_id === current.gateway_id))
  return matches.every(rows => rows.length === 1) ? matches.map(([channel], index) => ({ id: ids[index], label: channel.metric_name || channel.name || metrics[channel.metric_code] || '指标名称待核对' })) : []
}
function equipmentView(row) { return { ...row, rowId: row.equipment_id, placeLabel: needsReview(row) ? '归属待核对' : place(row), syncLabel: status(row.technical_sync), controlLabel: status(row.control), identityLabel: row.kind === 'GATEWAY' ? row.managed ? '归属已登记' : '归属待登记' : row.managed ? '已确认实物' : '实物待确认' } }
function changeView(row) { return { ...row, rowId: row.change_id, name: labels[row.change_kind] || '移动登记', placeLabel: row.summary || '', identityLabel: status(row.review_status), occurredLabel: time(row.occurred_at, row.business_timezone), receivedLabel: time(row.received_at, row.business_timezone) } }
function pageValid(value) { if (!value || !Array.isArray(value.items) || typeof value.has_more !== 'boolean' || value.items.length > 1000 || value.has_more && (!text(value.next_cursor) || value.next_cursor.length > 4096)) throw new Error('设备目录未完整读取，请重新读取'); return value }
function pendingPage(value, sensor, window, cursor) {
  const from = Date.parse(recordTime.advanced(value.time_from)), to = Date.parse(recordTime.advanced(value.time_to))
  if (to <= from || to - from > 31 * 86400000 || window && (value.time_from !== window.time_from || value.time_to !== window.time_to) || !Array.isArray(value.items) || value.items.length > 200 || typeof value.has_more !== 'boolean' || value.has_more && (!text(value.next_cursor) || value.next_cursor === cursor || value.next_cursor.length > 4096)) throw new Error('待核对读数未完整读取，请重新读取')
  for (const row of value.items) if (!id(row.event_id) || row.physical_asset_id !== sensor || !id(row.gateway_id) || !technicalRef(row.channel_id) || !Number.isInteger(row.metric_code) || row.value_text !== null && typeof row.value_text !== 'string' || row.metric_name !== null && typeof row.metric_name !== 'string' || row.unit !== null && typeof row.unit !== 'string' || typeof row.source_type !== 'string' || typeof row.data_truth !== 'string' || row.resolution_state !== 'UNPROVEN' || row.collection_reason !== 'COLLECTION_SOURCE_TIMELINE_CONFLICT' || row.read_only !== true || !row.quality_flags || row.quality_flags.control_eligible !== false || typeof row.quality_flags.quality !== 'string' || typeof row.quality_flags.calibration_state !== 'string' || !Array.isArray(row.related_change_ids) || !row.related_change_ids.length || row.related_change_ids.some(value => !id(value)) || Date.parse(recordTime.advanced(row.observed_at)) < from || Date.parse(recordTime.advanced(row.observed_at)) > to || !Number.isFinite(Date.parse(recordTime.advanced(row.received_at)))) throw new Error('待核对读数未完整读取，请重新读取')
}
function gatewayStates(row, gatewayLabels = {}) {
  const gateways = row.resources.filter(resource => resource.kind === 'GATEWAY').map(resource => resource.id)
  for (const [field, key] of [['technical_sync', 'status'], ['control', 'state']]) { const map = row[field]; if (!map || Array.isArray(map) || typeof map !== 'object' || Object.keys(map).length !== gateways.length || gateways.some(value => !map[value] || typeof map[value][key] !== 'string')) throw new Error('保存结果尚未确认，请确认原请求') }
  return gateways.map(key => ({ key, title: typeof gatewayLabels[key] === 'string' ? gatewayLabels[key] : '关联盒子', syncLabel: status(row.technical_sync[key]), controlLabel: status(row.control[key]) }))
}
function receiptValid(row, command) {
  if (!row || !id(row.receipt_id) || !['POSTED', 'VOIDED'].includes(row.business_effect) || !Number.isSafeInteger(row.revision) || row.revision < 1 || !expectedValid(row.resources)) return false
  const expected = command.body.expected, extra = row.resources.filter(actual => !expected.some(prior => prior.kind === actual.kind && prior.id === actual.id))
  if (expected.some(prior => !row.resources.some(actual => actual.kind === prior.kind && actual.id === prior.id && actual.version >= prior.version)) || (command.action === 'REGISTER' && !command.body.physical_asset_id ? extra.length !== 1 || extra[0].kind !== 'SENSOR' : extra.length > 0)) return false
  gatewayStates(row); return true
}
function commandValid(command, scope) { return command && command.userId === scope.userId && command.organizationId === scope.organizationId && actions[command.action] && typeof command.attempted === 'boolean' && /^\/collection\/(gateways\/[\w-]+\/(deployment-moves|control-pauses|control-reconfirmations)|sensor-assets\/(registrations|[\w-]+\/transfers)|changes\/[\w-]+\/(corrections|voids|reviews))$/.test(command.path) && id(command.body && command.body.client_command_id) && expectedValid(command.body.expected) && text(command.body.reason).trim() }
Page({
  data: { available: false, permissions: {}, canRead: false, canChanges: false, catalogActions: [], sourceAction: '', kind: 'GATEWAY', rows: [], shownRows: [], selected: null, loading: false, detailLoading: false, saving: false, error: '', notice: '', cursor: '', search: '', operation: '', operationLabel: '', actionButtons: [], form: { occurredAt: '', reason: '', targetId: '', stationId: '', busId: '', address: '', candidate: '', targetMode: 'NEW', targetCandidate: '', decision: 'VERIFIED' }, optionsReady: false, needsOptions: false, showTime: false, showTarget: false, showTransfer: false, showRegister: false, showReview: false, timeZone: 'UNKNOWN', timeStationName: '', targetLabel: '', stationLabel: '', inheritedPlace: '', busLabel: '', candidateLabel: '', targetCandidateLabel: '', pending: false, canRetry: false, receipt: null, outputs: [], history: [], discrepancyReview: false, relatedChanges: [], canPendingReadings: false, readingsOpen: false, readingsLoading: false, readingsRows: [], readingsCursor: '', readingsFrom: '', readingsTo: '', readingsWindow: null, readingsError: '', readingsZone: 'UNKNOWN', pickerOpen: false, pickerTitle: '', pickerRows: [], pickerIndex: 0, pickerTicket: 0 },
  onLoad() { this.readingSequence = 0; this.readingBusy = false; this.sequence = 0; this.optionSequence = 0; this.detailSequence = 0 },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { if (this.searchFilter) this.searchFilter.cancel(); this.clearReadings(); this.hidden = true; this.sequence++; this.detailSequence++; this.optionSequence++; this.mutation = null; this.cancelPicker(); this.setData({ saving: false }) },
  onUnload() { this.onHide(); this.unloaded = true },
  current(scope, ticket) { return same(scope) && ticket === this.sequence && !this.hidden && !this.unloaded },
  clearReadings() { this.readingSequence = (this.readingSequence || 0) + 1; this.readingBusy = false; this.setData({ canPendingReadings: false, readingsOpen: false, readingsLoading: false, readingsRows: [], readingsCursor: '', readingsFrom: '', readingsTo: '', readingsWindow: null, readingsError: '', readingsZone: 'UNKNOWN' }) },
  reviewSource() { return [this.rawSelected, this.options && this.options.source, this.options && this.options.change].find(needsReview) },
  reviewData() { const source = this.reviewSource(); return { discrepancyReview: !!source, relatedChanges: this.data.canRead && source && Array.isArray(source.discrepancy.change_ids) ? source.discrepancy.change_ids.filter(id).map((id, index) => ({ id, label: (this.data.permissions['collection.correct'] ? '核对更正记录 ' : '查看关联记录 ') + (index + 1) })) : [] } },
  failureCurrent(error, scope, ticket) { return ticket === this.sequence && !this.hidden && !this.unloaded && (same(scope) || f.sessionExpired(error, scope)) },
  renderScroll(selector, guard) { if (typeof wx.pageScrollTo !== 'function') return; this.setData({}, () => { if (this.ready() && guard()) wx.pageScrollTo({ selector, duration: 220 }) }) },
  ready() { return this.data.available && this.generation === f.session.snapshot().generation && !this.hidden && !this.unloaded },
  allowed(action, row = this.rawSelected) { return Boolean(this.ready() && actions[action] && this.data.permissions['collection.' + actions[action][0]] && row && Array.isArray(row.allowed_actions) && row.allowed_actions.includes(action)) },
  deny(error) { this.clearReadings(); this.sequence++; this.mutation = null; this.detailSequence++; this.optionSequence++; this.rawSelected = null; this.options = null; this.cancelPicker(); this.setData({ available: false, permissions: {}, canRead: false, canChanges: false, catalogActions: [], sourceAction: '', optionsReady: false, cursor: '', rows: [], shownRows: [], selected: null, actionButtons: [], operation: '', receipt: null, outputs: [], history: [], discrepancyReview: false, relatedChanges: [], loading: false, detailLoading: false, saving: false, canRetry: false, error: message(error) || '当前账号没有这项权限' }) },
  async reload() {
    if (!f.requireCompany(this)) { this.deny(new Error('请先登录并选择公司')); return }
    this.clearReadings(); const scope = f.session.snapshot(), ticket = ++this.sequence; this.generation = scope.generation
    this.detailSequence++; this.optionSequence++; this.rawSelected = null; this.options = null; this.cancelPicker()
    this.setData({ available: false, permissions: {}, loading: true, detailLoading: false, selected: null, rows: [], shownRows: [], operation: '', actionButtons: [], receipt: null, outputs: [], history: [], discrepancyReview: false, relatedChanges: [], error: '', notice: '', cursor: '', saving: false })
    try {
      const boot = await f.api.get('/bootstrap'); if (!this.current(scope, ticket)) return
      const codes = boot && boot.member && boot.member.permissions
      if (!Array.isArray(codes)) throw new Error('权限未完整读取，请重新读取')
      f.session.save('bootstrap', boot)
      const permissions = f.permissionState(boot), available = Boolean(boot.capabilities && boot.capabilities.collection) && codes.some(code => code === 'collection.read' || Object.values(actions).some(([action]) => code === 'collection.' + action))
      const command = f.session.load(pendingKey, null), invalidCommand = command !== null && !commandValid(command, scope); this.command = commandValid(command, scope) ? command : null
      const canRead = permissions['collection.read'] === true, catalogActions = Object.keys(actions).filter(key => permissions['collection.' + actions[key][0]]).map(key => ({ key, label: actions[key][1] }))
      const sourceAction = catalogActions.some(row => row.key === this.data.sourceAction) ? this.data.sourceAction : (catalogActions[0] || {}).key || ''
      this.setData({ available, permissions, canRead, canChanges: canRead, catalogActions, sourceAction, pending: !!this.command || invalidCommand, canRetry: !!(this.command && permissions['collection.' + actions[this.command.action][0]]), notice: invalidCommand ? '原请求记录无法校验，请先核对已有登记' : this.command ? '上次请求结果尚未确认，请确认原请求' : '' })
      if (!available) { this.setData({ error: '暂无设备换塘权限' }); return }
      await this.loadRows('', scope, ticket)
    } catch (error) { if (this.failureCurrent(error, scope, ticket)) { if ([401, 403].includes(error.status)) this.deny(error); else this.setData({ error: message(error) }) } }
    finally { if (this.current(scope, ticket)) this.setData({ loading: false }) }
  },
  async loadRows(cursor = '', scope = f.session.snapshot(), ticket = this.sequence) {
    if (!this.data.canRead) {
      const action = this.data.sourceAction, result = await f.api.get(root + '/options' + f.query({ kind: action }))
      if (!this.current(scope, ticket) || action !== this.data.sourceAction) return
      if (result.kind !== action || !Array.isArray(result.sources) || result.sources.length > 5000) throw new Error('可操作来源未完整读取，请重新读取')
      const changes = ['CORRECT', 'VOID', 'REVIEW'].includes(action)
      const rows = result.sources.map(row => { const source = row.source_id || row.equipment_id; if (!id(source) || changes && !id(row.change_id)) throw new Error('可操作来源缺少标识，请重新读取'); const item = { ...row, source_id: source, equipment_id: changes ? undefined : source, allowed_actions: [action] }; return changes ? changeView(item) : equipmentView(item) })
      this.setData({ rows, cursor: '' }); this.filterRows(); return
    }
    const kind = this.data.kind, route = kind === 'CHANGES' ? '/changes' : '/equipment'
    const value = pageValid(await f.api.get(root + route + f.query({ kind: kind === 'CHANGES' ? '' : kind, limit: 50, cursor })))
    if (!this.current(scope, ticket) || kind !== this.data.kind) return
    if (value.has_more && value.next_cursor === cursor) throw new Error('设备目录分页未完成，请重新读取')
    const rows = value.items.map(kind === 'CHANGES' ? changeView : equipmentView)
    if (rows.some(row => !id(row.rowId))) throw new Error('设备目录不完整，请重新读取')
    const old = cursor ? this.data.rows : []
    if (old.length + rows.length > 5000) throw new Error('设备目录过多，请缩小范围')
    this.setData({ rows: old.concat(rows.filter(row => !old.some(prior => prior.rowId === row.rowId))), cursor: value.has_more ? value.next_cursor : '' }); this.filterRows()
  },
  async more() { if (!this.ready() || this.data.loading || this.data.saving || this.data.pending || !this.data.cursor) return; const scope = f.session.snapshot(), ticket = this.sequence; this.setData({ loading: true, error: '' }); try { await this.loadRows(this.data.cursor, scope, ticket) } catch (error) { if (this.failureCurrent(error, scope, ticket)) { if ([401, 403].includes(error.status)) this.deny(error); else this.setData({ error: message(error) }) } } finally { if (this.current(scope, ticket)) this.setData({ loading: false }) } },
  async tab(event) { const kind = event.currentTarget.dataset.kind; if (!this.ready() || !['GATEWAY', 'SENSOR', 'CHANGES'].includes(kind) || kind === 'CHANGES' && !this.data.canChanges || this.data.saving || this.data.pending || kind === this.data.kind) return; this.setData({ kind, search: '' }); return this.reload() },
  async sourceAction(event) { const action = event.currentTarget.dataset.action; if (!this.ready() || this.data.canRead || this.data.loading || this.data.saving || this.data.pending || !this.data.catalogActions.some(row => row.key === action)) return; this.setData({ sourceAction: action, search: '' }); return this.reload() },
  filterRows() { const search = this.data.search.trim().toLowerCase(); this.setData({ shownRows: this.data.rows.filter(row => [row.name, row.placeLabel, row.identityLabel].join(' ').toLowerCase().includes(search)) }) },
  // 搜索框：按键只记搜索词，停顿后再筛列表（打字期间保留旧列表，不每键重渲染）；键盘“搜索”立即筛
  search(event) { this.setData({ search: text(event.detail.value) }); (this.searchFilter || (this.searchFilter = inputDraft.debounce(() => this.filterRows(), inputDraft.SEARCH_FILTER_DELAY))).schedule() },
  applySearch() { if (this.searchFilter) this.searchFilter.cancel(); this.filterRows() },
  async open(event) {
    if (!this.ready() || this.data.loading || this.data.saving || this.data.pending) return
    const related = event.currentTarget.dataset.change, source = this.reviewSource()
    if (related && (!this.data.canRead || !source || !source.discrepancy.change_ids.includes(related))) return
    const row = related ? { rowId: related } : this.data.rows.find(item => item.rowId === event.currentTarget.dataset.id); if (!row) return
    this.clearReadings(); const scope = f.session.snapshot(), ticket = this.sequence, detail = ++this.detailSequence; this.optionSequence++; this.cancelPicker(); this.rawSelected = null; this.options = null
    this.setData({ detailLoading: true, selected: null, operation: '', actionButtons: [], outputs: [], history: [], discrepancyReview: false, relatedChanges: [], error: '' })
    try {
      const route = related || this.data.kind === 'CHANGES' ? '/changes/' : this.data.kind === 'GATEWAY' ? '/equipment/gateways/' : '/equipment/sensors/'
      const value = this.data.permissions['collection.read'] ? await f.api.get(root + route + encodeURIComponent(row.rowId)) : row
      if (!this.current(scope, ticket) || detail !== this.detailSequence) return
      if ((value.change_id || value.equipment_id) !== row.rowId || this.data.canRead && !expectedValid(value.expected)) throw new Error('设备当前依据不完整，请重新读取')
      this.rawSelected = value
      this.setData({ ...(related ? { kind: 'CHANGES', rows: [], shownRows: [], cursor: '' } : {}), ...this.reviewData(), canPendingReadings: value.kind === 'SENSOR' && this.data.canRead && this.data.permissions['iot.telemetry.read'] === true, selected: value.change_id ? changeView(value) : equipmentView(value), actionButtons: Object.keys(actions).filter(key => this.allowed(key, value)).map(key => ({ key, label: actions[key][1] })), outputs: registrationOutputs(value), history: this.data.canRead ? (value.deployments || value.installations || []).map(item => ({ ...item, placeLabel: place(item), fromLabel: time(item.valid_from, item.business_timezone || zone(value)), untilLabel: item.valid_until ? time(item.valid_until, item.business_timezone || zone(value)) : '当前有效' })) : [] })
      this.renderScroll('#equipment-detail', () => this.current(scope, ticket) && detail === this.detailSequence && this.rawSelected === value)
    } catch (error) { if (this.failureCurrent(error, scope, ticket) && detail === this.detailSequence) { if ([401, 403].includes(error.status)) this.deny(error); else this.setData({ error: message(error) }) } }
    finally { if (this.current(scope, ticket) && detail === this.detailSequence) this.setData({ detailLoading: false }) }
  },
  async start(event) {
    const action = event.currentTarget.dataset.action
    if (!this.allowed(action) || this.data.loading || this.data.detailLoading || this.data.saving || this.data.pending || this.hidden || this.unloaded) return
    const selected = this.rawSelected, needsOptions = true, showTime = ['REGISTER', 'DEPLOY', 'TRANSFER', 'CORRECT'].includes(action)
    this.optionSequence++; this.options = null; this.cancelPicker()
    this.setData({ operation: action, operationLabel: actions[action][1], needsOptions, optionsReady: false, showTime, showTarget: false, showTransfer: false, showRegister: false, showReview: action === 'REVIEW', form: { occurredAt: action === 'CORRECT' ? selected.occurred_at : new Date().toISOString(), reason: '', targetId: '', stationId: '', busId: '', address: '', candidate: '', targetMode: 'NEW', targetCandidate: '', decision: 'VERIFIED' }, timeZone: zone(selected), timeStationName: text(selected.station_name), targetLabel: '', stationLabel: '', inheritedPlace: '', busLabel: '', candidateLabel: '', targetCandidateLabel: '', error: '', notice: '' })
    const scope = f.session.snapshot(), ticket = this.sequence, option = this.optionSequence + 1
    await this.loadOptions()
    this.renderScroll('#equipment-form', () => this.current(scope, ticket) && option === this.optionSequence && this.rawSelected === selected && this.data.operation === action && this.allowed(action))
  },
  async loadOptions() {
    const action = this.data.operation, selected = this.rawSelected
    if (!this.allowed(action) || !this.data.needsOptions || this.data.saving || this.data.pending || !selected) return
    const scope = f.session.snapshot(), ticket = this.sequence, option = ++this.optionSequence; this.options = null; this.cancelPicker()
    this.setData({ optionsReady: false, loading: true, error: '', 'form.targetId': '', 'form.stationId': '', 'form.busId': '', 'form.candidate': '', 'form.targetMode': 'NEW', 'form.targetCandidate': '', targetCandidateLabel: '', targetLabel: '', stationLabel: '', inheritedPlace: '', busLabel: '', candidateLabel: '' })
    try {
      const occurred = this.data.showTime ? recordTime.advanced(this.data.form.occurredAt) : '', sourceId = selected.source_id || selected.equipment_id || selected.change_id
      const result = await f.api.get(root + '/options' + f.query({ kind: action, source_id: sourceId, change_id: ['CORRECT', 'VOID', 'REVIEW'].includes(action) ? selected.change_id : '', occurred_at: occurred }))
      if (!this.current(scope, ticket) || option !== this.optionSequence || action !== this.data.operation || selected !== this.rawSelected) return
      if (result.kind !== action || result.source_id !== sourceId || !expectedValid(result.expected) || !result.source || !Array.isArray(result.gateways) || !Array.isArray(result.units) || result.gateways.length + result.units.length > 5000 || result.gateways.some(row => !id(row.gateway_id) || !Number.isSafeInteger(row.version) || !Array.isArray(row.buses)) || result.units.some(row => !id(row.unit_id)) || action === 'REGISTER' && !Array.isArray(result.source.registration_candidates)) throw new Error('可选去向未完整读取，请重新读取')
      this.options = result
      this.setData(this.reviewData())
      const kind = action === 'CORRECT' ? (result.change || selected).change_kind : action
      if (action === 'CORRECT' && result.change && result.change.change_kind === 'TRANSFER' && result.change.target_technical_asset_id) { const original = result.change, target = result.gateways.find(row => row.gateway_id === original.target_gateway_id), candidate = targetCandidates(target, result.source).find(row => row.technical_asset_id === original.target_technical_asset_id); if (candidate) this.setData({ 'form.targetId': target.gateway_id, 'form.targetMode': 'EXISTING', 'form.targetCandidate': candidate.technical_asset_id, 'form.busId': candidate.bus_id, 'form.address': String(candidate.modbus_address), targetLabel: target.name, inheritedPlace: place(target), targetCandidateLabel: candidate.name, busLabel: candidate.bus_id }) }
      this.setData({ optionsReady: true, timeZone: zone(result.source), timeStationName: text(result.source.station_name), showTarget: kind === 'DEPLOY' || kind === 'TRANSFER', showTransfer: kind === 'TRANSFER', showRegister: action === 'REGISTER' })
    } catch (error) { if (this.failureCurrent(error, scope, ticket) && option === this.optionSequence) { if ([401, 403].includes(error.status)) this.deny(error); else this.setData({ error: message(error) }) } }
    finally { if (this.current(scope, ticket) && option === this.optionSequence) this.setData({ loading: false }) }
  },
  input(event) { const field = event.currentTarget.dataset.field; if (!this.data.pending && this.allowed(this.data.operation) && ['reason', 'address'].includes(field) && (field !== 'address' || this.data.form.targetMode !== 'EXISTING')) this.setData({ ['form.' + field]: text(event.detail.value) }) },
  timeChange(event) { if (this.data.saving || this.data.pending || !this.allowed(this.data.operation) || event.detail.value === this.data.form.occurredAt) return; this.setData({ 'form.occurredAt': event.detail.value }); return this.loadOptions() },
  targetMode(event) { const mode = event.currentTarget.dataset.mode; if (this.ready() && this.options && this.data.optionsReady && this.data.showTransfer && !this.data.saving && !this.data.pending && !this.data.loading && ['NEW', 'EXISTING'].includes(mode)) { this.cancelPicker(); this.setData({ 'form.targetMode': mode, 'form.targetCandidate': '', 'form.busId': '', 'form.address': '', targetCandidateLabel: '', busLabel: '' }) } },
  decision(event) { const value = event.currentTarget.dataset.value; if (!this.data.saving && !this.data.pending && ['VERIFIED', 'NEEDS_CORRECTION'].includes(value)) this.setData({ 'form.decision': value }) },
  picker(event) {
    if (!this.ready() || !this.options || !this.data.optionsReady || this.data.loading || this.data.saving || this.data.pending) return
    const kind = event.currentTarget.dataset.kind, target = this.options.gateways.find(row => row.gateway_id === this.data.form.targetId)
    if (kind === 'bus' && this.data.form.targetMode === 'EXISTING' || kind === 'targetCandidate' && this.data.form.targetMode !== 'EXISTING') return
    const rows = kind === 'station' ? [...new Map(this.options.units.map(row => [row.station_id, { value: row.station_id, label: row.station_name || '基地名称待核对' }])).values()] : kind === 'candidate' ? registerCandidates(this.options.source).map(row => ({ ...row, value: row.technical_asset_id, label: [row.registration_state === 'RESTORABLE' ? '恢复原实物' : '', row.name, row.bus_id, '地址' + row.modbus_address, row.channel_count + '项指标'].filter(Boolean).join(' / ') })) : kind === 'targetCandidate' ? targetCandidates(target, this.options.source).map(row => ({ ...row, value: row.technical_asset_id, label: [row.name, row.bus_id, '地址' + row.modbus_address, row.channel_count + '项指标'].join(' / ') })) : kind === 'bus' ? (target && target.buses || []).map(row => ({ value: row.bus_id, label: row.bus_id })) : this.data.showTransfer ? this.options.gateways.map(row => ({ ...row, value: row.gateway_id, label: row.name + ' / ' + place(row) })) : this.options.units.filter(row => row.station_id === this.data.form.stationId).map(row => ({ ...row, value: row.unit_id, label: [row.station_name, row.code, row.name, row.area_value && row.area_value + (row.area_unit || '')].filter(Boolean).join(' / ') }))
    this.pickerContext = { kind, option: this.optionSequence, operation: this.data.operation, generation: f.session.snapshot().generation, sequence: this.sequence }
    this.setData({ pickerOpen: true, pickerTitle: kind === 'station' ? '选择目标基地' : kind === 'candidate' || kind === 'targetCandidate' ? '确认这支实物探头' : kind === 'bus' ? '选择实际接线总线' : this.data.showTransfer ? '选择目标盒子' : '选择目标塘', pickerRows: rows, pickerIndex: 0, pickerTicket: this.data.pickerTicket + 1 })
  },
  cancelPicker() { this.pickerContext = null; this.setData({ pickerOpen: false, pickerRows: [] }) },
  pickerCurrent(event) { const c = this.pickerContext; return c && !this.hidden && !this.unloaded && !this.data.pending && !this.data.saving && c.option === this.optionSequence && c.sequence === this.sequence && c.operation === this.data.operation && c.generation === f.session.snapshot().generation && Number(event.currentTarget.dataset.ticket) === this.data.pickerTicket },
  choosePicker(event) { if (this.pickerCurrent(event)) { const index = Number(event.currentTarget.dataset.index); if (Number.isInteger(index) && this.data.pickerRows[index]) this.setData({ pickerIndex: index }) } },
  confirmPicker(event) { if (!this.pickerCurrent(event)) return; const row = this.data.pickerRows[this.data.pickerIndex], kind = this.pickerContext.kind; if (!row) return; this.cancelPicker(); if (kind === 'station') this.setData({ 'form.stationId': row.value, stationLabel: row.label, 'form.targetId': '', targetLabel: '' }); else if (kind === 'candidate') this.setData({ 'form.candidate': row.value, candidateLabel: row.label }); else if (kind === 'targetCandidate') this.setData({ 'form.targetCandidate': row.value, targetCandidateLabel: row.label, 'form.busId': row.bus_id, 'form.address': String(row.modbus_address), busLabel: row.bus_id }); else if (kind === 'bus') this.setData({ 'form.busId': row.value, busLabel: row.label }); else this.setData({ 'form.targetId': row.value, targetLabel: row.label, inheritedPlace: this.data.showTransfer ? place(row) : '', 'form.busId': '', 'form.address': '', 'form.targetMode': 'NEW', 'form.targetCandidate': '', targetCandidateLabel: '', busLabel: '' }) },
  cancelForm() { if (!this.data.pending && !this.data.saving) { this.optionSequence++; this.options = null; this.cancelPicker(); this.setData({ operation: '', loading: false, optionsReady: false, error: '' }) } },
  async readPending(event) {
    const more = event && event.currentTarget && event.currentTarget.dataset.more === true, selected = this.rawSelected
    if (!this.ready() || !this.data.canRead || !this.data.permissions['iot.telemetry.read'] || !selected || selected.kind !== 'SENSOR' || this.data.saving || this.data.pending || this.readingBusy || more && (!this.data.readingsCursor || !this.data.readingsWindow)) return
    const scope = f.session.snapshot(), ticket = this.sequence, detail = this.detailSequence, reading = ++this.readingSequence, sensor = selected.equipment_id, cursor = more ? this.data.readingsCursor : '', window = more ? this.data.readingsWindow : null, previous = more ? this.data.readingsRows : []
    this.readingBusy = true; this.setData({ readingsOpen: true, readingsLoading: true, readingsError: '', readingsZone: zone(selected), ...(more ? {} : { readingsRows: [], readingsCursor: '', readingsWindow: null }) })
    const active = error => (error ? this.failureCurrent(error, scope, ticket) : this.current(scope, ticket)) && detail === this.detailSequence && reading === this.readingSequence && this.rawSelected === selected
    try {
      const from = window ? window.time_from : this.data.readingsFrom, to = window ? window.time_to : this.data.readingsTo, query = { limit: 50, cursor }
      if (from || to) { const start = Date.parse(recordTime.advanced(from)), end = Date.parse(recordTime.advanced(to)); if (end <= start || end - start > 31 * 86400000) throw new Error('请选择不超过31天的完整时间窗'); query.time_from = from; query.time_to = to }
      const value = await f.api.get(root + '/equipment/sensors/' + encodeURIComponent(sensor) + '/pending-readings' + f.query(query))
      if (!active()) return
      pendingPage(value, sensor, window, cursor)
      if (from && to && (Date.parse(recordTime.advanced(value.time_from)) !== Date.parse(recordTime.advanced(from)) || Date.parse(recordTime.advanced(value.time_to)) !== Date.parse(recordTime.advanced(to)))) throw new Error('待核对读数时间窗已变化，请重新读取')
      const rows = previous.concat(value.items.map(row => ({ ...row, rowKey: row.event_id + ':' + row.gateway_id + ':' + row.channel_id, metricLabel: row.metric_name || metrics[row.metric_code] || '指标待核对', valueLabel: row.value_text === null ? '缺测' : row.value_text + (row.unit || ''), observedLabel: time(row.observed_at, zone(selected)), qualityLabel: row.quality_flags.quality === 'GOOD' ? '数据质量正常' : '数据质量待核对', calibrationLabel: row.quality_flags.calibration_state === 'VERIFIED' ? '校准已核验' : '校准待核验' })))
      if (rows.length > 5000 || new Set(rows.map(row => row.rowKey)).size !== rows.length) throw new Error('待核对读数过多或分页重复，请缩小时间窗重新读取')
      this.setData({ readingsRows: rows, readingsCursor: value.has_more ? value.next_cursor : '', readingsFrom: value.time_from, readingsTo: value.time_to, readingsWindow: { time_from: value.time_from, time_to: value.time_to } })
    } catch (error) { if (active(error)) { if ([401, 403].includes(error.status)) this.deny(error); else if (error.reason_code === 'CURSOR_INVALID') this.setData({ readingsRows: [], readingsCursor: '', readingsWindow: null, readingsError: '移接登记已变化，请重新读取待核对读数' }); else this.setData({ readingsError: message(error) }) } }
    finally { if (active()) { this.readingBusy = false; this.setData({ readingsLoading: false }) } }
  },
  readingTime(event) { const field = event.currentTarget.dataset.field; if (!this.ready() || !this.data.canPendingReadings || this.data.readingsLoading || this.data.saving || !['readingsFrom', 'readingsTo'].includes(field)) return; this.readingSequence++; this.setData({ [field]: event.detail.value, readingsRows: [], readingsCursor: '', readingsWindow: null, readingsError: '' }) },
  async submit() {
    const action = this.data.operation, selected = this.rawSelected, form = this.data.form, options = this.options
    if (!this.allowed(action) || !selected || this.data.loading || this.data.detailLoading || this.data.saving || this.data.pending || this.hidden || this.unloaded || this.data.needsOptions && !this.data.optionsReady) return
    try {
      // 长度上限由输入框原生 maxlength 控制，提交时仍按原上限截断
      const reasonText = form.reason.slice(0, 2000).trim()
      if (!reasonText) throw new Error('请填写原因')
      const expected = JSON.parse(JSON.stringify(options ? options.expected : selected.expected)), body = { client_command_id: f.uuid(), reason: reasonText, expected }
      let path, kind = action === 'CORRECT' ? (options.change || selected).change_kind : action
      if (this.data.showTime) body.occurred_at = recordTime.advanced(form.occurredAt)
      if (kind === 'DEPLOY') { const target = options.units.find(row => row.unit_id === form.targetId); if (!target) throw new Error('请选择目标塘'); body.target_unit_id = target.unit_id }
      if (kind === 'TRANSFER') {
        const target = options.gateways.find(row => row.gateway_id === form.targetId), candidate = form.targetMode === 'EXISTING' ? targetCandidates(target, options.source).find(row => row.technical_asset_id === form.targetCandidate) : undefined
        if (form.targetMode === 'EXISTING' && !candidate) throw new Error('请明确选择目标已配置的这支探头')
        const busId = candidate ? candidate.bus_id : form.busId, addressText = candidate ? String(candidate.modbus_address) : form.address.slice(0, 3), address = Number(addressText)
        if (!target || !Number.isSafeInteger(target.version) || !target.buses.some(row => row.bus_id === busId) || !/^\d+$/.test(addressText) || !Number.isInteger(address) || address < 1 || address > 247) throw new Error('请选择目标盒、实际总线和1至247的实际地址')
        body.target_gateway_id = target.gateway_id; body.target_bus_id = busId; body.target_modbus_address = address
        mergeExpected(expected, [{ kind: 'GATEWAY', id: target.gateway_id, version: target.version }]); mergeExpected(expected, candidate && candidate.expected || []); if (candidate) body.target_technical_asset_id = candidate.technical_asset_id
        { body.source_config_revision = options.source.config_revision; body.target_config_revision = target.config_revision; if (![body.source_config_revision, body.target_config_revision].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error('盒子配置版本未确认，请重新读取') }
      }
      if (action === 'REGISTER') { const candidate = registerCandidates(options.source).find(row => row.technical_asset_id === form.candidate); if (!candidate) throw new Error('请选择并确认实际探头'); if (!Number.isSafeInteger(options.source.config_revision) || options.source.config_revision < 1) throw new Error('配置版本未确认，请重新读取'); body.gateway_id = options.source_id; body.config_revision = options.source.config_revision; body.technical_asset_id = candidate.technical_asset_id; if (candidate.registration_state === 'RESTORABLE') { mergeExpected(expected, candidate.expected); if (!expected.some(row => row.kind === 'SENSOR' && row.id === candidate.physical_asset_id) || !expected.some(row => row.kind === 'GATEWAY' && row.id === options.source_id)) throw new Error('原实物版本未确认，请重新读取'); body.physical_asset_id = candidate.physical_asset_id } path = '/sensor-assets/registrations' }
      else if (action === 'DEPLOY') path = '/gateways/' + selected.equipment_id + '/deployment-moves'
      else if (action === 'TRANSFER') path = '/sensor-assets/' + selected.equipment_id + '/transfers'
      else if (['CORRECT', 'VOID', 'REVIEW'].includes(action)) { path = '/changes/' + selected.change_id + '/' + ({ CORRECT: 'corrections', VOID: 'voids', REVIEW: 'reviews' })[action]; if (action === 'REVIEW') body.decision = form.decision }
      else { path = '/gateways/' + selected.equipment_id + '/' + (action === 'CONTROL_PAUSE' ? 'control-pauses' : 'control-reconfirmations'); if (action === 'CONTROL_RECONFIRM') { const snapshot = options.source.control && options.source.control.confirmation_snapshot; if (!snapshot || !id(snapshot.unit_id) || !Number.isSafeInteger(snapshot.generation) || !Number.isSafeInteger(snapshot.deployment_version) || !/^[a-f0-9]{64}$/i.test(snapshot.equipment_set_hash)) throw new Error('控制关系未完整读取，请重新读取'); for (const field of ['generation', 'deployment_version', 'unit_id', 'equipment_set_hash']) body[field] = snapshot[field] } }
      const gatewayLabels = {}
      for (const resource of expected.filter(row => row.kind === 'GATEWAY')) { const candidate = options && options.gateways.find(row => row.gateway_id === resource.id); gatewayLabels[resource.id] = candidate ? candidate.name : selected.kind === 'GATEWAY' && selected.equipment_id === resource.id ? selected.name : '关联盒子' }
      if (options && options.source.gateway_id) gatewayLabels[options.source.gateway_id] = '源盒 · ' + (gatewayLabels[options.source.gateway_id] || '关联盒子')
      if (body.target_gateway_id) gatewayLabels[body.target_gateway_id] = '目标盒 · ' + (gatewayLabels[body.target_gateway_id] || '关联盒子')
      const scope = f.session.snapshot(), command = { userId: scope.userId, organizationId: scope.organizationId, action, path: root + path, body, gatewayLabels, attempted: false }
      if (!commandValid(command, scope)) throw new Error('请求依据不完整，请重新读取')
      f.session.save(pendingKey, command); this.command = command; this.setData({ pending: true, canRetry: true }); return this.retry()
    } catch (error) { this.setData({ error: message(error) }) }
  },
  async retry() {
    const scope = f.session.snapshot(), command = this.command, ticket = this.sequence
    if (!commandValid(command, scope) || !this.data.available || !this.data.permissions['collection.' + actions[command.action][0]] || this.data.saving || this.data.loading || this.hidden || this.unloaded) return
    this.clearReadings(); const mutation = {}; this.mutation = mutation; this.detailSequence++; this.optionSequence++; this.cancelPicker(); this.setData({ saving: true, error: '' })
    let stage = 'RECEIPT'
    try {
      let result
      if (command.attempted) { try { result = await f.api.get('/sync/receipts/' + encodeURIComponent(command.body.client_command_id)) } catch (error) { if (error.status !== 404) throw error } }
      if (!same(scope) || this.mutation !== mutation || this.hidden || this.unloaded) return
      if (!result) { stage = 'WRITE'; command.attempted = true; f.session.save(pendingKey, command); result = await f.api.post(command.path, command.body) }
      if (!same(scope)) return
      if (!receiptValid(result, command)) throw new Error('保存结果尚未确认，请确认原请求')
      if (this.command !== command) return
      f.session.save(pendingKey, null); this.command = null
      if (this.hidden || this.unloaded || this.mutation !== mutation) return
      this.rawSelected = null; this.options = null
      this.setData({ pending: false, canRetry: false, operation: '', selected: null, actionButtons: [], rows: [], shownRows: [], cursor: '', discrepancyReview: false, relatedChanges: [], receipt: { businessLabel: status(result.business_effect), reviewLabel: status(result.review_status), states: gatewayStates(result, command.gatewayLabels) }, notice: '原请求已保存，请重新读取设备' })
    } catch (error) {
      if (!this.failureCurrent(error, scope, ticket) || this.mutation !== mutation) return
      const known = stage === 'WRITE' && error.status >= 400 && error.status < 500 && ![401, 403, 408, 429].includes(error.status)
      if (known) { f.session.save(pendingKey, null); this.command = null; this.options = null; this.setData({ pending: false, optionsReady: false, canRetry: false }) }
      if ([401, 403].includes(error.status)) this.deny(error)
      else this.setData({ error: error.status === 409 ? '设备关系已变化，请重新读取后核对；本次没有覆盖新登记' : message(error), notice: known ? '' : '结果尚未确认，请确认原请求，勿另建一次移动' })
    } finally { if (same(scope) && this.mutation === mutation && !this.hidden && !this.unloaded) this.setData({ saving: false }) }
  }
})
