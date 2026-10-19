const f = require('../../services/farm')

const states = { AUTO_CREATED: '已建档', CREATED: '已建档', MATCHED: '已匹配', NEEDS_REVIEW: '待核对', CORRECTED: '已更正', KEPT_EXISTING: '保留原档案', IGNORED: '已忽略' }
const jobs = { QUEUED: '等待识别', RUNNING: '正在识别', SUCCEEDED: '已整理', FAILED_BEFORE_ATTEMPT: '暂未完成识别', UNKNOWN: '识别结果待核对', HELD_PERMISSION: '等待负责人核对' }
const reasons = { AREA_CONFLICT: '图中面积与档案不同', STRUCTURE_TYPE_CONFLICT: '塘档案待核对', DEFAULT_GROUP_REQUIRED: '所属管理组待核对', GROUP_REQUIRED: '所属管理组待核对', CREATE_AUTHORITY_REQUIRED: '等待负责人核对', UNIT_CREATE_FORBIDDEN: '等待负责人核对', DUPLICATE_CODE_IN_IMAGE: '图中塘号重复', CODE_DUPLICATE: '图中塘号重复', DUPLICATE_CODE: '图中塘号重复', UNREADABLE_CODE: '塘号待核对', CODE_UNREADABLE: '塘号待核对', UNREADABLE_AREA: '面积待核对', AREA_UNREADABLE: '面积待核对', AREA_REQUIRES_CONFIRMATION: '面积待核对', AREA_TEXT_REQUIRES_REVIEW: '面积待核对', AREA_UNIT_TEXT_MISMATCH: '面积单位待核对', AREA_UNIT_UNREADABLE: '面积单位待核对' }
const text = value => typeof value === 'string' ? value : ''
reasons.DUPLICATE_IMAGE_LOCATION = '不同塘号的原图位置重复'
reasons.RESULT_FORMAT_REQUIRES_REVIEW = '识别信息不完整，需核对'
reasons.PROVIDER_QUALITY_REQUIRES_REVIEW = '识别质量待核对'
reasons.CROP_LOCATION_INVALID = '原图位置需核对'
reasons.CROP_COVERAGE_REQUIRES_REVIEW = '部分分区未完整识别'
reasons.CROP_OWNERSHIP_CONFLICT = '分区边界标签需核对'
reasons.GLOBAL_UNCERTAINTY_REQUIRES_REVIEW = '整张原图存在识别疑点'
reasons.REGION_UNCERTAINTY_REQUIRES_REVIEW = '该分区存在识别疑点'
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
  return { ...row, codeDisplay, originalCode: raw.trim() && raw !== codeDisplay ? raw : '', areaDisplay: registeredArea || (originalArea ? '原识别面积 ' + originalArea : '面积待核对'), registeredArea, originalArea, showOriginalArea, stateDisplay: states[row.state] || '待核对', issueDisplay: [...new Set(issues.map(issueText))].join('；'), canOpen: row.can_open_unit === true && typeof unit.unit_id === 'string' && Boolean(unit.unit_id) }
}
function pageRows(value, cursor, seen) {
  if (!value || !Array.isArray(value.items) || typeof value.has_more !== 'boolean' || value.items.some(row => !row || typeof row.map_id !== 'string' || !row.map_id || typeof row.station_id !== 'string')) throw new Error('塘图目录未完整读取，请重试')
  if (value.has_more && (typeof value.next_cursor !== 'string' || !value.next_cursor || value.next_cursor === cursor || seen.has(value.next_cursor))) throw new Error('塘图目录未读完，请重新读取')
  return value
}
function privateImage(value) {
  const url = f.mediaUrl(value && value.url)
  if (!url || !url.startsWith(f.config.apiBaseUrl.replace(/\/$/, '') + '/media/private/')) throw new Error('原图地址不可用，请重新读取')
  return url
}

