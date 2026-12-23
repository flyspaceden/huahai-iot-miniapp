const {displayError}=require('../../services/labels')
const f = require('../../services/farm')
const { createList, listEvents, blank } = require('../../services/list-view')

const states = { AUTO_CREATED: '已建档', CREATED: '已建档', MATCHED: '已匹配', NEEDS_REVIEW: '待核对', CORRECTED: '已更正', KEPT_EXISTING: '保留原档案', IGNORED: '已忽略' }
const jobs = { QUEUED: '等待识别', RUNNING: '正在识别', SUCCEEDED: '已整理', FAILED_BEFORE_ATTEMPT: '暂未完成识别', UNKNOWN: '未取得可用识别结果', HELD_PERMISSION: '等待负责人核对' }
const reasons = { AREA_CONFLICT: '图中面积与档案不同', STRUCTURE_TYPE_CONFLICT: '塘口档案待核对', DEFAULT_GROUP_REQUIRED: '所属管理组待核对', GROUP_REQUIRED: '所属管理组待核对', CREATE_AUTHORITY_REQUIRED: '等待负责人核对', UNIT_CREATE_FORBIDDEN: '等待负责人核对', DUPLICATE_CODE_IN_IMAGE: '图中塘号重复', CODE_DUPLICATE: '图中塘号重复', DUPLICATE_CODE: '图中塘号重复', UNREADABLE_CODE: '塘号待核对', CODE_UNREADABLE: '塘号待核对', UNREADABLE_AREA: '面积待核对', AREA_UNREADABLE: '面积待核对', AREA_REQUIRES_CONFIRMATION: '面积待核对', AREA_TEXT_REQUIRES_REVIEW: '面积待核对', AREA_UNIT_TEXT_MISMATCH: '面积单位待核对', AREA_UNIT_UNREADABLE: '面积单位待核对' }
const text = value => typeof value === 'string' ? value : ''
const commandKey = 'pond-map-command-v1'
const failedKey = 'pond-map-failed-v1'
const chinese = value => displayError(text(value),'')
const jobLabel = job => job && job.state === 'SUCCEEDED' && job.apply_state === 'PENDING' ? '正在整理结果' : job ? chinese(job.status_label) || jobs[job.state] || '等待负责人核对' : '尚未识别'
function jobMessage(job, count) {
  if (job && job.state === 'SUCCEEDED') {
    if (job.apply_state === 'PENDING') return '正在整理塘号与面积'
    if (!count) return '未识别到塘号和面积'
  }
  return job ? chinese(job.status_message) || ({ QUEUED: '等待识别塘号与面积', RUNNING: '正在识别塘号与面积', UNKNOWN: '原图已保存，本次没有可用的塘号和面积。', FAILED_BEFORE_ATTEMPT: '本次识别未开始，可稍后重新发起。', HELD_PERMISSION: '请联系场长或公司超级管理员核对识别权限。', SUCCEEDED: '可查看图中塘号与面积。' })[job.state] || '请联系场长或公司超级管理员核对。' : '原图已保存，尚未发起识别。'
}
const jobPending = job => Boolean(job && (['QUEUED', 'RUNNING'].includes(job.state) || (job.state === 'SUCCEEDED' && job.apply_state === 'PENDING')))
const sameOwner = (scope, value) => value && value.owner_user_id === scope.userId && value.owner_organization_id === scope.organizationId
reasons.DUPLICATE_IMAGE_LOCATION = '不同塘号的原图位置重复'
reasons.RESULT_FORMAT_REQUIRES_REVIEW = '识别信息不完整，需核对'
reasons.PROVIDER_QUALITY_REQUIRES_REVIEW = '识别质量待核对'
reasons.CROP_LOCATION_INVALID = '原图位置需核对'
reasons.CROP_COVERAGE_REQUIRES_REVIEW = '部分分区未完整识别'
reasons.CROP_OWNERSHIP_CONFLICT = '分区边界标签需核对'
reasons.GLOBAL_UNCERTAINTY_REQUIRES_REVIEW = '整张原图存在识别疑点'
reasons.REGION_UNCERTAINTY_REQUIRES_REVIEW = '该分区存在识别疑点'
reasons.USER_CONFIRMATION_REQUIRED = '请确认塘号和面积'
const issueText = value => Object.prototype.hasOwnProperty.call(reasons, value) ? reasons[value] : (/[\u3400-\u9fff]/.test(text(value)) ? value : '识别信息待核对')
const validBox = box => Array.isArray(box) && box.length === 4 && box.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1) && box[0] < box[2] && box[1] < box[3]
function areaToken(value) {
  if (typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value))) return ''
  const raw = String(value)
  return /^\d+(?:\.\d+)?$/.test(raw) ? raw.replace(/^0+(?=\d)/, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : ''
}
const completeArea = (value, unit) => areaToken(value) !== '' && typeof unit === 'string' && Boolean(unit.trim())
function itemView(row) {
  const unit = row.matched_unit || {}, issues = [...(Array.isArray(row.reason_codes) ? row.reason_codes : []), ...(Array.isArray(row.uncertainties) ? row.uncertainties : [])]
  const raw = text(row.code_text), latest = text(unit.code), recognized = text(row.normalized_code), codeDisplay = latest.trim() ? latest : recognized.trim() ? recognized : raw.trim() ? raw : '塘号待核对'
  const originalArea = text(row.area_text).trim() ? row.area_text : completeArea(row.area_value, row.area_unit) ? row.area_value + ' ' + row.area_unit : ''
  const registeredArea = completeArea(unit.area_value, unit.area_unit) ? unit.area_value + ' ' + unit.area_unit : ''
  const areaUncertain = issues.some(code => ['AREA_TEXT_REQUIRES_REVIEW', 'AREA_UNIT_TEXT_MISMATCH', 'UNREADABLE_AREA', 'AREA_UNREADABLE', 'AREA_REQUIRES_CONFIRMATION', 'AREA_UNIT_UNREADABLE'].includes(code))
  const showOriginalArea = Boolean(originalArea && (areaUncertain || !registeredArea || areaToken(unit.area_value) !== areaToken(row.area_value) || text(unit.area_unit).trim() !== text(row.area_unit).trim()))
  const actions = Array.isArray(row.allowed_actions) ? row.allowed_actions : []
  return { ...row, codeDisplay, originalCode: raw.trim() && raw !== codeDisplay ? raw : '', areaDisplay: registeredArea || (originalArea ? '原识别面积 ' + originalArea : '面积待核对'), registeredArea, originalArea, showOriginalArea, stateDisplay: states[row.state] || '待核对', issueDisplay: [...new Set(issues.map(issueText))].join('；'), canOpen: row.can_open_unit === true && typeof unit.unit_id === 'string' && Boolean(unit.unit_id), canCreate: actions.includes('CREATE'), canCorrectArea: actions.includes('CORRECT_AREA'), canCorrectCode: actions.includes('CORRECT_CODE'), canKeep: actions.includes('KEEP_EXISTING'), canIgnore: actions.includes('IGNORE'), reviewCodeEditable: actions.includes('CREATE') || actions.includes('CORRECT_CODE') }
}
function pageRows(value, cursor, seen) {
  if (!value || !Array.isArray(value.items) || typeof value.has_more !== 'boolean' || value.items.some(row => !row || typeof row.map_id !== 'string' || !row.map_id || typeof row.station_id !== 'string')) throw new Error('塘图目录未完整读取，请重试')
  if (value.has_more && (typeof value.next_cursor !== 'string' || !value.next_cursor || value.next_cursor === cursor || seen.has(value.next_cursor))) throw new Error('塘图目录未读完，请重新读取')
  return value
}