Page({
  data: { session: {}, available: false, unavailable: false, stations: [], stationOptions: [{ name: '全部基地', station_id: '' }], stationId: '', stationIndex: 0, stationPickerOpen: false, stationDraftIndex: 0, stationPickerTicket: 0, maps: [], filteredMaps: [], hasMore: false, cursor: '', loading: false, loadingMore: false, detailLoading: false, previewLoading: false, error: '', currentMap: null, selectedMapId: '', itemCount: 0, filteredItems: [], selectedItem: null, search: '', imageUrl: '', imageFailed: false, imageTicket: 0, boxStyle: '', jobDisplay: '' },
  onLoad(options) { this.initialStation = text(options.station_id) },
  onShow() { return this.reload() },
  onHide() { this.cancelStationPicker() },
  onUnload() { this.cancelStationPicker(); this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1; this.mapItems = [] },
  clearReads(error = '', unavailable = false) {
    this.cancelStationPicker()
    this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1
    this.mapItems = []
    this.setData({ available: false, unavailable, stations: [], stationOptions: [{ name: '全部基地', station_id: '' }], stationId: '', stationIndex: 0, maps: [], filteredMaps: [], hasMore: false, cursor: '', loading: false, loadingMore: false, detailLoading: false, previewLoading: false, currentMap: null, selectedMapId: '', itemCount: 0, filteredItems: [], selectedItem: null, search: '', imageUrl: '', imageFailed: false, boxStyle: '', jobDisplay: '', error })
  },
  handleError(error, scope, sequence, detail) {
    if (sequence !== this.sequence || (detail !== undefined && detail !== this.detailSequence)) return false
    const current = f.session.snapshot(), expired = f.sessionExpired(error, scope)
    if (current.generation !== scope.generation && !expired) return false
    if (error.status === 401 || error.status === 403) { this.clearReads(error.message || '当前公司塘图暂不可访问'); if (expired) this.setData({ session: {} }); return true }
    this.setData({ error: error.message || '读取失败，请重试' }); return true
  },
  async reload() {
    this.cancelStationPicker()
    this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1
    const sequence = this.sequence; this.cursors = new Set(); this.mapItems = []
    if (!f.requireCompany(this)) { this.clearReads(); return }
    const scope = f.session.snapshot(), sameCompany = this.readGeneration === scope.generation, keep = sameCompany ? this.data.selectedMapId : '', stationId = (sameCompany ? this.data.stationId : '') || this.initialStation || ''
    this.readGeneration = scope.generation
    this.setData({ available: true, unavailable: false, loading: false, loadingMore: false, detailLoading: false, previewLoading: false, error: '', maps: [], filteredMaps: [], stations: [], stationOptions: [{ name: '全部基地', station_id: '' }], stationIndex: 0, stationId: '', currentMap: null, selectedMapId: '', itemCount: 0, filteredItems: [], selectedItem: null, imageUrl: '', boxStyle: '', jobDisplay: '', hasMore: false, cursor: '' })
    const active = () => sequence === this.sequence && scope.generation === f.session.snapshot().generation
    this.setData({ loading: true })
    try {
      const [options, raw] = await Promise.all([f.api.get('/pond-maps/options'), f.api.get('/pond-maps?limit=50')])
      if (!active()) return
      if (!options || !Array.isArray(options.stations) || options.stations.some(row => !row || typeof row.station_id !== 'string' || typeof row.name !== 'string')) throw new Error('基地目录未完整读取，请重试')
      const result = pageRows(raw, '', this.cursors), stationOptions = [{ name: '全部基地', station_id: '' }, ...options.stations], index = Math.max(0, stationOptions.findIndex(row => row.station_id === stationId))
      this.initialStation = ''
      this.setData({ stations: options.stations, stationOptions, stationIndex: index, stationId: stationOptions[index].station_id, maps: [...new Map(result.items.map(row => [row.map_id, row])).values()], hasMore: result.has_more, cursor: result.has_more ? result.next_cursor : '' })
      this.filterMaps()
      if (keep && this.data.filteredMaps.some(row => row.map_id === keep)) await this.openMap(keep)
    } catch (error) {
      if (!active() && !f.sessionExpired(error, scope)) return
      if (error.status === 404 && sequence === this.sequence) this.clearReads('', true)
      else this.handleError(error, scope, sequence)
    } finally { if (active()) this.setData({ loading: false }) }
  },
  filterMaps() { this.setData({ filteredMaps: this.data.maps.filter(row => !this.data.stationId || row.station_id === this.data.stationId).map(row => ({ ...row, stationName: (this.data.stations.find(base => base.station_id === row.station_id) || {}).name || '基地', jobDisplay: row.latest_job ? jobs[row.latest_job.state] || '等待负责人核对' : '尚未识别' })) }) },
  openStationPicker() {
    if (!this.data.available || this.data.loading || this.readGeneration !== f.session.snapshot().generation) return
    const ticket = this.data.stationPickerTicket + 1
    this.stationPickerScope = { sequence: this.sequence, generation: this.readGeneration, ticket }
    this.setData({ stationPickerOpen: true, stationDraftIndex: this.data.stationIndex, stationPickerTicket: ticket })
  },
  stationPickerActive(event) {
    const scope = this.stationPickerScope
    return Boolean(scope && this.data.stationPickerOpen && scope.sequence === this.sequence && scope.generation === f.session.snapshot().generation && Number(event.currentTarget.dataset.ticket) === scope.ticket)
  },
  chooseStationDraft(event) {
    if (!this.stationPickerActive(event)) return
    const index = Number(event.currentTarget.dataset.index)
    if (Number.isInteger(index) && this.data.stationOptions[index]) this.setData({ stationDraftIndex: index })
  },
  cancelStationPicker(event) {
    if (event && !this.stationPickerActive(event)) return
    this.stationPickerScope = null
    this.setData({ stationPickerOpen: false, stationDraftIndex: 0 })
  },
  preventPageScroll() {},
  confirmStationPicker(event) {
    if (!this.stationPickerActive(event)) return
    const index = this.data.stationDraftIndex, station = this.data.stationOptions[index]
    if (!station) return
    const selected = this.data.maps.find(row => row.map_id === this.data.selectedMapId)
    this.cancelStationPicker()
    this.setData({ stationId: station.station_id, stationIndex: index }); this.filterMaps()
    if (selected && station.station_id && selected.station_id !== station.station_id) { this.detailSequence++; this.mapItems = []; this.setData({ currentMap: null, selectedMapId: '', itemCount: 0, filteredItems: [], selectedItem: null, imageUrl: '', boxStyle: '', detailLoading: false, previewLoading: false, jobDisplay: '' }) }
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
      if (maps.length > 10000) throw new Error('塘图较多，请联系公司负责人整理目录')
      this.cursors.add(cursor); this.setData({ maps, hasMore: result.has_more, cursor: result.has_more ? result.next_cursor : '' }); this.filterMaps()
    } catch (error) { this.handleError(error, scope, sequence) } finally { if (active()) this.setData({ loadingMore: false }) }
  },
  async openMap(event) {
    const id = typeof event === 'string' ? event : event.currentTarget.dataset.id
    const listed = this.data.filteredMaps.find(row => row.map_id === id)
    if (!listed || !this.data.available || this.readGeneration !== f.session.snapshot().generation) return
    const scope = f.session.snapshot(), sequence = this.sequence, detail = (this.detailSequence || 0) + 1; this.detailSequence = detail
    const active = () => sequence === this.sequence && detail === this.detailSequence && scope.generation === f.session.snapshot().generation
    this.mapItems = []
    this.setData({ selectedMapId: id, detailLoading: true, previewLoading: false, currentMap: null, itemCount: 0, filteredItems: [], selectedItem: null, imageUrl: '', imageFailed: false, boxStyle: '', jobDisplay: '', error: '' })
    let received = false
    try {
      const value = await f.api.get('/pond-maps/' + encodeURIComponent(id))
      if (!active()) return
      if (!value || !value.map || value.map.map_id !== id || value.map.station_id !== listed.station_id || !Array.isArray(value.items) || value.items.length > 1000 || value.items.some(row => !row || typeof row.item_id !== 'string' || !row.item_id) || new Set(value.items.map(row => row.item_id)).size !== value.items.length) throw new Error('塘图资料未完整读取，请重试')
      received = true
      const job = value.latest_job || value.map.latest_job
      this.mapItems = value.items.map(itemView)
      this.setData({ currentMap: { ...value.map, stationName: listed.stationName }, itemCount: this.mapItems.length, jobDisplay: job ? jobs[job.state] || '等待负责人核对' : '尚未识别' }); this.filterItems()
      const signed = await f.api.post('/media/' + encodeURIComponent(value.map.asset_id) + '/access-url', { purpose: 'VIEW' })
      if (active()) this.setData({ imageUrl: privateImage(signed), imageTicket: detail })
    } catch (error) {
      if (error.status === 404 && active()) this.setData({ error: received ? '原图暂不可用，请重新读取' : '这张塘图暂不可用，请重新选择', ...(received ? {} : { currentMap: null, selectedMapId: '' }) })
      else this.handleError(error, scope, sequence, detail)
    } finally { if (active()) this.setData({ detailLoading: false }) }
  },
  search(event) { this.setData({ search: event.detail.value }); this.filterItems() },
  filterItems() {
    const query = this.data.search.trim(), rows = (this.mapItems || []).filter(row => !query || row.codeDisplay.includes(query) || text(row.code_text).includes(query) || text((row.matched_unit || {}).code).includes(query))
    // 清单只传可见字段，避免1000项的原文/疑点被重复传入视图层。
    this.setData({ filteredItems: rows.map(({ item_id, codeDisplay, areaDisplay, stateDisplay }) => ({ item_id, codeDisplay, areaDisplay, stateDisplay })) })
    if (this.data.selectedItem && !rows.some(row => row.item_id === this.data.selectedItem.item_id)) this.setData({ selectedItem: null, boxStyle: '' })
  },
  chooseItem(event) {
    if (this.readGeneration !== f.session.snapshot().generation) return
    const id = event.currentTarget.dataset.id, item = this.data.filteredItems.some(row => row.item_id === id) && (this.mapItems || []).find(row => row.item_id === id)
    if (!item) return
    const box = item.bbox
    this.setData({ selectedItem: item, boxStyle: validBox(box) ? `left:${box[0] * 100}%;top:${box[1] * 100}%;width:${(box[2] - box[0]) * 100}%;height:${(box[3] - box[1]) * 100}%;` : '' })
  },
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
    const active = () => sequence === this.sequence && detail === this.detailSequence && scope.generation === f.session.snapshot().generation
    this.setData({ previewLoading: true, error: '' })
    try {
      const signed = await f.api.post('/media/' + encodeURIComponent(map.asset_id) + '/access-url', { purpose: 'VIEW' })
      if (!active()) return
      const url = privateImage(signed)
      const path = await new Promise((resolve, reject) => wx.downloadFile({ url, success: result => result.statusCode === 200 && result.tempFilePath ? resolve(result.tempFilePath) : reject(Object.assign(new Error([401, 403].includes(result.statusCode) ? '原图暂不可访问，请重新读取' : '原图下载未完成，请重试'), [401, 403].includes(result.statusCode) ? { status: result.statusCode } : {})), fail: () => reject(new Error('原图下载失败，请检查网络后重试')) }))
      if (!active()) return
      await new Promise((resolve, reject) => wx.previewImage({ urls: [path], success: resolve, fail: () => reject(new Error('原图无法打开，请重试')) }))
    } catch (error) { this.handleError(error, scope, sequence, detail) } finally { if (this.previewPending === attempt) this.previewPending = null; if (active()) this.setData({ previewLoading: false }) }
  },
  refreshMap() { if (this.data.selectedMapId) return this.openMap(this.data.selectedMapId) }
})