const hasCode = row => row.codeDisplay !== '塘号待核对'
const reviewFields = ['reviewCode', 'reviewArea', 'reviewUnit', 'reviewReason', 'reviewGroupId', 'reviewGroupName']

Page({
  ...listEvents,
  data: { failedCommands: [], session: {}, available: false, unavailable: false, stations: [], groups: [], canUpload: false, canAnalyze: false, canResolve: false, canCorrectCode: false, canRegistry: false, canAssignGroup: false, providerConfigured: false, stationOptions: [{ name: '全部基地', station_id: '' }], stationId: '', stationIndex: 0, stationPickerOpen: false, stationDraftIndex: 0, stationPickerTicket: 0, stationPickerOptions: [], stationPickerTitle: '选择基地', maps: [], filteredMaps: [], hasMore: false, cursor: '', loading: false, loadingMore: false, detailLoading: false, previewLoading: false, error: '', currentMap: null, selectedMapId: '', itemCount: 0, ponds: blank(), selectedItem: null, imageUrl: '', imageFailed: false, imageTicket: 0, boxStyle: '', jobDisplay: '', jobMessage: '', latestJob: null, analysisAllowed: false, uploadOpen: false, uploadTitle: '', uploadStationId: '', uploadStationName: '', uploadGroupId: '', uploadGroupName: '不指定管理组', uploadImage: '', captureBusy: false, mutationBusy: false, pendingKind: '', pendingCanRetry: false, commandMessage: '', reviewCode: '', reviewArea: '', reviewUnit: '', reviewReason: '', reviewGroupId: '', reviewGroupName: '' },
  onLoad(options) {
    this.initialStation = text(options.station_id)
    // 一张图的塘一次读全（最多 1000 口），在本机搜、分批画；没认出塘号的排最后
    this.ponds = createList(this, 'ponds', { name: '塘', unit: '口', batch: 30, id: 'item_id', search: '塘号，如0034', scope: () => f.session.snapshot().generation,
      text: row => [row.codeDisplay, text(row.code_text), text((row.matched_unit || {}).code)],
      filters: [{ key: 'state', label: '状态', of: row => row.stateDisplay }],
      sorts: [{ key: 'code', label: '按塘号', by: row => hasCode(row) ? row.codeDisplay : null }],
      // 清单只传可见字段，避免1000项的原文/疑点被重复传入视图层。
      view: ({ item_id, codeDisplay, areaDisplay, stateDisplay }) => ({ item_id, codeDisplay, areaDisplay, stateDisplay }) })
  },
  // 从塘口详情、选图回来：还是那张图、那口塘，核对时填的内容也还在
  async onShow() {
    this.hidden = false; this.keepReview()
    const mapId = this.data.selectedMapId, item = this.data.selectedItem, generation = this.readGeneration
    await this.reload(false)
    if (!item || this.hidden || this.unloaded || generation !== this.readGeneration || this.data.selectedMapId !== mapId || this.data.selectedItem || !this.chooseItem({ currentTarget: { dataset: { id: item.item_id } } })) return
    this.scrollTo('#map-stage')
  },
  onReachBottom() { if (this.data.currentMap) return this.ponds.more() },
  onHide() { this.hidden = true; this.stopPoll(); this.cancelStationPicker(); this.mutation = null; this.setData({ mutationBusy: false }) },
  scrollTo(selector) { if (typeof wx.pageScrollTo === 'function') this.setData({}, () => { if (!this.hidden && !this.unloaded) wx.pageScrollTo({ selector, duration: 220 }) }) },
  onUnload() { this.onHide(); this.unloaded = true; this.pendingCapture = null; this.captureTicket = (this.captureTicket || 0) + 1; this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1; this.mapItems = [] },
  clearReads(error = '', unavailable = false) {
    this.stopPoll(); this.mutation = null; this.captureTicket = (this.captureTicket || 0) + 1; this.pendingCapture = null; this.uploadFile = null; this.pendingCommand = null
    this.cancelStationPicker()
    this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1
    this.mapItems = []; this.reviewDrafts = null; this.ponds.set([])
    this.setData({ failedCommands: [], available: false, unavailable, stations: [], groups: [], canUpload: false, canAnalyze: false, canResolve: false, canCorrectCode: false, canRegistry: false, canAssignGroup: false, providerConfigured: false, stationOptions: [{ name: '全部基地', station_id: '' }], stationPickerOptions: [], stationId: '', stationIndex: 0, maps: [], filteredMaps: [], hasMore: false, cursor: '', loading: false, loadingMore: false, detailLoading: false, previewLoading: false, currentMap: null, selectedMapId: '', itemCount: 0, selectedItem: null, imageUrl: '', imageFailed: false, boxStyle: '', jobDisplay: '', jobMessage: '', latestJob: null, analysisAllowed: false, uploadOpen: false, uploadTitle: '', uploadStationId: '', uploadStationName: '', uploadGroupId: '', uploadGroupName: '不指定管理组', uploadImage: '', captureBusy: false, mutationBusy: false, pendingKind: '', pendingCanRetry: false, commandMessage: '', reviewCode: '', reviewArea: '', reviewUnit: '', reviewReason: '', reviewGroupId: '', reviewGroupName: '', error })
  },
  handleError(error, scope, sequence, detail) {
    if (sequence !== this.sequence || (detail !== undefined && detail !== this.detailSequence)) return false
    const current = f.session.snapshot(), expired = f.sessionExpired(error, scope)
    if (current.generation !== scope.generation && !expired) return false
    if (error.status === 401 || error.status === 403 && error.reason_code !== 'MEDIA_ACCESS_INVALID') { this.clearReads(displayError(error,'当前公司塘图暂不可访问')); if (expired) this.setData({ session: {} }); return true }
    this.setData({ error: displayError(error,'读取失败，请重试') }); return true
  },
  async reload(resetPoll = true) {
    this.stopPoll(); this.mutation = null
    if (resetPoll !== false) this.pollWindow = null
    this.cancelStationPicker()
    this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1
    const sequence = this.sequence; this.cursors = new Set(); this.mapItems = []
    if (!f.requireCompany(this)) { this.clearReads(); return }
    const scope = f.session.snapshot(), sameCompany = this.readGeneration === scope.generation, keep = sameCompany ? this.data.selectedMapId : '', stationId = (sameCompany ? this.data.stationId : '') || this.initialStation || ''
    if (!sameCompany) { this.reviewDrafts = null; this.captureTicket = (this.captureTicket || 0) + 1; this.pendingCapture = null; this.uploadFile = null; this.setData({ uploadOpen: false, uploadTitle: '', uploadStationId: '', uploadStationName: '', uploadGroupId: '', uploadGroupName: '不指定管理组', uploadImage: '', captureBusy: false, pendingKind: '', commandMessage: '' }) }
    this.readGeneration = scope.generation
    this.setData({ available: true, unavailable: false, loading: false, loadingMore: false, detailLoading: false, previewLoading: false, mutationBusy: false, canUpload: false, canAnalyze: false, canResolve: false, canCorrectCode: false, canRegistry: false, canAssignGroup: false, providerConfigured: false, error: '', maps: [], filteredMaps: [], stations: [], groups: [], stationOptions: [{ name: '全部基地', station_id: '' }], stationIndex: 0, stationId: '', currentMap: null, selectedMapId: '', itemCount: 0, selectedItem: null, imageUrl: '', boxStyle: '', jobDisplay: '', jobMessage: '', latestJob: null, analysisAllowed: false, hasMore: false, cursor: '' })
    const active = () => sequence === this.sequence && scope.generation === f.session.snapshot().generation
    this.setData({ loading: true })
    try {
      const [options, raw] = await Promise.all([f.api.get('/pond-maps/options'), f.api.get('/pond-maps?limit=50')])
      if (!active()) return
      if (!options || !Array.isArray(options.stations) || options.stations.some(row => !row || typeof row.station_id !== 'string' || typeof row.name !== 'string')) throw new Error('基地目录未完整读取，请重试')
      const result = pageRows(raw, '', this.cursors), stationOptions = [{ name: '全部基地', station_id: '' }, ...options.stations], index = Math.max(0, stationOptions.findIndex(row => row.station_id === stationId))
      const caps = options.capabilities || {}, groups = Array.isArray(options.groups) ? options.groups.filter(row => row && typeof row.group_id === 'string' && typeof row.station_id === 'string' && typeof row.name === 'string') : []
      this.initialStation = ''
      this.setData({ stations: options.stations, groups, canUpload: caps.upload === true, canAnalyze: caps.analyze === true, canResolve: caps.resolve === true, canCorrectCode: caps.correct_code === true, canRegistry: Boolean(this.data.permissions && this.data.permissions['structure.unit.read'] === true) || caps.create_unit === true, canAssignGroup: caps.create_unit === true, providerConfigured: caps.provider_configured === true, stationOptions, stationIndex: index, stationId: stationOptions[index].station_id, maps: [...new Map(result.items.map(row => [row.map_id, row])).values()], hasMore: result.has_more, cursor: result.has_more ? result.next_cursor : '' })
      if (caps.upload !== true) {
        const discarded = Boolean(this.pendingCapture || this.data.captureBusy || (this.uploadFile && !this.pendingCommand))
        this.captureTicket = (this.captureTicket || 0) + 1; this.pendingCapture = null; this.uploadFile = null
        this.setData({ captureBusy: false, uploadImage: '', ...(discarded ? { error: '当前上传权限不可用，请重新读取后重新选择原图' } : {}) })
      }
      this.restoreCommand(scope)
      this.filterMaps()
      if (keep && this.data.filteredMaps.some(row => row.map_id === keep)) await this.openMap(keep, false, resetPoll !== false)
    } catch (error) {
      if (!active() && !f.sessionExpired(error, scope)) return
      if (error.status === 404 && sequence === this.sequence) this.clearReads('', true)
      else this.handleError(error, scope, sequence)
    } finally { if (active()) { this.setData({ loading: false }); this.acceptCapturedImage() } }
  },
  filterMaps() { this.setData({ filteredMaps: this.data.maps.filter(row => !this.data.stationId || row.station_id === this.data.stationId).map(row => ({ ...row, stationName: (this.data.stations.find(base => base.station_id === row.station_id) || {}).name || '基地', jobDisplay: jobLabel(row.latest_job) })) }) },
  openStationPicker() {
    if (!this.data.available || this.data.loading || this.readGeneration !== f.session.snapshot().generation) return
    this.openPicker('filter', this.data.stationOptions, this.data.stationIndex, '选择基地')
  },
  openPicker(kind, options, index, title) {
    const ticket = this.data.stationPickerTicket + 1
    this.stationPickerScope = { sequence: this.sequence, generation: this.readGeneration, ticket, kind, detail: this.detailSequence, itemId: (this.data.selectedItem || {}).item_id }
    this.setData({ stationPickerOpen: true, stationDraftIndex: Math.max(0, index), stationPickerTicket: ticket, stationPickerOptions: options.map((row, number) => ({ ...row, picker_id: String(number) })), stationPickerTitle: title })
  },
  stationPickerActive(event) {
    const scope = this.stationPickerScope
    return Boolean(scope && this.data.stationPickerOpen && scope.sequence === this.sequence && scope.generation === f.session.snapshot().generation && Number(event.currentTarget.dataset.ticket) === scope.ticket && (!['reviewUnit', 'reviewGroup'].includes(scope.kind) || (scope.detail === this.detailSequence && scope.itemId === (this.data.selectedItem || {}).item_id)))
  },
  chooseStationDraft(event) {
    if (!this.stationPickerActive(event)) return
    const index = Number(event.currentTarget.dataset.index)
    if (Number.isInteger(index) && this.data.stationPickerOptions[index]) this.setData({ stationDraftIndex: index })
  },
  cancelStationPicker(event) {
    if (event && !this.stationPickerActive(event)) return
    this.stationPickerScope = null
    this.setData({ stationPickerOpen: false, stationDraftIndex: 0 })
  },
  preventPageScroll() {},
  confirmStationPicker(event) {
    if (!this.stationPickerActive(event)) return
    const index = this.data.stationDraftIndex, station = this.data.stationPickerOptions[index], kind = this.stationPickerScope.kind
    if (!station) return
    if (kind !== 'filter') {
      this.cancelStationPicker()
      if (kind === 'reviewGroup' || kind === 'reviewUnit') {
        if (!this.writeAllowed('resolve') || this.pendingCommand || this.data.mutationBusy || !this.data.selectedItem) return
        if (kind === 'reviewGroup') this.setData({ reviewGroupId: station.group_id, reviewGroupName: station.name })
        else this.setData({ reviewUnit: station.name })
        return
      }
      if (!this.writeAllowed('upload') || this.pendingCommand || this.data.mutationBusy) return
      if (kind === 'uploadStation') this.setData({ uploadStationId: station.station_id, uploadStationName: station.name, uploadGroupId: '', uploadGroupName: '不指定管理组' })
      else this.setData({ uploadGroupId: station.group_id, uploadGroupName: station.name })
      return
    }
    const selected = this.data.maps.find(row => row.map_id === this.data.selectedMapId)
    this.cancelStationPicker()
    this.setData({ stationId: station.station_id, stationIndex: index }); this.filterMaps()
    if (selected && station.station_id && selected.station_id !== station.station_id) { this.stopPoll(); this.detailSequence++; this.mapItems = []; this.setData({ currentMap: null, selectedMapId: '', itemCount: 0, selectedItem: null, imageUrl: '', boxStyle: '', detailLoading: false, previewLoading: false, jobDisplay: '', jobMessage: '', latestJob: null, analysisAllowed: false }) }
  },
  commandAllowed(command) {
    return command.kind === 'create' ? this.data.canUpload : command.kind === 'resolve' ? (command.body.decision === 'CORRECT_CODE' ? this.data.canCorrectCode : this.data.canResolve) : this.data.canAnalyze && this.data.providerConfigured
  },
  writeAllowed(kind) {
    const allowed = kind === 'upload' ? this.data.canUpload : kind === 'resolve' ? this.data.canResolve || this.data.canCorrectCode : this.data.canAnalyze && this.data.providerConfigured
    return this.data.available && !this.data.loading && !this.hidden && !this.unloaded && this.readGeneration === f.session.snapshot().generation && allowed
  },
  restoreCommand(scope) {
    this.setData({ failedCommands: f.session.load(failedKey, []).filter(row => sameOwner(scope, row)) })
    const pending = f.session.load(commandKey, null)
    this.pendingCommand = sameOwner(scope, pending) && ['create', 'analyze', 'resolve'].includes(pending.kind) && pending.body && typeof pending.body.client_command_id === 'string' ? pending : null
    this.setData({ pendingKind: this.pendingCommand ? this.pendingCommand.kind : '', pendingCanRetry: Boolean(this.pendingCommand && this.commandAllowed(this.pendingCommand)), commandMessage: this.pendingCommand ? '上次请求结果尚未确认，请继续确认原请求。' : '' })
    if (this.pendingCommand && this.pendingCommand.kind === 'create') {
      const { body, file } = this.pendingCommand
      if (!sameOwner(scope, file)) { this.pendingCommand = null; this.setData({ pendingKind: '', commandMessage: '本机上传记录需核对，请联系场长或公司超级管理员。' }); return }
      this.uploadFile = file
      this.setData({ uploadOpen: true, uploadTitle: body.title, uploadStationId: body.station_id, uploadStationName: (this.data.stations.find(row => row.station_id === body.station_id) || {}).name || '原选择基地', uploadGroupId: body.default_group_id || '', uploadGroupName: (this.data.groups.find(row => row.group_id === body.default_group_id) || {}).name || '不指定管理组', uploadImage: file.local_path })
    }
  },
  rememberCommand(command, scope) {
    if (scope.generation !== f.session.snapshot().generation || !sameOwner(scope, command)) return false
    try { f.session.save(commandKey, command) } catch (_) { this.setData({ error: '本机未能保存请求记录，请清理存储后重试' }); return false }
    this.pendingCommand = command
    this.setData({ pendingKind: command.kind, pendingCanRetry: this.commandAllowed(command) }); return true
  },
  async restoreFailed(event) {
    if (this.pendingCommand || this.data.mutationBusy || this.hidden || this.unloaded) return
    const scope = f.session.snapshot(), command = this.data.failedCommands.find(row => row.body.client_command_id === event.currentTarget.dataset.id)
    if (!command || !sameOwner(scope, command) || !this.commandAllowed(command)) return
    if (command.kind === 'create') {
      if (!this.writeAllowed('upload')) return
      this.uploadFile = { ...command.file }
      this.setData({ uploadOpen: true, uploadTitle: command.body.title, uploadStationId: command.body.station_id, uploadStationName: (this.data.stations.find(row => row.station_id === command.body.station_id) || {}).name || '原选择基地', uploadGroupId: command.body.default_group_id || '', uploadGroupName: (this.data.groups.find(row => row.group_id === command.body.default_group_id) || {}).name || '不指定管理组', uploadImage: command.file.local_path, commandMessage: '已恢复失败草稿，请核对后保存。', error: '' })
      return
    }
    await this.openMap(command.map_id)
    if (scope.generation !== f.session.snapshot().generation || this.hidden || this.unloaded || this.data.selectedMapId !== command.map_id || this.pendingCommand) return
    if (command.kind === 'resolve') {
      this.chooseItem({ currentTarget: { dataset: { id: command.item_id } } })
      if (!this.data.selectedItem || this.data.selectedItem.item_id !== command.item_id) return
      this.setData({ reviewCode: command.body.code ?? this.data.reviewCode, reviewArea: command.body.area_value ?? this.data.reviewArea, reviewUnit: command.body.area_unit ?? this.data.reviewUnit, reviewReason: command.body.reason, reviewGroupId: command.body.group_id || this.data.reviewGroupId, reviewGroupName: command.body.group_id ? (this.data.groups.find(row => row.group_id === command.body.group_id) || {}).name || '原选择管理组' : this.data.reviewGroupName })
    }
    this.setData({ commandMessage: '原失败记录已保留，请核对当前资料后操作。' })
  },
  forgetCommand(scope) {
    if (scope.generation !== f.session.snapshot().generation) return
    f.session.save(commandKey, null); this.pendingCommand = null; this.setData({ pendingKind: '', pendingCanRetry: false, commandMessage: '' })
  },
  openUpload() {
    if (!this.writeAllowed('upload') || this.data.mutationBusy || (this.pendingCommand && this.pendingCommand.kind !== 'create')) return
    const station = this.data.stations.find(row => row.station_id === this.data.uploadStationId) || this.data.stations.find(row => row.station_id === this.data.stationId) || (this.data.stations.length === 1 ? this.data.stations[0] : null)
    this.setData({ uploadOpen: true, uploadStationId: station ? station.station_id : '', uploadStationName: station ? station.name : '', uploadImage: this.uploadFile ? this.uploadFile.local_path : '', error: '' })
  },
  cancelUpload() {
    if (this.data.mutationBusy) return
    this.captureTicket = (this.captureTicket || 0) + 1; this.pendingCapture = null; this.cancelStationPicker()
    this.setData({ uploadOpen: false, uploadImage: '', captureBusy: false })
    if (!this.pendingCommand) { this.uploadFile = null; this.setData({ uploadTitle: '', uploadStationId: '', uploadStationName: '', uploadGroupId: '', uploadGroupName: '不指定管理组' }) }
  },
  uploadTitleInput(event) { if (this.writeAllowed('upload') && !this.pendingCommand) this.setData({ uploadTitle: text(event.detail.value) }) },
  openUploadStationPicker() {
    if (!this.writeAllowed('upload') || !this.data.uploadOpen || this.pendingCommand || this.data.mutationBusy) return
    this.openPicker('uploadStation', this.data.stations, this.data.stations.findIndex(row => row.station_id === this.data.uploadStationId), '上传到哪个基地')
  },
  openUploadGroupPicker() {
    if (!this.writeAllowed('upload') || !this.data.canAssignGroup || !this.data.uploadOpen || !this.data.uploadStationId || this.pendingCommand || this.data.mutationBusy) return
    const options = [{ group_id: '', name: '不指定管理组' }, ...this.data.groups.filter(row => row.station_id === this.data.uploadStationId)]
    this.openPicker('uploadGroup', options, options.findIndex(row => row.group_id === this.data.uploadGroupId), '选择管理组')
  },
  captureIsCurrent(attempt) { return !this.unloaded && attempt.ticket === this.captureTicket && attempt.generation === f.session.snapshot().generation },
  acceptCapturedImage() {
    const attempt = this.pendingCapture
    if (!attempt) return
    if (!this.captureIsCurrent(attempt)) { this.pendingCapture = null; return }
    if (this.hidden || this.data.loading) return
    this.pendingCapture = null
    if (!this.data.available || !this.data.canUpload) {
      this.uploadFile = null; this.setData({ uploadImage: '', error: (this.data.error ? this.data.error + '；' : '') + '请重新读取权限后重新选择原图' }); return
    }
    this.uploadFile = attempt.file; this.setData({ uploadImage: attempt.file.local_path })
  },
  async chooseUploadImage() {
    if (!this.writeAllowed('upload') || !this.data.uploadOpen || this.pendingCommand || this.data.mutationBusy || this.data.captureBusy) return
    const scope = f.session.snapshot(), ticket = (this.captureTicket || 0) + 1; this.captureTicket = ticket
    const attempt = { ticket, generation: scope.generation }, active = () => this.captureIsCurrent(attempt)
    this.setData({ captureBusy: true, error: '' })
    try {
      const files = await f.files.capture(['camera', 'album'], ['image'], 1)
      if (!active()) return
      if (!Array.isArray(files) || files.length !== 1 || !sameOwner(scope, files[0]) || !Number.isSafeInteger(files[0].size) || files[0].size < 1 || files[0].size > 8 * 1024 * 1024 || !['image/jpeg', 'image/png'].includes(files[0].mime)) throw new Error('请选择一张不超过8MB的JPG或PNG原图')
      this.pendingCapture = { ...attempt, file: files[0] }; this.acceptCapturedImage()
    } catch (error) {
      if (active() && !/cancel/i.test(text(error.errMsg) + text(error.message))) this.setData({ error: chinese(displayError(error)) || '未能选择原图，请重试' })
    } finally { if (active()) this.setData({ captureBusy: false }) }
  },
  async saveUpload() {
    if (!this.writeAllowed('upload') || this.data.mutationBusy || this.data.captureBusy || !this.data.uploadOpen) return
    if (this.pendingCommand) { if (this.pendingCommand.kind === 'create') return this.retryCommand(); return }
    const scope = f.session.snapshot(), station = this.data.stations.find(row => row.station_id === this.data.uploadStationId), group = this.data.uploadGroupId && this.data.groups.find(row => row.group_id === this.data.uploadGroupId && row.station_id === this.data.uploadStationId), title = this.data.uploadTitle.slice(0, 200).trim()
    if (!station || !title || !sameOwner(scope, this.uploadFile) || (this.data.uploadGroupId && (!this.data.canAssignGroup || !group))) { this.setData({ error: '请选原图、基地并填写图名；管理组须属于该基地' }); return }
    const body = { client_command_id: f.uuid(), station_id: station.station_id, title }
    if (group) body.default_group_id = group.group_id
    const command = { kind: 'create', owner_user_id: scope.userId, owner_organization_id: scope.organizationId, file: this.uploadFile, body }
    if (this.rememberCommand(command, scope)) return this.retryCommand()
  },
  async startAnalysis() {
    if (!this.writeAllowed('analyze') || !this.data.analysisAllowed || this.data.mutationBusy || this.pendingCommand || !this.data.currentMap) return
    const scope = f.session.snapshot(), map = this.data.currentMap
    const command = { kind: 'analyze', owner_user_id: scope.userId, owner_organization_id: scope.organizationId, map_id: map.map_id, body: { client_command_id: f.uuid(), expected_version: map.version } }
    if (this.rememberCommand(command, scope)) return this.retryCommand()
  },
  reviewInput(event) {
    // 提交中照常记下所填内容（不吞字），提交按钮自己拦重复提交；已提交待核对时只读
    if (!this.writeAllowed('resolve') || this.pendingCommand) return
    const field = event.currentTarget.dataset.field
    if (['reviewCode', 'reviewArea', 'reviewReason'].includes(field)) this.setData({ [field]: text(event.detail.value) })
  },
  reviewGroupPicker() {
    if (!this.canReview('CREATE') || this.pendingCommand || this.data.mutationBusy) return
    const options = this.data.groups.filter(row => row.station_id === this.data.currentMap.station_id)
    this.openPicker('reviewGroup', options, options.findIndex(row => row.group_id === this.data.reviewGroupId), '确认所属管理组')
  },
  reviewUnitPicker() {
    if ((!this.canReview('CREATE') && !this.canReview('CORRECT_AREA')) || this.pendingCommand || this.data.mutationBusy) return
    const options = ['亩', '平方米', '公顷'].map(name => ({ name }))
    this.openPicker('reviewUnit', options, options.findIndex(row => row.name === this.data.reviewUnit), '确认面积单位')
  },
  canReview(decision) {
    const item = this.data.selectedItem
    return this.writeAllowed('resolve') && Boolean(item && this.data.currentMap && Number.isSafeInteger(item.version) && item.version > 0 && Array.isArray(item.allowed_actions) && item.allowed_actions.includes(decision) && (decision === 'CORRECT_CODE' ? this.data.canCorrectCode : this.data.canResolve))
  },
  async resolveAction(event) {
    const decision = typeof event === 'string' ? event : event.currentTarget.dataset.decision
    if (!['CREATE', 'CORRECT_AREA', 'CORRECT_CODE', 'KEEP_EXISTING', 'IGNORE'].includes(decision) || !this.canReview(decision) || this.pendingCommand || this.data.detailLoading || this.data.mutationBusy) return
    // 长度上限由输入框原生 maxlength 控制，提交时仍按原上限截断
    const item = this.data.selectedItem, reason = this.data.reviewReason.slice(0, 2000).trim(), code = this.data.reviewCode.slice(0, 64).trim(), value = this.data.reviewArea.slice(0, 64).trim(), unit = this.data.reviewUnit
    if (!reason) { this.setData({ error: '请填写核对原因' }); return }
    const body = { client_command_id: f.uuid(), expected_version: item.version, decision, reason }
    if (['CREATE', 'CORRECT_CODE'].includes(decision)) {
      if (!code || code.length > 64 || /[\x00-\x1f\x7f]/.test(code) || (decision === 'CORRECT_CODE' && code === (item.matched_unit || {}).code)) { this.setData({ error: '请确认有效塘号，更正时须与原号不同' }); return }
      body.code = code
    }
    if (['CREATE', 'CORRECT_AREA'].includes(decision)) {
      if (!/^\d+(?:\.\d{1,3})?$/.test(value) || !Number.isFinite(Number(value)) || Number(value) <= 0 || !['亩', '平方米', '公顷'].includes(unit)) { this.setData({ error: '请确认正数面积、最多3位小数及面积单位' }); return }
      body.area_value = value; body.area_unit = unit
    }
    if (decision === 'CREATE') {
      const group = this.data.groups.find(row => row.group_id === this.data.reviewGroupId && row.station_id === this.data.currentMap.station_id)
      if (!group || !this.data.canAssignGroup) { this.setData({ error: '请选择本基地管理组' }); return }
      body.group_id = group.group_id
    }
    if (['CORRECT_AREA', 'CORRECT_CODE', 'KEEP_EXISTING'].includes(decision)) {
      if (!item.matched_unit || !Number.isSafeInteger(item.matched_unit.version) || item.matched_unit.version < 1) { this.setData({ error: '塘口档案版本未完整读取，请重新读取' }); return }
      body.expected_unit_version = item.matched_unit.version
    }
    const scope = f.session.snapshot(), command = { kind: 'resolve', owner_user_id: scope.userId, owner_organization_id: scope.organizationId, map_id: this.data.currentMap.map_id, item_id: item.item_id, body }
    if (this.rememberCommand(command, scope)) return this.retryCommand()
  },
  async retryCommand() {
    const command = this.pendingCommand, scope = f.session.snapshot()
    if (!command || !sameOwner(scope, command) || this.data.mutationBusy || this.data.detailLoading || !this.commandAllowed(command) || !this.writeAllowed(command.kind === 'create' ? 'upload' : command.kind === 'resolve' ? 'resolve' : 'analyze')) return
    if (command.kind === 'resolve' && (!text(command.map_id) || !text(command.item_id) || !['CREATE', 'CORRECT_AREA', 'CORRECT_CODE', 'KEEP_EXISTING', 'IGNORE'].includes(command.body.decision))) return
    if (command.kind === 'create' && (!sameOwner(scope, command.file) || !this.data.stations.some(row => row.station_id === command.body.station_id) || (command.body.default_group_id && (!this.data.canAssignGroup || !this.data.groups.some(row => row.group_id === command.body.default_group_id && row.station_id === command.body.station_id))))) { this.setData({ commandMessage: '原请求的基地或管理组权限需核对，请联系场长或公司超级管理员。' }); return }
    const sequence = this.sequence, attempt = {}; this.mutation = attempt
    const active = () => this.mutation === attempt && !this.hidden && !this.unloaded && scope.generation === f.session.snapshot().generation
    this.setData({ mutationBusy: true, error: '', commandMessage: command.kind === 'create' ? '正在保存原图…' : command.kind === 'resolve' ? '正在保存人工核对…' : '正在提交识别…' })
    try {
      if (command.kind === 'create') {
        if (!command.body.asset_id) {
          const asset = await f.files.upload(command.file, 'pond_map')
          if (!active()) return
          if (!asset || typeof asset.asset_id !== 'string' || !asset.asset_id) throw new Error('上传结果未确认，请继续确认原请求')
          command.body.asset_id = asset.asset_id
          if (!this.rememberCommand(command, scope)) return
        }
        if (!active()) return
        const map = await f.api.post('/pond-maps', command.body)
        if (!active()) return
        if (!map || typeof map.map_id !== 'string' || !map.map_id || map.station_id !== command.body.station_id || map.asset_id !== command.body.asset_id || !Number.isSafeInteger(map.version) || map.version < 1) throw new Error('保存结果未确认，请继续确认原请求')
        this.forgetCommand(scope); this.uploadFile = null
        this.setData({ uploadOpen: false, uploadImage: '', uploadTitle: '', stationId: '', stationIndex: 0, maps: [map, ...this.data.maps.filter(row => row.map_id !== map.map_id)], commandMessage: '原图已保存，可发起识别。' }); this.filterMaps()
        await this.openMap(map.map_id)
      } else if (command.kind === 'resolve') {
        const result = await f.api.post('/pond-map-items/' + encodeURIComponent(command.item_id) + '/resolve', command.body)
        if (!active()) return
        if (!result || !result.item || result.item.item_id !== command.item_id || !Number.isSafeInteger(result.item.version) || result.item.version <= command.body.expected_version) throw new Error('核对结果未确认，请继续确认原请求')
        this.forgetCommand(scope); this.setData({ commandMessage: '人工核对已保存。', reviewReason: '' })
        if (this.data.selectedMapId === command.map_id) { await this.openMap(command.map_id, true); if (active()) this.chooseItem({ currentTarget: { dataset: { id: command.item_id } } }) }
      } else {
        const job = await f.api.post('/pond-maps/' + encodeURIComponent(command.map_id) + '/analysis-jobs', command.body)
        if (!active()) return
        if (!job || typeof job.job_id !== 'string' || !job.job_id || job.map_id !== command.map_id || !Object.prototype.hasOwnProperty.call(jobs, job.state)) throw new Error('提交结果未确认，请继续确认原请求')
        this.forgetCommand(scope)
        this.setData({ commandMessage: '识别已提交，请查看下方进度。', maps: this.data.maps.map(row => row.map_id === command.map_id ? { ...row, latest_job: job } : row) }); this.filterMaps()
        if (this.data.currentMap && this.data.currentMap.map_id === command.map_id) { this.showJob(job); this.schedulePoll(job) }
      }
    } catch (error) {
      if (!active() && !f.sessionExpired(error, scope)) return
      if ([401, 403].includes(error.status)) { this.handleError(error, scope, sequence); return }
      const known = error.status >= 400 && error.status < 500 && error.retryable !== true
      if (known) {
        const failed = f.session.load(failedKey, [])
        if (!failed.some(row => row.body.client_command_id === command.body.client_command_id)) failed.push({ ...command, command_id: command.body.client_command_id, error: chinese(displayError(error)), failed_at: new Date().toISOString() })
        try { f.session.save(failedKey, failed) } catch (_) { this.setData({ error: '失败记录尚未保存，原请求保留；请恢复本机空间后再核对。' }); return }
        this.setData({ failedCommands: failed })
        try { this.forgetCommand(scope) } catch (_) { this.setData({ error: '失败草稿已保留，请重新读取后核对原请求。' }); return }
      }
      this.setData({ error: chinese(displayError(error)) || '请求暂未完成，请稍后确认', commandMessage: known ? '本次请求未完成，请核对后操作。' : '请求结果尚未确认，继续确认会使用原命令，不会另发一轮识别。' })
      if (known && ['analyze', 'resolve'].includes(command.kind) && this.data.selectedMapId === command.map_id) await this.openMap(command.map_id, true)
    } finally { if (this.mutation === attempt) this.mutation = null; if (active() || (scope.generation === f.session.snapshot().generation && !this.mutation && !this.hidden && !this.unloaded)) this.setData({ mutationBusy: false }) }
  },
  async more() {
    if (!this.data.hasMore || this.data.loadingMore || this.data.loading || !this.data.available || this.readGeneration !== f.session.snapshot().generation) return
    const scope = f.session.snapshot(), sequence = this.sequence, cursor = this.data.cursor
    const active = () => sequence === this.sequence && scope.generation === f.session.snapshot().generation
    this.setData({ loadingMore: true, error: '' })
    try {
      if (!cursor || this.cursors.has(cursor) || this.cursors.size >= 200) throw new Error('塘图目录未读完，请重新读取')
      const result = pageRows(await f.api.get('/pond-maps?limit=50&cursor=' + encodeURIComponent(cursor)), cursor, this.cursors)
      if (!active()) return
      const maps = [...new Map([...this.data.maps, ...result.items].map(row => [row.map_id, row])).values()]
      if (maps.length > 10000) throw new Error('塘图较多，请联系场长或公司超级管理员整理目录')
      this.cursors.add(cursor); this.setData({ maps, hasMore: result.has_more, cursor: result.has_more ? result.next_cursor : '' }); this.filterMaps()
    } catch (error) { this.handleError(error, scope, sequence) } finally { if (active()) this.setData({ loadingMore: false }) }
  },
  showJob(job) {
    this.setData({ latestJob: job || null, jobDisplay: jobLabel(job), jobMessage: jobMessage(job, this.data.itemCount), analysisAllowed: Boolean(this.data.canAnalyze && this.data.providerConfigured && this.data.currentMap && Number.isSafeInteger(this.data.currentMap.version) && (!job || job.state === 'FAILED_BEFORE_ATTEMPT')) })
  },
  stopPoll() {
    if (this.pollTimer && typeof clearTimeout === 'function') clearTimeout(this.pollTimer)
    this.pollTimer = null; this.pollScope = null
  },
  schedulePoll(job) {
    this.stopPoll()
    if (!jobPending(job) || !text(job.job_id) || !this.data.currentMap || job.map_id !== this.data.currentMap.map_id || this.hidden || this.unloaded || this.readGeneration !== f.session.snapshot().generation) return
    const current = f.session.snapshot(), key = [current.userId, current.organizationId, current.generation, job.map_id, job.job_id].join(':')
    if (!this.pollWindow || this.pollWindow.key !== key) this.pollWindow = { key, count: 0 }
    if (this.pollWindow.count >= 180) { this.setData({ jobMessage: '进度尚未完成，请重新读取结果' }); return }
    this.pollScope = { generation: this.readGeneration, sequence: this.sequence, detail: this.detailSequence, mapId: job.map_id, jobId: job.job_id, window: this.pollWindow }
    if (typeof setTimeout === 'function') this.pollTimer = setTimeout(() => { this.pollTimer = null; this.pollJob() }, 4000)
  },
  async pollJob() {
    const scope = this.pollScope
    if (!scope || this.pollInFlight === scope) return
    const active = () => this.pollScope === scope && !this.hidden && !this.unloaded && scope.generation === f.session.snapshot().generation && scope.sequence === this.sequence && scope.detail === this.detailSequence && this.data.selectedMapId === scope.mapId
    if (!active()) { this.stopPoll(); return }
    if (scope.window.count >= 180) { this.stopPoll(); this.setData({ jobMessage: '进度尚未完成，请重新读取结果' }); return }
    scope.window.count++
    this.pollInFlight = scope
    try {
      const job = await f.api.get('/pond-map-jobs/' + encodeURIComponent(scope.jobId))
      if (!active()) return
      if (!job || job.job_id !== scope.jobId || job.map_id !== scope.mapId || !Object.prototype.hasOwnProperty.call(jobs, job.state)) throw new Error('识别进度未完整读取，请重新读取塘图')
      this.showJob(job)
      this.setData({ maps: this.data.maps.map(row => row.map_id === scope.mapId ? { ...row, latest_job: job } : row) }); this.filterMaps()
      if (jobPending(job)) this.schedulePoll(job)
      else { this.stopPoll(); await this.openMap(scope.mapId, true) }
    } catch (error) {
      if (!active() && !f.sessionExpired(error, { generation: scope.generation })) return
      this.stopPoll(); this.handleError(error, { generation: scope.generation }, scope.sequence, scope.detail)
    } finally { if (this.pollInFlight === scope) this.pollInFlight = null }
  },
  async openMap(event, keepImage = false, resetWindow = !keepImage) {
    const id = typeof event === 'string' ? event : event.currentTarget.dataset.id
    const listed = this.data.filteredMaps.find(row => row.map_id === id)
    if (!listed || !this.data.available || this.readGeneration !== f.session.snapshot().generation) return
    this.stopPoll(); this.keepReview()
    if (resetWindow) this.pollWindow = null
    const imageUrl = keepImage && this.data.currentMap && this.data.currentMap.map_id === id ? this.data.imageUrl : ''
    const scope = f.session.snapshot(), sequence = this.sequence, detail = (this.detailSequence || 0) + 1; this.detailSequence = detail
    const active = () => !this.hidden && sequence === this.sequence && detail === this.detailSequence && scope.generation === f.session.snapshot().generation
    this.mapItems = []
    this.setData({ selectedMapId: id, detailLoading: true, previewLoading: false, currentMap: null, itemCount: 0, selectedItem: null, imageUrl, imageFailed: false, boxStyle: '', jobDisplay: '', jobMessage: '', latestJob: null, analysisAllowed: false, error: '' })
    let received = false
    try {
      const value = await f.api.get('/pond-maps/' + encodeURIComponent(id))
      if (!active()) return
      if (!value || !value.map || value.map.map_id !== id || value.map.station_id !== listed.station_id || !Array.isArray(value.items) || value.items.length > 1000 || value.items.some(row => !row || typeof row.item_id !== 'string' || !row.item_id) || new Set(value.items.map(row => row.item_id)).size !== value.items.length) throw new Error('塘图资料未完整读取，请重试')
      received = true
      const job = value.latest_job || value.map.latest_job
      this.mapItems = value.items.map(itemView)
      this.setData({ currentMap: { ...value.map, stationName: listed.stationName }, itemCount: this.mapItems.length, maps: this.data.maps.map(row => row.map_id === id ? { ...row, latest_job: job || null } : row) }); this.showJob(job); this.showItems(id); this.filterMaps()
      const localPath = await f.files.download(value.map.asset_id, { scope, active })
      if (active()) this.setData({ imageUrl: localPath, imageTicket: detail })
      if (active()) this.schedulePoll(job)
    } catch (error) {
      if (error.status === 404 && active()) this.setData({ error: received ? '原图暂不可用，请重新读取' : '这张塘图暂不可用，请重新选择', ...(received ? {} : { currentMap: null, selectedMapId: '' }) })
      else this.handleError(error, scope, sequence, detail)
    } finally { if (active()) this.setData({ detailLoading: false }) }
  },
  // 换一张图：上一张的搜索和筛选不带过来；同一张重读就留着
  showItems(mapId) {
    if (this.listedMap && this.listedMap !== mapId) this.ponds.change({ type: 'clear' })
    this.listedMap = mapId; this.ponds.set(this.mapItems)
    this.ponds.options('state', [...new Set(this.mapItems.map(row => row.stateDisplay))].map(value => ({ value, label: value })))
  },
  // 核对填到一半点了别的塘：先记着，点回来还在（资料有新版本就不再套用）
  keepReview() {
    const item = this.data.selectedItem
    if (!item || !this.reviewStart) return
    const draft = Object.fromEntries(reviewFields.map(key => [key, this.data[key]])), key = item.item_id + ':' + item.version
    this.reviewDrafts = this.reviewDrafts || {}
    if (JSON.stringify(draft) === this.reviewStart) delete this.reviewDrafts[key]
    else this.reviewDrafts[key] = draft
  },
  // 点一行：先到图上看位置；“回到列表”再滑回这一行
  chooseRow(event) { if (this.chooseItem(event)) this.scrollTo('#map-stage') },
  toRow() {
    const id = (this.data.selectedItem || {}).item_id, index = id === undefined ? -1 : this.ponds.reveal(id)
    this.scrollTo(index < 0 ? '#pond-list' : '#pond-row-' + index)
  },
  chooseItem(event) {
    if (this.readGeneration !== f.session.snapshot().generation) return false
    const id = event.currentTarget.dataset.id, item = (this.mapItems || []).find(row => row.item_id === id)
    if (!item) return false
    if (this.data.selectedItem && this.data.selectedItem.item_id === id) return true
    this.keepReview()
    const box = item.bbox
    const group = this.data.currentMap && this.data.groups.find(row => row.group_id === this.data.currentMap.default_group_id && row.station_id === this.data.currentMap.station_id)
    const fields = { reviewCode: text((item.matched_unit || {}).code) || text(item.normalized_code) || text(item.code_text), reviewArea: text(item.area_value), reviewUnit: text(item.area_unit), reviewReason: '', reviewGroupId: group ? group.group_id : '', reviewGroupName: group ? group.name : '' }
    this.reviewStart = JSON.stringify(fields)
    this.setData({ selectedItem: item, ...fields, ...(this.reviewDrafts || {})[item.item_id + ':' + item.version], boxStyle: validBox(box) ? `left:${box[0] * 100}%;top:${box[1] * 100}%;width:${(box[2] - box[0]) * 100}%;height:${(box[3] - box[1]) * 100}%;` : '' })
    return true
  },
  openRegistry() { if (this.data.canRegistry && this.data.available && this.readGeneration === f.session.snapshot().generation) f.route('/pages/pondRegistry/index' + (this.data.stationId ? f.query({ station_id: this.data.stationId }) : '')) },
  openProduction() {
    const item = this.data.selectedItem
    if (!item || item.can_open_unit !== true || !item.canOpen || this.readGeneration !== f.session.snapshot().generation) return
    f.route('/pages/unit/index' + f.query({ unit_id: item.matched_unit.unit_id }))
  },
  imageError(event) { if (this.readGeneration === f.session.snapshot().generation && Number(event.currentTarget.dataset.ticket) === this.detailSequence) this.setData({ imageFailed: true }) },
  async preview() {
    const map = this.data.currentMap
    if (!map || this.data.detailLoading || this.readGeneration !== f.session.snapshot().generation) return
    const scope = f.session.snapshot(), sequence = this.sequence, detail = this.detailSequence
    if (this.previewPending && this.previewPending.sequence === sequence && this.previewPending.detail === detail) return
    const attempt = { sequence, detail }; this.previewPending = attempt
    const active = () => !this.hidden && sequence === this.sequence && detail === this.detailSequence && scope.generation === f.session.snapshot().generation
    this.setData({ previewLoading: true, error: '' })
    try {
      const path = await f.files.download(map.asset_id, { scope, active })
      if (!active()) return
      await new Promise((resolve, reject) => wx.previewImage({ urls: [path], success: resolve, fail: () => reject(new Error('原图无法打开，请重试')) }))
    } catch (error) { this.handleError(error, scope, sequence, detail) } finally { if (this.previewPending === attempt) this.previewPending = null; if (active()) this.setData({ previewLoading: false }) }
  },
  refreshMap() { if (this.data.selectedMapId) return this.openMap(this.data.selectedMapId) }
})
