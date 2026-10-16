const storage = require('../../services/storage')
const cloudSvc = require('../../services/cloud')
const resources = require('../../services/resources')
const speciesConfig = require('../../services/speciesConfig')
const { getLocationIfPermitted } = require('../../utils/location')
const { formatDayKey } = require('../../utils/date')

const STAGES = {
  inactive: { value: 'inactive', label: '未养殖' },
  entry: { value: 'entry', label: '进栏登记' },
  daily: { value: 'daily', label: '养殖记录' },
  exit: { value: 'exit', label: '出栏登记' }
}

const ENTRY_BASE_FIELD_ORDER = [
  'supplier',
  'entryTime',
  'entryQuantity',
  'breed',
  'feedVendor',
  'entryFeedWeight',
  'initialChickenAge'
]

const EXIT_BASE_FIELD_ORDER = [
  'exitTime',
  'exitQuantity',
  'exitBreed',
  'exitWeight',
  'exitQuality'
]

const DAILY_BASE_FIELD_ORDER = [
  'feedSupplementWeight',
  'feedSupplementVendor',
  'temperature',
  'humidity',
  'chickenAge',
  'feedSuggestion',
  'totalFeed',
  'currentQuantity',
  'remainingFeed',
  'remark'
]

const DEFAULT_BASE_FORM = {
  temperature: '',
  humidity: '',
  chickenAge: '',
  feedGrams: '',
  remark: '',
  feedSuggestion: '',
  batchId: '',
  feedSupplementWeight: '',
  feedSupplementVendor: '',
  deaths: '',
  totalFeed: '',
  deathsConfirmed: false
}

const DEFAULT_ENTRY_FORM = {
  supplier: '',
  entryTime: '',
  entryQuantity: '',
  breed: '',
  feedVendor: '',
  initialChickenAge: '',
  entryFeedWeight: '',
  entryDayKey: '',
  batchId: '',
  inspectionCert: null
}

const DEFAULT_EXIT_FORM = {
  exitTime: '',
  exitQuantity: '',
  exitBreed: '',
  exitWeight: '',
  exitQuality: '',
  exitDayKey: '',
  batchId: '',
  inspectionCert: null
}

const REQUIRED_ENTRY_FIELDS = ['supplier', 'entryTime', 'entryQuantity', 'breed', 'feedVendor', 'initialChickenAge', 'entryFeedWeight']
const REQUIRED_EXIT_FIELDS = ['exitTime', 'exitQuantity', 'exitBreed', 'exitWeight', 'exitQuality']

function resolveRequiredBaseKeys(speciesId, type) {
  const { disabledBaseKeys } = speciesConfig.getSectionMeta(speciesId, type)
  const disabledSet = new Set(Array.isArray(disabledBaseKeys) ? disabledBaseKeys : [])
  const meta =
    type === 'entry'
      ? speciesConfig.getEntryFieldMeta(speciesId)
      : type === 'exit'
      ? speciesConfig.getExitFieldMeta(speciesId)
      : speciesConfig.getDailyFieldMeta(speciesId)
  if (!meta || typeof meta !== 'object') return []
  return Object.keys(meta).filter(key => {
    const fieldMeta = meta[key]
    return fieldMeta && fieldMeta.required && !disabledSet.has(key)
  })
}

function resolveActiveBaseKeys(speciesId, type) {
  const { baseOrder, disabledBaseKeys } = speciesConfig.getSectionMeta(speciesId, type)
  const disabledSet = new Set(Array.isArray(disabledBaseKeys) ? disabledBaseKeys : [])
  const order = Array.isArray(baseOrder) ? baseOrder : []
  return order.filter(key => !disabledSet.has(key))
}

let entryRequiredKeys = REQUIRED_ENTRY_FIELDS.slice()
let exitRequiredKeys = REQUIRED_EXIT_FIELDS.slice()
let exitActiveBaseKeys = []
let dailyRequiredKeys = []

function formatEntryFeedWeightForInput(value) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return ''
    const asNumber = Number(trimmed)
    if (!Number.isFinite(asNumber)) return ''
    value = asNumber
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  if (value === 0) return '0'
  const kg = Math.round((value / 1000) * 1000) / 1000
  return `${kg}`
}

function parseEntryFeedWeightToGrams(value) {
  if (value === undefined || value === null) return 0
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0
  }
  const text = `${value}`.trim()
  if (!text) return 0
  const num = Number(text)
  if (!Number.isFinite(num)) return 0
  return Math.round(num * 1000)
}

function sanitizeCertificateForStorage(cert) {
  if (!cert || typeof cert !== 'object') return null
  const sanitized = {
    fileId: typeof cert.fileId === 'string' ? cert.fileId : '',
    cloudPath: typeof cert.cloudPath === 'string' ? cert.cloudPath : '',
    uploadedAt: Number(cert.uploadedAt) || 0,
    localPath: typeof cert.localPath === 'string' ? cert.localPath : '',
    previewUrl: typeof cert.previewUrl === 'string' ? cert.previewUrl : '',
    status: typeof cert.status === 'string' ? cert.status : '',
    error: typeof cert.error === 'string' ? cert.error : ''
  }
  if (!sanitized.localPath && typeof cert.tempFilePath === 'string') {
    sanitized.localPath = cert.tempFilePath
  }
  if (!sanitized.previewUrl && sanitized.localPath) {
    sanitized.previewUrl = sanitized.localPath
  }
  return sanitized
}

function normalizeCertificateForForm(...sources) {
  let merged = null
  sources.forEach(src => {
    if (!src || typeof src !== 'object') return
    merged = merged ? { ...merged, ...src } : { ...src }
  })
  if (!merged) return null
  const normalized = {
    localPath: merged.localPath || merged.tempFilePath || '',
    fileId: merged.fileId || '',
    cloudPath: merged.cloudPath || '',
    uploadedAt: Number(merged.uploadedAt) || 0,
    previewUrl: merged.previewUrl || '',
    status: merged.status || '',
    error: merged.error || ''
  }
  if (!normalized.previewUrl && normalized.localPath) {
    normalized.previewUrl = normalized.localPath
  }
  return normalized
}

function cloneExtras(map) {
  if (!map || typeof map !== 'object') return {}
  const cloned = {}
  Object.keys(map).forEach(key => {
    cloned[key] = map[key]
  })
  return cloned
}

function buildFormSections(speciesId, type) {
  const fields = speciesConfig.getExtraFields(speciesId, type) || []
  const { sections, sectionMap: assignmentMap, baseOrder: configuredBaseOrder, disabledBaseKeys } = speciesConfig.getSectionMeta(speciesId, type)
  const baseOrder =
    (configuredBaseOrder && configuredBaseOrder.length
      ? configuredBaseOrder
      : type === 'entry'
      ? ENTRY_BASE_FIELD_ORDER
      : type === 'exit'
      ? EXIT_BASE_FIELD_ORDER
      : type === 'daily'
      ? DAILY_BASE_FIELD_ORDER
      : []) || []
  const disabledBaseSet = new Set(Array.isArray(disabledBaseKeys) ? disabledBaseKeys : [])
  const sectionOrder = []
  const sectionMap = {}
  ;(sections || []).forEach(section => {
    const id =
      (section && (section.id || section.key)) || ''
    if (!id) return
    sectionOrder.push(id)
    sectionMap[id] = {
      id,
      label: section.label || '未命名分组',
      description: section.description || '',
      fields: [],
      baseKeys: [],
      showHeader: true
    }
  })
  const defaultSectionId = `__default_${type}`
  const defaultSection = {
    id: defaultSectionId,
    label: '未分组字段',
    description: '',
    isDefault: true,
    fields: [],
    baseKeys: [],
    showHeader: sectionOrder.length > 0
  }
  const resolveSection = key => {
    const assigned =
      key &&
      assignmentMap &&
      typeof assignmentMap[key] === 'string'
        ? assignmentMap[key]
        : ''
    if (assigned && sectionMap[assigned]) return sectionMap[assigned]
    return defaultSection
  }
  baseOrder.forEach(key => {
    if (disabledBaseSet.has(key)) return
    resolveSection(key).baseKeys.push(key)
  })
  fields.forEach(field => {
    const sectionId = field.sectionId ? field.sectionId.trim() : ''
    const target =
      sectionId && sectionMap[sectionId]
        ? sectionMap[sectionId]
        : defaultSection
    target.fields.push({ ...field })
  })
  const ordered = []
  sectionOrder.forEach(id => {
    if (
      sectionMap[id] &&
      (sectionMap[id].fields.length || sectionMap[id].baseKeys.length)
    ) {
      ordered.push(sectionMap[id])
    }
  })
  if (
    defaultSection.fields.length ||
    defaultSection.baseKeys.length ||
    !ordered.length
  ) {
    ordered.push(defaultSection)
  }
  return ordered
}

function isValueFilled(value) {
  if (value === undefined || value === null) return false
  if (typeof value === 'number') return true
  const text = `${value}`.trim()
  return text !== ''
}

function buildDailyMetaPayload(state, context) {
  const resourceTree = storage.getCachedResourceTree(context ? context.tenantId : '')
  const resourceVersion = resourceTree && Number.isFinite(resourceTree.resourceVersion) ? resourceTree.resourceVersion : 0
  return {
    dailySchemaSnapshot: buildDailySchemaSnapshot(state),
    dailyRequiredKeys: Array.isArray(state.dailyRequiredKeys) ? state.dailyRequiredKeys : [],
    speciesSchemaVersion: resourceVersion,
    speciesName: context && context.speciesName ? context.speciesName : '',
    groupName: context && context.groupName ? context.groupName : '',
    unitName: context && context.unitName ? context.unitName : ''
  }
}

function buildCollapseState(prev = {}, sections = []) {
  const next = {}
  ;(sections || []).forEach(section => {
    if (!section || !section.id) return
    next[section.id] = Object.prototype.hasOwnProperty.call(prev || {}, section.id)
      ? !!prev[section.id]
      : false
  })
  return next
}

function resolveCertificatePreview(cert) {
  if (!cert || typeof cert !== 'object') return ''
  return cert.previewUrl || cert.localPath || ''
}

function normalizeEntryInfoForStorage(entryInfo = {}) {
  if (!entryInfo || typeof entryInfo !== 'object') return entryInfo || null
  const normalized = { ...entryInfo }
  if (Object.prototype.hasOwnProperty.call(entryInfo, 'entryFeedWeight')) {
    normalized.entryFeedWeight = parseEntryFeedWeightToGrams(entryInfo.entryFeedWeight)
  }
  if (Object.prototype.hasOwnProperty.call(entryInfo, 'inspectionCert')) {
    normalized.inspectionCert = sanitizeCertificateForStorage(entryInfo.inspectionCert)
  }
  return normalized
}

function normalizeExitInfoForStorage(exitInfo = {}) {
  if (!exitInfo || typeof exitInfo !== 'object') return exitInfo || null
  const normalized = { ...exitInfo }
  if (Object.prototype.hasOwnProperty.call(exitInfo, 'inspectionCert')) {
    normalized.inspectionCert = sanitizeCertificateForStorage(exitInfo.inspectionCert)
  }
  return normalized
}

function formatHistoryStatus(status) {
  if (!status) return '草稿'
  const map = {
    entry: '进栏',
    completed: '出栏完成',
    inactive: '出栏完成',
    draft: '草稿',
    草稿: '草稿',
    已提交: '已提交'
  }
  if (map[status]) return map[status]
  return status
}

function buildDailySchemaSnapshot(state = {}) {
  const sections = (state.extraSections && state.extraSections.daily) || []
  const dailyFieldMeta = state.dailyFieldMeta || {}
  const dailyExtraFields = Array.isArray(state.dailyExtraFields) ? state.dailyExtraFields : []
  const snapshot = []
  sections.forEach(section => {
    const sectionId = section.id || section.key || ''
    if (sectionId) {
      snapshot.push({
        nodeType: 'section',
        type: 'section',
        id: sectionId,
        key: sectionId,
        label: section.label || sectionId,
        description: section.description || ''
      })
    }
    ;(section.baseKeys || []).forEach(key => {
      if (!key) return
      const meta = dailyFieldMeta[key] || {}
      const valueType = meta.valueType || meta.type || deduceBaseType(key)
      snapshot.push({
        key,
        label: meta.label || key,
        placeholder: meta.placeholder || '',
        required: !!meta.required,
        type: meta.type || deduceBaseType(key),
        valueType,
        defaultValue: meta.defaultValue !== undefined ? meta.defaultValue : '',
        sectionId: sectionId,
        options: Array.isArray(meta.options) ? meta.options : []
      })
    })
    ;(section.fields || []).forEach(field => {
      if (!field || !field.key) return
      snapshot.push({
        key: field.key,
        label: field.label || field.key,
        placeholder: field.placeholder || '',
        required: !!field.required,
        type: field.type || 'text',
        valueType: field.valueType || field.type || 'text',
        defaultValue: field.defaultValue !== undefined ? field.defaultValue : '',
        rows: field.rows,
        options: Array.isArray(field.options) ? field.options : [],
        sectionId: sectionId
      })
    })
  })
  return snapshot
}

function buildRequiredDailyList(state) {
  const requiredList = []
  const requiredKeys = Array.isArray(state.dailyRequiredKeys) ? state.dailyRequiredKeys : []
  const dailyFieldMeta = state.dailyFieldMeta || {}
  const todayForm = state.todayForm || {}
  const dailyExtras = state.dailyExtras || {}
  const formatVal = (val, fallback = '') => {
    if (val === undefined || val === null) {
      return fallback
    }
    if (typeof val === 'number') return `${val}`
    const text = `${val}`.trim()
    return text || fallback
  }
  requiredKeys.forEach(key => {
    const meta = dailyFieldMeta[key] || {}
    const val = formatVal(todayForm[key], formatVal(meta.defaultValue || ''))
    requiredList.push({
      key,
      label: meta.label || key,
      value: val
    })
  })
  const extraFields = Array.isArray(state.dailyExtraFields) ? state.dailyExtraFields : []
  extraFields.forEach(field => {
    if (!field || !field.required) return
    const val = formatVal(dailyExtras[field.key], formatVal(field.defaultValue || ''))
    requiredList.push({
      key: field.key,
      label: field.label || field.key,
      value: val
    })
  })
  return requiredList
}

function getDetailValue(detail) {
  if (detail === null || detail === undefined) return ''
  if (typeof detail === 'string') return detail
  if (typeof detail === 'number') return `${detail}`
  if (typeof detail === 'object' && detail !== null && Object.prototype.hasOwnProperty.call(detail, 'value')) {
    return detail.value
  }
  return ''
}

function isEntryComplete(entry = {}, requiredKeys = entryRequiredKeys) {
  const keys = Array.isArray(requiredKeys) ? requiredKeys : entryRequiredKeys
  if (!keys || !keys.length) return true
  return keys.every(key => {
    const value = entry[key]
    return value !== undefined && `${value}`.trim() !== ''
  })
}

function hasExitContent(exit = {}, contentKeys = exitRequiredKeys) {
  let keys = Array.isArray(contentKeys) ? contentKeys : exitRequiredKeys
  if (!keys || !keys.length) {
    keys = exitActiveBaseKeys && exitActiveBaseKeys.length ? exitActiveBaseKeys : []
  }
  if (!keys || !keys.length) return false
  return keys.some(key => {
    const value = exit[key]
    return value !== undefined && `${value}`.trim() !== ''
  })
}

function isExitComplete(exit = {}, requiredKeys = exitRequiredKeys) {
  const keys = Array.isArray(requiredKeys) ? requiredKeys : exitRequiredKeys
  if (!hasExitContent(exit, keys)) return false
  if (!keys || !keys.length) return true
  return keys.every(key => {
    const value = exit[key]
    return value !== undefined && `${value}`.trim() !== ''
  })
}

function buildEntryForm(dayKey, fromInfo, fromBatch) {
  const merged = {
    ...DEFAULT_ENTRY_FORM,
    entryDayKey: dayKey,
    ...(fromBatch || {}),
    ...(fromInfo || {})
  }
  merged.inspectionCert = normalizeCertificateForForm(
    fromBatch && fromBatch.inspectionCert,
    fromInfo && fromInfo.inspectionCert
  )
  return merged
}

function buildExitForm(dayKey, fromInfo, fromBatch) {
  const merged = {
    ...DEFAULT_EXIT_FORM,
    exitDayKey: dayKey,
    ...(fromBatch || {}),
    ...(fromInfo || {})
  }
  merged.inspectionCert = normalizeCertificateForForm(
    fromBatch && fromBatch.inspectionCert,
    fromInfo && fromInfo.inspectionCert
  )
  return merged
}

function buildBaseForm(info) {
  return {
    ...DEFAULT_BASE_FORM,
    ...(info || {})
  }
}

function buildHistorySubtitle(info) {
  if (!info) return ''
  if (info.exitInfo) {
    const exit = info.exitInfo
    const segments = []
    if (exit.exitQuantity) segments.push(`出栏 ${exit.exitQuantity}羽`)
    if (exit.exitBreed) segments.push(exit.exitBreed)
    if (exit.exitWeight) segments.push(`${exit.exitWeight}kg`)
    if (exit.exitQuality) segments.push(exit.exitQuality)
    return segments.join(' · ') || '出栏记录'
  }
  if (info.entryInfo) {
    const entry = info.entryInfo
    const segments = []
    if (entry.entryQuantity) segments.push(`进栏 ${entry.entryQuantity}羽`)
    if (entry.breed) segments.push(entry.breed)
    if (entry.feedVendor) segments.push(entry.feedVendor)
    return segments.join(' · ') || '进栏记录'
  }
  const segments = []
  if (info.temperature) segments.push(`温 ${info.temperature}℃`)
  if (info.humidity) segments.push(`湿 ${info.humidity}%`)
  if (info.feedGrams) segments.push(`饲料 ${info.feedGrams}克`)
  return segments.join(' · ') || '日常记录'
}

function compareDayKeys(a, b) {
  if (!a && !b) return 0
  if (!a) return -1
  if (!b) return 1
  if (a === b) return 0
  return a < b ? -1 : 1
}

function getDayContext(stats, dayKey) {
  if (!stats) {
    return { quantityBefore: 0, remainingBefore: 0, dayStat: null }
  }
  const dayStat = stats.dayStats ? stats.dayStats[dayKey] : null
  if (dayStat) {
    return {
      quantityBefore: dayStat.quantityBefore,
      remainingBefore: dayStat.remainingBefore !== undefined ? dayStat.remainingBefore : (stats.initialRemaining || 0),
      dayStat
    }
  }
  const keys = Object.keys(stats.dayStats || {}).sort(compareDayKeys)
  let deathsBefore = 0
  let remainingBefore = stats.initialRemaining || 0
  keys.forEach(k => {
    if (k < dayKey) {
      const stat = stats.dayStats[k] || {}
      deathsBefore += stat.deaths || 0
      if (stat.remainingAfter !== undefined) {
        remainingBefore = stat.remainingAfter
      }
    }
  })
  const quantityBefore = Math.max(0, (stats.entryQuantity || 0) - deathsBefore)
  return { quantityBefore, remainingBefore, dayStat: null }
}

function resolveRemainingBefore(stats, dayKey) {
  if (!stats) return 0
  const context = getDayContext(stats, dayKey)
  if (!context) return 0
  if (context.dayStat && context.dayStat.remainingBefore !== undefined) {
    return context.dayStat.remainingBefore
  }
  if (context.remainingBefore !== undefined) {
    return context.remainingBefore
  }
  return stats.initialRemaining || 0
}

function buildLastBatchSummary(batch) {
  if (!batch) return null
  const entry = batch.entryInfo || {}
  const exit = batch.exitInfo || {}
  const metrics = storage.computeBatchMetrics(batch.id || batch.batchId || '')
  return {
    id: batch.id,
    entryDay: entry.entryDayKey || batch.entryDayKey || '',
    exitDay: exit.exitDayKey || batch.exitDayKey || '',
    quantity: exit.exitQuantity || entry.entryQuantity || '',
    weight: exit.exitWeight || '',
    breed: exit.exitBreed || entry.breed || '',
    supplier: entry.supplier || '',
    feedVendor: entry.feedVendor || '',
    remainingFeed: metrics ? Math.round((metrics.remainingFeed || 0) * 100) / 100 : '--',
    currentQuantity: metrics ? metrics.currentQuantity : '--'
  }
}

function resolveStage(activeBatch, entryForm) {
  if (!activeBatch) return STAGES.inactive.value
  if (!isEntryComplete(entryForm || activeBatch.entryInfo)) {
    return STAGES.entry.value
  }
  return STAGES.daily.value
}

const DEFAULT_SPECIES_ID = speciesConfig.getDefaultSpeciesId()
entryRequiredKeys = resolveRequiredBaseKeys(DEFAULT_SPECIES_ID, 'entry')
exitRequiredKeys = resolveRequiredBaseKeys(DEFAULT_SPECIES_ID, 'exit')
exitActiveBaseKeys = resolveActiveBaseKeys(DEFAULT_SPECIES_ID, 'exit')
const INITIAL_ENTRY_SECTIONS = buildFormSections(DEFAULT_SPECIES_ID, 'entry')
const INITIAL_EXIT_SECTIONS = buildFormSections(DEFAULT_SPECIES_ID, 'exit')
const INITIAL_DAILY_SECTIONS = buildFormSections(DEFAULT_SPECIES_ID, 'daily')

Page({
  data: {
    todayDayKey: '',
    todayForm: { ...DEFAULT_BASE_FORM },
    entryForm: { ...DEFAULT_ENTRY_FORM },
    exitForm: { ...DEFAULT_EXIT_FORM },
    context: null,
    speciesId: DEFAULT_SPECIES_ID,
    entryFieldMeta: speciesConfig.getEntryFieldMeta(DEFAULT_SPECIES_ID),
    exitFieldMeta: speciesConfig.getExitFieldMeta(DEFAULT_SPECIES_ID),
    dailyFieldMeta: speciesConfig.getDailyFieldMeta(DEFAULT_SPECIES_ID),
    entryRequiredKeys,
    exitRequiredKeys,
    entryExtraFields: speciesConfig.getExtraFields(DEFAULT_SPECIES_ID, 'entry'),
    exitExtraFields: speciesConfig.getExtraFields(DEFAULT_SPECIES_ID, 'exit'),
    dailyExtraFields: speciesConfig.getExtraFields(DEFAULT_SPECIES_ID, 'daily'),
    extraSections: {
      entry: INITIAL_ENTRY_SECTIONS,
      exit: INITIAL_EXIT_SECTIONS,
      daily: INITIAL_DAILY_SECTIONS
    },
    extraSectionCollapse: {
      entry: buildCollapseState({}, INITIAL_ENTRY_SECTIONS),
      exit: buildCollapseState({}, INITIAL_EXIT_SECTIONS),
      daily: buildCollapseState({}, INITIAL_DAILY_SECTIONS)
    },
    dailyRequiredKeys: [],
    entryExtras: {},
    exitExtras: {},
    dailyExtras: {},
    stockUnitText: '只',
    activeBatch: null,
    lastBatchSummary: null,
    batchStats: null,
    todayFeedTotal: 0,
    todayQuantityBefore: 0,
    remainingFeedText: '--',
    currentQuantityDisplay: '--',
    stage: STAGES.inactive.value,
    stageLabel: STAGES.inactive.label,
    feedSuggestionText: '',
    historyList: [],
    importantInfo: { batchId: '', chickenAge: '', requiredList: [] },
    exitFormVisible: false,
    exitFormFilled: false,
    entryFormDirty: false,
    exitFormDirty: false,
    deathsConfirmed: false,
    pendingDeaths: '',
    deathsSelectionStart: -1,
    deathsSelectionEnd: -1,
    entryCertPreview: '',
    exitCertPreview: '',
    entryCertLoading: false,
    exitCertLoading: false,
    captureBusy: false
  },
  applySpeciesConfig(speciesId) {
    const effective = speciesId || speciesConfig.getDefaultSpeciesId()
    const nextEntryRequired = resolveRequiredBaseKeys(effective, 'entry')
    const nextExitRequired = resolveRequiredBaseKeys(effective, 'exit')
    const nextDailyRequired = resolveRequiredBaseKeys(effective, 'daily')
    const nextExitActiveBase = resolveActiveBaseKeys(effective, 'exit')
    entryRequiredKeys = nextEntryRequired
    exitRequiredKeys = nextExitRequired
    exitActiveBaseKeys = nextExitActiveBase
    dailyRequiredKeys = nextDailyRequired
    this.setData({
      speciesId: effective,
      entryFieldMeta: speciesConfig.getEntryFieldMeta(effective),
      exitFieldMeta: speciesConfig.getExitFieldMeta(effective),
      dailyFieldMeta: speciesConfig.getDailyFieldMeta(effective),
      entryRequiredKeys: nextEntryRequired,
      exitRequiredKeys: nextExitRequired,
      dailyRequiredKeys: nextDailyRequired,
      entryExtraFields: speciesConfig.getExtraFields(effective, 'entry'),
      exitExtraFields: speciesConfig.getExtraFields(effective, 'exit'),
      dailyExtraFields: speciesConfig.getExtraFields(effective, 'daily'),
      entryExtras: {},
      exitExtras: {},
      dailyExtras: {}
    })
    this.refreshExtraSections(effective)
  },
  async ensureContext() {
    const context = storage.getActiveContext()
    if (!context || !context.unitId) {
      wx.showToast({ title: '请先选择养殖单元', icon: 'none' })
      setTimeout(() => {
        wx.redirectTo({ url: '/pages/daily/context/index' })
      }, 400)
      return false
    }
    if (!this.data.context || this.data.context.unitId !== context.unitId || this.data.context.speciesId !== context.speciesId) {
      this.applySpeciesConfig(context.speciesId || speciesConfig.getDefaultSpeciesId())
    }
    this.setData({ context })
    return true
  },
  refreshExtraSections(speciesId) {
    const entrySections = buildFormSections(speciesId, 'entry')
    const exitSections = buildFormSections(speciesId, 'exit')
    const dailySections = buildFormSections(speciesId, 'daily')
    this.setData({
      extraSections: {
        entry: entrySections,
        exit: exitSections,
        daily: dailySections
      },
      extraSectionCollapse: {
        entry: buildCollapseState(this.data.extraSectionCollapse.entry, entrySections),
        exit: buildCollapseState(this.data.extraSectionCollapse.exit, exitSections),
        daily: buildCollapseState(this.data.extraSectionCollapse.daily, dailySections)
      }
    })
  },
  async updateUnitStatus(nextStatus = '') {
    const context = this.data.context || storage.getActiveContext()
    if (!context || !context.unitId || !context.tenantId || !context.speciesId) return
    const payload = {
      id: context.unitId,
      tenantId: context.tenantId,
      speciesId: context.speciesId,
      groupId: context.groupId || '',
      name: context.unitName || context.unitId,
      status: nextStatus
    }
    try {
      await resources.saveUnit(payload)
    } catch (err) {
      console.warn('update unit status failed', err)
    }
  },
  async handleDailyCapture() {
    if (this.data.captureBusy) return
    const ok = await this.ensureContext()
    if (!ok) return
    const context = this.data.context || storage.getActiveContext()
    const activeBatch = storage.getActiveBatch(context)
    this.setData({ captureBusy: true })
    try {
      const choose = await wx.chooseImage({
        count: 9,
        sizeType: ['compressed'],
        sourceType: ['camera', 'album']
      })
      const files = (choose && choose.tempFilePaths) || []
      if (!files.length) {
        wx.showToast({ title: '未选择照片', icon: 'none' })
        return
      }
      const loc = await getLocationIfPermitted()
      files.forEach(path => {
        storage.addPhoto({
          tempFilePath: path,
          location: loc,
          remark: '',
          weather: null,
          batchId: activeBatch ? activeBatch.id : '',
          type: 'general',
          context,
          speciesId: context ? context.speciesId : '',
          groupId: context ? context.groupId : '',
          unitId: context ? context.unitId : '',
          speciesName: context ? context.speciesName : '',
          groupName: context ? context.groupName : '',
          unitName: context ? context.unitName : '',
          tenantName: context ? context.tenantName : ''
        })
      })
      wx.showToast({ title: `已保存${files.length}张，待上传` })
    } catch (err) {
      wx.showToast({ title: '拍照取消', icon: 'none' })
    } finally {
      this.setData({ captureBusy: false })
    }
  },
  onViewUnitGallery() {
    const context = this.data.context || storage.getActiveContext()
    if (!context || !context.unitId) {
      wx.showToast({ title: '请先选择养殖单元', icon: 'none' })
      return
    }
    const params = [
      `tenantId=${encodeURIComponent(context.tenantId || '')}`,
      `unitId=${encodeURIComponent(context.unitId || '')}`,
      `unitName=${encodeURIComponent(context.unitName || '')}`,
      `speciesId=${encodeURIComponent(context.speciesId || '')}`,
      `speciesName=${encodeURIComponent(context.speciesName || '')}`,
      `groupId=${encodeURIComponent(context.groupId || '')}`,
      `groupName=${encodeURIComponent(context.groupName || '')}`
    ].join('&')
    wx.navigateTo({ url: `/pages/unitGallery/index?${params}` })
  },
  onBackToContextStep() {
    const pages = getCurrentPages()
    const prev = pages.length >= 2 ? pages[pages.length - 2] : null
    const prevRoute = prev ? (prev.route || prev.__route__ || '') : ''
    if (prevRoute === 'pages/daily/context/index') {
      wx.navigateBack({ delta: 1 })
      return
    }
    const active = storage.getActiveContext()
    const preferredStep = active && active.unitId ? 'unit' : ''
    const url = preferredStep
      ? `/pages/daily/context/index?step=${preferredStep}`
      : '/pages/daily/context/index'
    wx.redirectTo({ url })
  },
  onShow() {
    this.ensureContext().then(ok => {
      if (!ok) return
      this.initToday()
      this.refreshHistory()
    })
  },
  onHide() {
    if (this._deathsSelectionTimer) {
      clearTimeout(this._deathsSelectionTimer)
      this._deathsSelectionTimer = null
    }
  },
  onUnload() {
    if (this._deathsSelectionTimer) {
      clearTimeout(this._deathsSelectionTimer)
      this._deathsSelectionTimer = null
    }
  },
  loadBatchSummaries(activeBatch = null) {
    const todayKey = formatDayKey(new Date())
    const context = this.data.context || storage.getActiveContext()
    const latest = storage.getLatestCompletedBatch(context)
    const update = {
      activeBatch,
      lastBatchSummary: buildLastBatchSummary(latest)
    }
    if (activeBatch && activeBatch.id) {
      const metrics = storage.computeBatchMetrics(activeBatch.id)
      update.batchStats = metrics
      if (metrics) {
        const remainingBefore = resolveRemainingBefore(metrics, todayKey)
        update.remainingFeedText = `${Math.max(0, Math.round((remainingBefore || 0) * 100) / 100)}`
        update.currentQuantityDisplay = `${metrics.currentQuantity}`
      }
    }
    this.setData(update)
  },
  initToday() {
    const todayDayKey = formatDayKey(new Date())
    const context = this.data.context || storage.getActiveContext()
    if (!context || !context.unitId) {
      return
    }
    const speciesId = context.speciesId || speciesConfig.getDefaultSpeciesId()
    const perUnitSuffix = speciesId === 'aquaculture' ? '克/尾' : (speciesId === 'goose' ? '克/只' : '克/羽')
    if (speciesId !== this.data.speciesId) {
      this.applySpeciesConfig(speciesId)
    }
    const activeBatch = storage.getActiveBatch(context)
    const todayInfo = storage.getDailyInfo(todayDayKey, activeBatch ? activeBatch.id : '')
    let entryForm = buildEntryForm(todayDayKey, todayInfo && todayInfo.entryInfo, activeBatch && activeBatch.entryInfo)
    if (!entryForm.entryTime) {
      entryForm.entryTime = todayDayKey
    }
    entryForm.entryFeedWeight = formatEntryFeedWeightForInput(entryForm.entryFeedWeight)
    entryForm.batchId = entryForm.batchId || (todayInfo && todayInfo.batchId) || (activeBatch && activeBatch.id) || ''
    const entryExtras = cloneExtras(
      (todayInfo && todayInfo.entryInfo && todayInfo.entryInfo.extra) ||
      (activeBatch && activeBatch.entryInfo && activeBatch.entryInfo.extra) ||
      {}
    )
    if (entryForm.extra) delete entryForm.extra
    const todayExitInfo = todayInfo && todayInfo.exitInfo
    let exitForm = buildExitForm(todayDayKey, todayExitInfo, activeBatch && activeBatch.exitInfo)
    const exitInfoSourceMatchesToday = (info) => {
      if (!info) return false
      if (info.exitDayKey) return info.exitDayKey === todayDayKey
      if (info.exitTime) return info.exitTime === todayDayKey
      return false
    }
    let exitFilled = hasExitContent(exitForm)
    if (!exitInfoSourceMatchesToday(todayExitInfo) && !exitInfoSourceMatchesToday(activeBatch && activeBatch.exitInfo)) {
      exitForm = buildExitForm(todayDayKey, null, null)
      exitFilled = false
    }
    if (!exitForm.exitTime) {
      exitForm.exitTime = todayDayKey
    }
    exitForm.batchId = exitForm.batchId || (todayInfo && todayInfo.batchId) || (activeBatch && activeBatch.id) || ''
    const exitExtras = cloneExtras(
      (todayInfo && todayInfo.exitInfo && todayInfo.exitInfo.extra) ||
      (activeBatch && activeBatch.exitInfo && activeBatch.exitInfo.extra) ||
      {}
    )
    if (exitForm.extra) delete exitForm.extra
    const stage = resolveStage(activeBatch, entryForm)
    const stageLabel = STAGES[stage] ? STAGES[stage].label : ''
    const storedAgeValue = todayInfo && todayInfo.chickenAge !== undefined && todayInfo.chickenAge !== null
      ? Number(todayInfo.chickenAge)
      : NaN
    let computedAge = null
    if (activeBatch) {
      const age = storage.calculateChickenAge(activeBatch, todayDayKey)
      if (typeof age === 'number' && !Number.isNaN(age)) {
        computedAge = age
      }
    }
    let chickenAge = ''
    if (typeof computedAge === 'number' && !Number.isNaN(computedAge)) {
      chickenAge = `${computedAge}`
    } else if (!Number.isNaN(storedAgeValue)) {
      chickenAge = `${storedAgeValue}`
    }
    let todayForm = buildBaseForm(todayInfo)
    todayForm.dayKey = todayDayKey
    todayForm.chickenAge = chickenAge
    const batchId = (todayInfo && todayInfo.batchId) || (activeBatch && activeBatch.id) || ''
    todayForm.batchId = batchId
    todayForm.feedSupplementWeight = todayInfo && todayInfo.feedSupplementWeight !== undefined ? `${todayInfo.feedSupplementWeight}` : (todayForm.feedSupplementWeight || '')
    todayForm.feedSupplementVendor = todayInfo && todayInfo.feedSupplementVendor !== undefined ? todayInfo.feedSupplementVendor : (todayForm.feedSupplementVendor || '')
    todayForm.deaths = todayInfo && todayInfo.deaths !== undefined ? `${todayInfo.deaths}` : (todayForm.deaths || '')
    todayForm.totalFeed = todayInfo && todayInfo.totalFeed !== undefined ? `${todayInfo.totalFeed}` : (todayForm.totalFeed || '')
    todayForm.deathsConfirmed = todayInfo && todayInfo.deathsConfirmed ? true : false
    const dailyExtras = cloneExtras((todayInfo && todayInfo.extras) || {})
    let feedSuggestion = storage.getFeedForAge(Number(chickenAge) || 0)
    if (feedSuggestion !== '' && !Number.isNaN(feedSuggestion)) {
      todayForm.feedSuggestion = `${feedSuggestion}`
      if (!todayForm.feedGrams || `${todayForm.feedGrams}`.trim() === '') {
        todayForm.feedGrams = `${feedSuggestion}`
      }
    }
    if (!exitInfoSourceMatchesToday(todayExitInfo) || (exitForm && exitForm.exitDayKey && exitForm.exitDayKey !== todayDayKey)) {
      exitForm = buildExitForm(todayDayKey, null, null)
      exitForm.exitTime = todayDayKey
      exitFilled = false
    }
    let exitVisible = this.data.exitFormVisible || exitFilled

    if (stage === STAGES.inactive.value) {
      entryForm = buildEntryForm(todayDayKey, null, null)
      entryForm.entryTime = todayDayKey
      exitForm = buildExitForm(todayDayKey, null, null)
      exitForm.exitTime = todayDayKey
      todayForm = {
        ...DEFAULT_BASE_FORM,
        dayKey: todayDayKey,
        batchId: '',
        chickenAge: '',
        feedSuggestion: '',
        feedGrams: '',
        remark: ''
      }
      feedSuggestion = ''
      exitVisible = false
      exitFilled = false
      Object.keys(entryExtras).forEach(key => { delete entryExtras[key] })
      Object.keys(exitExtras).forEach(key => { delete exitExtras[key] })
      Object.keys(dailyExtras).forEach(key => { delete dailyExtras[key] })
    }

    const pendingDeaths = todayForm.deaths || ''

    let batchStats = null
    let todayFeedTotal = Number(todayForm.totalFeed) || 0
    let quantityBefore = 0
    let remainingFeedText = '—'
    let currentQuantityDisplay = '--'
    if (activeBatch) {
      batchStats = storage.computeBatchMetrics(activeBatch.id)
      const dayContext = getDayContext(batchStats, todayDayKey)
      quantityBefore = dayContext.quantityBefore || 0
      if (dayContext.dayStat && dayContext.dayStat.totalFeed !== undefined) {
        todayFeedTotal = dayContext.dayStat.totalFeed
      } else if (!todayFeedTotal) {
        const perChicken = Number(todayForm.feedGrams) || Number(feedSuggestion) || 0
        todayFeedTotal = perChicken * quantityBefore
      }
      const currentQty = batchStats.currentQuantity
      if (currentQty || currentQty === 0) {
        currentQuantityDisplay = `${currentQty}`
      }
      const remainingBefore = resolveRemainingBefore(batchStats, todayDayKey)
      const formatted = Math.max(0, Math.round((remainingBefore || 0) * 100) / 100)
      remainingFeedText = `${formatted}`
    } else {
      quantityBefore = Number(entryForm.entryQuantity) || 0
      currentQuantityDisplay = quantityBefore ? `${quantityBefore}` : '--'
      const initialRemaining = parseEntryFeedWeightToGrams(entryForm.entryFeedWeight)
      remainingFeedText = `${Math.max(0, Math.round(initialRemaining * 100) / 100)}`
    }
    if (!Number.isFinite(todayFeedTotal)) todayFeedTotal = 0
    todayForm.totalFeed = (todayFeedTotal || todayFeedTotal === 0) ? `${todayFeedTotal}` : (todayForm.totalFeed || '')

    this.setData({
      todayDayKey,
      todayForm,
      entryForm,
      exitForm,
      stage,
      stageLabel,
      feedSuggestionText: (feedSuggestion !== '' && !Number.isNaN(feedSuggestion)) ? `${feedSuggestion}${perUnitSuffix}` : '',
      exitFormVisible: exitVisible,
      exitFormFilled: exitFilled && hasExitContent(exitForm),
      entryFormDirty: false,
      exitFormDirty: false,
      batchStats,
      todayFeedTotal: Math.round(todayFeedTotal * 100) / 100,
      todayQuantityBefore: quantityBefore,
      remainingFeedText,
      currentQuantityDisplay,
      deathsConfirmed: !!todayForm.deathsConfirmed,
      pendingDeaths,
      entryCertPreview: resolveCertificatePreview(entryForm.inspectionCert),
      exitCertPreview: resolveCertificatePreview(exitForm.inspectionCert),
      entryExtras,
      exitExtras,
      dailyExtras,
      stockUnitText: speciesId === 'aquaculture' ? '尾' : '只'
    }, () => {
      this.refreshImportantInfo()
    })
    this.loadBatchSummaries(activeBatch)
    this.updateFeedSuggestion({ preserveExistingTotal: true })
    this.ensureCertificatePreview('entry', entryForm.inspectionCert)
    this.ensureCertificatePreview('exit', exitForm.inspectionCert)
  },
  refreshHistory() {
    const context = this.data.context || storage.getActiveContext()
    const all = storage.listDailyInfos()
      .filter(item => {
        if (!item) return false
        if (!context || !context.unitId) return true
        if (item.unitId && item.unitId === context.unitId) return true
        if (!item.unitId && item.batchId && this.data.activeBatch && item.batchId === this.data.activeBatch.id) return true
        return false
      })
      .map(item => {
        const statusText = formatHistoryStatus(item.status)
        return {
          ...item,
          tag: item.exitInfo ? '出栏' : (item.entryInfo ? '进栏' : '日常'),
          tagClass: item.exitInfo ? 'exit' : (item.entryInfo ? 'entry' : 'daily'),
          subtitle: buildHistorySubtitle(item),
          statusText
        }
      })
      .slice(0, 5)
    this.setData({ historyList: all })
  },
  updateFeedSuggestion(options = {}) {
    const { preserveExistingTotal = false } = options
    const { activeBatch, todayDayKey, todayForm, batchStats, currentQuantityDisplay } = this.data
    const speciesId = this.data.speciesId || speciesConfig.getDefaultSpeciesId()
    const perUnitSuffix = speciesId === 'aquaculture' ? '克/尾' : (speciesId === 'goose' ? '克/只' : '克/羽')
    const manualAge = Number(todayForm.chickenAge)
    const computedAge = activeBatch ? storage.calculateChickenAge(activeBatch, todayDayKey) : (Number.isNaN(manualAge) ? 0 : manualAge)
    const ageValue = Number.isNaN(manualAge) ? computedAge : (manualAge || computedAge)
    const feedSuggestion = storage.getFeedForAge(ageValue)
    const hasFeed = feedSuggestion !== '' && !Number.isNaN(feedSuggestion)
    const feedText = hasFeed ? `${feedSuggestion}${perUnitSuffix}` : ''
    const perChickenFeed = hasFeed ? feedSuggestion : (Number(todayForm.feedGrams) || 0)
    let quantityBefore = this.data.todayQuantityBefore || 0
    let totalFeed = preserveExistingTotal && todayForm.totalFeed ? Number(todayForm.totalFeed) || 0 : 0
    if (activeBatch && batchStats) {
      const dayContext = getDayContext(batchStats, todayDayKey)
      quantityBefore = dayContext.quantityBefore || 0
      if (!preserveExistingTotal || !todayForm.totalFeed) {
        if (dayContext.dayStat && dayContext.dayStat.totalFeed !== undefined) {
          totalFeed = dayContext.dayStat.totalFeed
        } else {
          totalFeed = perChickenFeed * quantityBefore
        }
      }
    } else if (!preserveExistingTotal || !todayForm.totalFeed) {
      const qty = Number(currentQuantityDisplay) || quantityBefore || 0
      totalFeed = perChickenFeed * qty
      quantityBefore = qty
    }
    if (!Number.isFinite(totalFeed)) totalFeed = 0
    const patch = {
      ...todayForm,
      chickenAge: Number.isNaN(manualAge) && (computedAge || computedAge === 0) ? `${computedAge}` : todayForm.chickenAge,
      feedSuggestion: hasFeed ? `${feedSuggestion}` : (todayForm.feedSuggestion || ''),
      feedGrams: hasFeed ? `${feedSuggestion}` : (todayForm.feedGrams || ''),
      totalFeed: (totalFeed || totalFeed === 0) ? `${totalFeed}` : (preserveExistingTotal ? todayForm.totalFeed : '')
    }
    this.setData({
      todayForm: patch,
      feedSuggestionText: feedText,
      todayFeedTotal: Math.round(totalFeed * 100) / 100,
      todayQuantityBefore: quantityBefore
    })
    this.refreshImportantInfo()
  },
  refreshImportantInfo() {
    const batchId = this.data.todayForm.batchId || (this.data.activeBatch && this.data.activeBatch.id) || ''
    const requiredList = buildRequiredDailyList({
      dailyRequiredKeys: this.data.dailyRequiredKeys,
      dailyFieldMeta: this.data.dailyFieldMeta,
      dailyExtraFields: this.data.dailyExtraFields,
      todayForm: this.data.todayForm,
      dailyExtras: this.data.dailyExtras
    })
    this.setData({
      importantInfo: {
        batchId: batchId || '--',
        chickenAge: this.data.todayForm.chickenAge || '',
        requiredList
      }
    })
  },
  buildDailyMetaPayload() {
    const context = this.data.context || storage.getActiveContext()
    return buildDailyMetaPayload(this.data, context)
  },
  getCertificateFromState(type) {
    const formKey = type === 'entry' ? 'entryForm' : 'exitForm'
    const form = this.data[formKey] || {}
    return form.inspectionCert || null
  },
  setCertificateInForm(type, cert, { markDirty = false } = {}) {
    const formKey = type === 'entry' ? 'entryForm' : 'exitForm'
    const dirtyKey = type === 'entry' ? 'entryFormDirty' : 'exitFormDirty'
    const previewKey = type === 'entry' ? 'entryCertPreview' : 'exitCertPreview'
    const currentForm = this.data[formKey] || (type === 'entry' ? { ...DEFAULT_ENTRY_FORM } : { ...DEFAULT_EXIT_FORM })
    const nextForm = { ...currentForm, inspectionCert: cert }
    const update = {
      [formKey]: nextForm,
      [previewKey]: resolveCertificatePreview(cert)
    }
    if (markDirty) update[dirtyKey] = true
    this.setData(update)
  },
  async ensureCertificatePreview(type, cert) {
    if (!cert || cert.previewUrl || cert.localPath || !cert.fileId) return
    const loadingKey = type === 'entry' ? 'entryCertLoading' : 'exitCertLoading'
    if (this.data[loadingKey]) return
    this.setData({ [loadingKey]: true })
    try {
      const { fileId } = cert
      if (!fileId) return
      const list = await cloudSvc.getTempUrls([fileId])
      const url = list && list[0] && list[0].tempFileURL
      if (url) {
        const updated = { ...cert, previewUrl: url }
        this.setCertificateInForm(type, updated)
      }
    } catch (err) {
      console.warn('ensureCertificatePreview failed', err)
    } finally {
      this.setData({ [loadingKey]: false })
    }
  },
  async uploadCertificateIfNeeded(type, batchId, { dayKey = '' } = {}) {
    const cert = this.getCertificateFromState(type)
    if (!cert) return null
    const shouldUpload = cert.localPath && (!cert.fileId || cert.status === 'local' || cert.status === 'error')
    if (!shouldUpload) return cert
    const loadingKey = type === 'entry' ? 'entryCertLoading' : 'exitCertLoading'
    const safeBatch = (batchId || this.data.todayForm.batchId || this.data.entryForm.batchId || 'batchless').toString().replace(/[^a-zA-Z0-9_-]/g, '') || 'batchless'
    const daySegment = (dayKey || this.data.todayDayKey || formatDayKey(new Date())).replace(/[^0-9-]/g, '')
    const localPath = cert.localPath
    const extMatch = localPath && localPath.match(/(\.[a-zA-Z0-9]+)$/)
    const ext = extMatch ? extMatch[1] : '.jpg'
    const cloudPath = `certificates/${safeBatch}/${type}-cert-${daySegment}-${Date.now()}${ext}`
    this.setData({ [loadingKey]: true })
    try {
      const fileId = await cloudSvc.uploadToCloud(localPath, cloudPath)
      const updated = {
        ...cert,
        fileId,
        cloudPath,
        uploadedAt: Date.now(),
        status: 'uploaded',
        error: ''
      }
      this.setCertificateInForm(type, updated)
      return updated
    } catch (err) {
      const message = err && (err.errMsg || err.message) ? (err.errMsg || err.message) : '上传失败'
      const updated = { ...cert, status: 'error', error: message }
      this.setCertificateInForm(type, updated)
      wx.showToast({ title: '检疫证上传失败', icon: 'none' })
      return updated
    } finally {
      this.setData({ [loadingKey]: false })
    }
  },
  async onChooseCertificate(e) {
    const { type } = e.currentTarget.dataset
    if (!type) return
    try {
      const choose = await wx.chooseImage({ count: 1, sizeType: ['compressed'], sourceType: ['camera', 'album'] })
      const path = choose.tempFilePaths[0]
      if (!path) return
      const cert = {
        localPath: path,
        fileId: '',
        cloudPath: '',
        uploadedAt: 0,
        previewUrl: path,
        status: 'local',
        error: ''
      }
      this.setCertificateInForm(type, cert, { markDirty: true })
    } catch (err) {
      if (err && err.errMsg && err.errMsg.includes('cancel')) return
      wx.showToast({ title: '选择失败', icon: 'none' })
    }
  },
  async onPreviewCertificate(e) {
    const { type } = e.currentTarget.dataset
    if (!type) return
    const cert = this.getCertificateFromState(type)
    if (!cert) {
      wx.showToast({ title: '暂无检疫证', icon: 'none' })
      return
    }
    await this.ensureCertificatePreview(type, cert)
    const refreshed = this.getCertificateFromState(type)
    const preview = resolveCertificatePreview(refreshed)
    if (preview) {
      wx.previewImage({ urls: [preview], current: preview })
    } else {
      wx.showToast({ title: '暂无预览', icon: 'none' })
    }
  },
  onRemoveCertificate(e) {
    const { type } = e.currentTarget.dataset
    if (!type) return
    wx.showModal({
      title: '删除检疫证',
      content: '确定删除当前检验检疫证吗？',
      success: res => {
        if (res.confirm) {
          this.setCertificateInForm(type, null, { markDirty: true })
        }
      }
    })
  },
  async onCaptureDeathPhoto() {
    try {
      const choose = await wx.chooseImage({ count: 1, sizeType: ['compressed'], sourceType: ['camera', 'album'] })
      const filePath = choose.tempFilePaths[0]
      const location = await getLocationIfPermitted()
      const context = this.data.context || storage.getActiveContext()
      const activeBatch = storage.getActiveBatch(context)
      storage.addPhoto({
        tempFilePath: filePath,
        location,
        remark: '死鸡',
        weather: null,
        batchId: activeBatch ? activeBatch.id : '',
        type: 'exception',
        context
      })
      wx.showToast({ title: '死淘照片已保存' })
    } catch (err) {
      wx.showToast({ title: '拍照取消', icon: 'none' })
    }
  },
  onTodayInput(e) {
    const { name, scope } = e.currentTarget.dataset
    const value = getDetailValue(e.detail)
    if (name === 'pendingDeaths') {
      this.setData({ pendingDeaths: value })
      return
    }
    if (scope === 'daily-extra') {
      const dailyExtras = { ...this.data.dailyExtras, [name]: value }
      this.setData({ dailyExtras })
      return
    }
    const currentForm = this.data.todayForm || {}

    if (name === 'deaths') {
      const qtyBefore = Number(this.data.todayQuantityBefore) || 0
      const deathsNum = Number(value)
      if (!Number.isNaN(deathsNum) && deathsNum > qtyBefore) {
        wx.showToast({ title: '死淘数不能超过当前存栏', icon: 'none' })
        const previousDeaths = currentForm.deaths || ''
        const resetForm = { ...currentForm, deaths: previousDeaths }
        this.setData({
          todayForm: resetForm,
          currentQuantityDisplay: `${Math.max(0, qtyBefore - (Number(previousDeaths) || 0))}`,
          deathsConfirmed: !!currentForm.deathsConfirmed
        })
        return
      }
      currentForm.deathsConfirmed = false
    }

    const todayForm = { ...currentForm, [name]: value }
    const updatedState = { todayForm }
    if (name === 'deaths') {
      updatedState.deathsConfirmed = false
    }
    this.setData(updatedState)
    if (name === 'chickenAge') {
      this.updateFeedSuggestion()
    }
    if (name === 'totalFeed') {
      const total = Number(value) || 0
      this.setData({ todayFeedTotal: Math.round(total * 100) / 100 })
    }
    this.refreshImportantInfo()
  },
  computeTotalsAfterDeaths(deathsValue) {
    const quantityBefore = Number(this.data.todayQuantityBefore) || 0
    const deathsNum = Number(deathsValue) || 0
    const remainingQuantity = Math.max(0, quantityBefore - deathsNum)
    const rawFeedGrams = Number(this.data.todayForm.feedGrams)
    const rawFeedSuggestion = Number(this.data.todayForm.feedSuggestion)
    let perChicken = !Number.isNaN(rawFeedGrams) && rawFeedGrams ? rawFeedGrams : (!Number.isNaN(rawFeedSuggestion) && rawFeedSuggestion ? rawFeedSuggestion : 0)
    if (!Number.isFinite(perChicken)) perChicken = 0
    const totalFeed = Math.round((perChicken * remainingQuantity) * 100) / 100
    return { totalFeed, remainingQuantity }
  },
  applyConfirmedDeaths(deathsValue) {
    const { totalFeed, remainingQuantity } = this.computeTotalsAfterDeaths(deathsValue)
    const normalizedDeaths = Number(deathsValue) || 0
    const updatedForm = {
      ...this.data.todayForm,
      deaths: `${normalizedDeaths}`,
      deathsConfirmed: true,
      totalFeed: `${totalFeed}`
    }
    this.setData({
      todayForm: updatedForm,
      todayFeedTotal: totalFeed,
      currentQuantityDisplay: `${remainingQuantity}`,
      pendingDeaths: `${normalizedDeaths}`,
      deathsConfirmed: true
    })
  },
  async onToggleDeathsConfirm() {
    const { deathsConfirmed, todayForm, todayDayKey, pendingDeaths } = this.data
    if (!todayDayKey) {
      wx.showToast({ title: '无效日期', icon: 'none' })
      return
    }
    if (!deathsConfirmed) {
      const currentStatus = todayForm.status || 'draft'
      const trimmed = `${pendingDeaths}`.trim()
      if (!trimmed) {
        wx.showToast({ title: '请先填写死淘数量', icon: 'none' })
        return
      }
      const deathsNum = Number(trimmed)
      if (Number.isNaN(deathsNum)) {
        wx.showToast({ title: '死淘数量格式错误', icon: 'none' })
        return
      }
      const qtyBefore = Number(this.data.todayQuantityBefore) || 0
      if (deathsNum > qtyBefore) {
        wx.showToast({ title: '死淘数不能超过当前存栏', icon: 'none' })
        return
      }
      this.applyConfirmedDeaths(deathsNum)
      await this.persistDaily(currentStatus)
      wx.showToast({ title: '死淘已确认', icon: 'success' })
    } else {
      const updatedForm = { ...todayForm, deathsConfirmed: false }
      this.setData({
        todayForm: updatedForm,
        deathsConfirmed: false,
        pendingDeaths: `${todayForm.deaths || ''}`
      })
      const ctx = this.data.context || storage.getActiveContext()
      storage.setDailyInfo(todayDayKey, {
        batchId: this.data.todayForm.batchId || (this.data.activeBatch && this.data.activeBatch.id) || '',
        deathsConfirmed: false,
        tenantId: ctx ? (ctx.tenantId || '') : '',
        tenantName: ctx ? (ctx.tenantName || '') : ''
      })
      await this.persistDaily(updatedForm.status || 'draft')
      wx.showToast({ title: '可重新编辑', icon: 'none' })
    }
  },
  onTodayFieldFocus(e) {
    const name = e.currentTarget.dataset.name
    if (name !== 'pendingDeaths') return
    const text = `${this.data.pendingDeaths !== undefined && this.data.pendingDeaths !== null ? this.data.pendingDeaths : ''}`
    if (!text) return
    const length = text.length
    if (length <= 0) return
    if (this._deathsSelectionTimer) {
      clearTimeout(this._deathsSelectionTimer)
    }
    this.setData({
      deathsSelectionStart: 0,
      deathsSelectionEnd: length
    })
    this._deathsSelectionTimer = setTimeout(() => {
      this.setData({
        deathsSelectionStart: -1,
        deathsSelectionEnd: -1
      })
      this._deathsSelectionTimer = null
    }, 0)
  },
  onEntryInput(e) {
    const { name, scope } = e.currentTarget.dataset
    const value = getDetailValue(e.detail)
    if (scope === 'entry-extra') {
      const entryExtras = { ...this.data.entryExtras, [name]: value }
      this.setData({ entryExtras, entryFormDirty: true })
      return
    }
    const entryForm = { ...this.data.entryForm, [name]: value }
    this.setData({ entryForm, entryFormDirty: true })
  },
  onEntryDateChange(e) {
    const value = e && e.detail ? e.detail.value : ''
    if (!value) return
    const entryForm = { ...this.data.entryForm, entryTime: value, entryDayKey: value }
    this.setData({ entryForm, entryFormDirty: true })
    this.updateFeedSuggestion()
  },
  onExitInput(e) {
    const { name, scope } = e.currentTarget.dataset
    const value = getDetailValue(e.detail)
    if (scope === 'exit-extra') {
      const exitExtras = { ...this.data.exitExtras, [name]: value }
      this.setData({ exitExtras, exitFormDirty: true })
      return
    }
    const exitForm = { ...this.data.exitForm, [name]: value }
    this.setData({ exitForm, exitFormDirty: true })
  },
  onExitDateChange(e) {
    const value = e && e.detail ? e.detail.value : ''
    if (!value) return
    const exitForm = { ...this.data.exitForm, exitTime: value, exitDayKey: value }
    this.setData({ exitForm, exitFormDirty: true })
  },
  async ensureEntrySaved() {
    const { entryForm, todayDayKey } = this.data
    const context = this.data.context || storage.getActiveContext()
    const payload = {
      ...entryForm,
      entryDayKey: entryForm.entryDayKey || entryForm.entryTime || todayDayKey,
      entryTime: entryForm.entryTime || entryForm.entryDayKey || todayDayKey
    }
    if (!isEntryComplete(payload)) {
      wx.showToast({ title: '请先完整填写进栏信息', icon: 'none' })
      return null
    }
    payload.inspectionCert = this.getCertificateFromState('entry')
    payload.extra = cloneExtras(this.data.entryExtras)
    const entryInfoForStorage = normalizeEntryInfoForStorage(payload)
    const batch = storage.upsertActiveBatchEntry({ ...entryInfoForStorage }, {}, context)
    payload.batchId = batch.id
    const todayForm = { ...this.data.todayForm, batchId: batch.id }
    if ((!todayForm.chickenAge || `${todayForm.chickenAge}`.trim() === '') && payload.initialChickenAge) {
      todayForm.chickenAge = `${payload.initialChickenAge}`
    }
    const uploadedCert = await this.uploadCertificateIfNeeded('entry', batch.id, { dayKey: todayDayKey }) || this.getCertificateFromState('entry')
    payload.inspectionCert = uploadedCert
    const finalEntryInfoForStorage = normalizeEntryInfoForStorage(payload)
    storage.updateBatch(batch.id, { entryInfo: finalEntryInfoForStorage })
    storage.setDailyInfo(todayDayKey, {
      batchId: batch.id,
      entryInfo: finalEntryInfoForStorage,
      status: 'entry',
      chickenAge: todayForm.chickenAge,
      feedSuggestion: todayForm.feedSuggestion,
      feedSupplementWeight: todayForm.feedSupplementWeight || 0,
      feedSupplementVendor: todayForm.feedSupplementVendor || '',
      deaths: Number(todayForm.deaths) || 0,
      totalFeed: Number(todayForm.totalFeed) || 0,
      deathsConfirmed: this.data.deathsConfirmed,
      extras: cloneExtras(this.data.dailyExtras),
      tenantId: context ? (context.tenantId || '') : '',
      tenantName: context ? (context.tenantName || '') : '',
      speciesId: context ? (context.speciesId || '') : '',
      groupId: context ? (context.groupId || '') : '',
      unitId: context ? (context.unitId || '') : '',
      context
    })
    try {
      await cloudSvc.upsertDailyInfo(todayDayKey, {
        temperature: todayForm.temperature || '',
        humidity: todayForm.humidity || '',
        feedGrams: todayForm.feedGrams || '',
        remark: todayForm.remark || '',
        status: 'entry',
        batchId: batch.id,
        entryInfo: finalEntryInfoForStorage,
        exitInfo: null,
        feedSuggestion: todayForm.feedSuggestion || '',
        feedSupplementWeight: Number(todayForm.feedSupplementWeight) || 0,
        feedSupplementVendor: todayForm.feedSupplementVendor || '',
        deaths: Number(todayForm.deaths) || 0,
        totalFeed: Number(todayForm.totalFeed) || 0,
        deathsConfirmed: this.data.deathsConfirmed,
        extras: cloneExtras(this.data.dailyExtras),
        tenantId: context ? (context.tenantId || '') : '',
        tenantName: context ? (context.tenantName || '') : '',
        speciesId: context ? (context.speciesId || '') : '',
        groupId: context ? (context.groupId || '') : '',
        unitId: context ? (context.unitId || '') : '',
        ...this.buildDailyMetaPayload()
      })
      if (batch && batch.id) {
        const metrics = storage.computeBatchMetrics(batch.id)
        storage.updateBatch(batch.id, {
          feedStats: {
            totalIn: metrics.totalFeedIn,
            totalOut: metrics.totalFeedOut,
            remaining: metrics.remainingFeed
          },
          totals: {
            entryQuantity: metrics.entryQuantity,
            currentQuantity: metrics.currentQuantity,
            totalDeaths: metrics.totalDeaths
          }
        })
        await cloudSvc.upsertBatchRecord({
          id: batch.id,
          tenantId: context ? (context.tenantId || '') : '',
          tenantName: context ? (context.tenantName || '') : '',
          speciesId: context ? (context.speciesId || '') : '',
          speciesName: context ? (context.speciesName || '') : '',
          groupId: context ? (context.groupId || '') : '',
          unitId: context ? (context.unitId || '') : '',
          status: 'active',
          entryInfo: finalEntryInfoForStorage,
          feedStats: {
            totalIn: metrics.totalFeedIn,
            totalOut: metrics.totalFeedOut,
            remaining: metrics.remainingFeed
          },
          totals: {
            entryQuantity: metrics.entryQuantity,
            currentQuantity: metrics.currentQuantity,
            totalDeaths: metrics.totalDeaths
          }
        })
        const remainingBefore = resolveRemainingBefore(metrics, todayDayKey)
        const formatted = Math.max(0, Math.round((remainingBefore || 0) * 100) / 100)
        this.setData({
          batchStats: metrics,
          remainingFeedText: `${formatted}`,
          currentQuantityDisplay: `${metrics.currentQuantity}`
        })
      }
    } catch (err) {
      console.warn('upsert entry cloud sync failed', err)
    }
    this.updateUnitStatus('active')
    this.setData({
      activeBatch: batch,
      entryForm: {
        ...payload,
        entryFeedWeight: formatEntryFeedWeightForInput(finalEntryInfoForStorage.entryFeedWeight)
      },
      stage: STAGES.daily.value,
      stageLabel: STAGES.daily.label,
      entryFormDirty: false,
      todayForm,
      entryCertPreview: resolveCertificatePreview(payload.inspectionCert)
    })
    this.updateFeedSuggestion({ preserveExistingTotal: true })
    return batch
  },
  async saveEntryInfo() {
    const batch = await this.ensureEntrySaved()
    if (batch) {
      wx.showToast({ title: '进栏信息已保存', icon: 'success' })
      this.updateFeedSuggestion()
    }
  },
  toggleExitForm() {
    const exitFormVisible = !this.data.exitFormVisible
    this.setData({ exitFormVisible })
  },
  async ensureExitSaved(status = 'completed') {
    const { exitForm, todayDayKey } = this.data
    const context = this.data.context || storage.getActiveContext()
    const payload = {
      ...exitForm,
      exitDayKey: exitForm.exitDayKey || exitForm.exitTime || todayDayKey,
      exitTime: exitForm.exitTime || exitForm.exitDayKey || todayDayKey
    }
    if (!isExitComplete(payload)) {
      wx.showToast({ title: '请完整填写出栏信息', icon: 'none' })
      return null
    }
    payload.extra = cloneExtras(this.data.exitExtras)
    const activeBatch = storage.getActiveBatch(context)
    const batchSource = activeBatch || (payload.batchId ? storage.getBatchById(payload.batchId) : null) || this.data.activeBatch
    payload.batchId = batchSource ? batchSource.id : (payload.batchId || this.data.todayForm.batchId || '')
    if (batchSource && batchSource.status === 'active') {
      storage.setActiveBatchExit(payload, context)
    } else if (batchSource) {
      storage.completeBatch(batchSource.id, payload)
    }
    const uploadedExitCert = await this.uploadCertificateIfNeeded('exit', payload.batchId, { dayKey: todayDayKey }) || this.getCertificateFromState('exit')
    payload.inspectionCert = uploadedExitCert
    const entryInfoForStorage = normalizeEntryInfoForStorage(this.data.entryForm)
    const exitInfoForStorage = normalizeExitInfoForStorage(payload)
    if (payload.batchId) {
      storage.updateBatch(payload.batchId, { exitInfo: exitInfoForStorage })
    }
    storage.setDailyInfo(todayDayKey, {
      exitInfo: exitInfoForStorage,
      entryInfo: entryInfoForStorage,
      status,
      batchId: payload.batchId,
      feedSuggestion: this.data.todayForm.feedSuggestion,
      feedSupplementWeight: this.data.todayForm.feedSupplementWeight || 0,
      feedSupplementVendor: this.data.todayForm.feedSupplementVendor || '',
      deaths: Number(this.data.todayForm.deaths) || 0,
      totalFeed: Number(this.data.todayForm.totalFeed) || 0,
      deathsConfirmed: this.data.deathsConfirmed,
      extras: cloneExtras(this.data.dailyExtras),
      tenantId: context ? (context.tenantId || '') : '',
      tenantName: context ? (context.tenantName || '') : '',
      speciesId: context ? (context.speciesId || '') : '',
      groupId: context ? (context.groupId || '') : '',
      unitId: context ? (context.unitId || '') : '',
      context
    })
    try {
      await cloudSvc.upsertDailyInfo(todayDayKey, {
        temperature: this.data.todayForm.temperature || '',
        humidity: this.data.todayForm.humidity || '',
        feedGrams: this.data.todayForm.feedGrams || '',
        remark: this.data.todayForm.remark || '',
        status,
        batchId: payload.batchId,
        entryInfo: entryInfoForStorage,
        exitInfo: exitInfoForStorage,
        feedSuggestion: this.data.todayForm.feedSuggestion || '',
        feedSupplementWeight: Number(this.data.todayForm.feedSupplementWeight) || 0,
        feedSupplementVendor: this.data.todayForm.feedSupplementVendor || '',
        deaths: Number(this.data.todayForm.deaths) || 0,
        totalFeed: Number(this.data.todayForm.totalFeed) || 0,
        deathsConfirmed: this.data.deathsConfirmed,
        extras: cloneExtras(this.data.dailyExtras),
        tenantId: context ? (context.tenantId || '') : '',
        tenantName: context ? (context.tenantName || '') : '',
        speciesId: context ? (context.speciesId || '') : '',
        speciesName: context ? (context.speciesName || '') : '',
        groupId: context ? (context.groupId || '') : '',
        unitId: context ? (context.unitId || '') : '',
        ...this.buildDailyMetaPayload()
      })
      if (payload.batchId) {
        const metrics = storage.computeBatchMetrics(payload.batchId)
        storage.updateBatch(payload.batchId, {
          feedStats: {
            totalIn: metrics.totalFeedIn,
            totalOut: metrics.totalFeedOut,
            remaining: metrics.remainingFeed
          },
          totals: {
            entryQuantity: metrics.entryQuantity,
            currentQuantity: metrics.currentQuantity,
            totalDeaths: metrics.totalDeaths
          }
        })
        await cloudSvc.completeBatchRecord(payload.batchId, {
          exitInfo: exitInfoForStorage,
          exitDayKey: payload.exitDayKey,
          exitCompletedAt: Date.now(),
          entryInfo: entryInfoForStorage,
          feedStats: {
            totalIn: metrics.totalFeedIn,
            totalOut: metrics.totalFeedOut,
            remaining: metrics.remainingFeed
          },
          totals: {
            entryQuantity: metrics.entryQuantity,
            currentQuantity: metrics.currentQuantity,
            totalDeaths: metrics.totalDeaths
          }
        })
        const remainingBefore = resolveRemainingBefore(metrics, todayDayKey)
        const remainingFeedText = `${Math.max(0, Math.round((remainingBefore || 0) * 100) / 100)}`
        this.setData({
          batchStats: metrics,
          remainingFeedText,
          currentQuantityDisplay: `${metrics.currentQuantity}`
        })
      }
    } catch (err) {
      console.warn('complete batch cloud sync failed', err)
    }
    const nextActive = storage.getActiveBatch(context)
    this.setData({
      exitForm: payload,
      exitFormDirty: false,
      exitFormVisible: false,
      exitFormFilled: true,
      entryForm: { ...DEFAULT_ENTRY_FORM, entryDayKey: todayDayKey, entryTime: todayDayKey },
      todayForm: { ...DEFAULT_BASE_FORM, dayKey: todayDayKey },
      stage: nextActive ? STAGES.daily.value : STAGES.inactive.value,
      stageLabel: nextActive ? STAGES.daily.label : STAGES.inactive.label,
      exitCertPreview: resolveCertificatePreview(payload.inspectionCert),
      entryCertPreview: '',
      entryCertLoading: false,
      entryExtras: {},
      exitExtras: {},
      dailyExtras: {}
    })
    this.updateUnitStatus('inactive')
    this.loadBatchSummaries(nextActive)
    this.refreshHistory()
    return payload
  },
  async saveExitInfo() {
    const saved = await this.ensureExitSaved('completed')
    if (saved) {
      wx.showToast({ title: '出栏信息已保存', icon: 'success' })
      this.updateFeedSuggestion()
      this.initToday()
    }
  },
  async persistDaily(status) {
    const context = this.data.context || storage.getActiveContext()
    let activeBatch = this.data.activeBatch
    if (!activeBatch && status !== 'draft' && !isEntryComplete(this.data.entryForm)) {
      const ensured = await this.ensureEntrySaved()
      if (!ensured) return
      activeBatch = ensured
    }
    const batchId = activeBatch ? activeBatch.id : this.data.todayForm.batchId
    if (batchId) {
      await this.uploadCertificateIfNeeded('entry', batchId, { dayKey: this.data.todayDayKey })
      await this.uploadCertificateIfNeeded('exit', batchId, { dayKey: this.data.todayDayKey })
    }
    const entryInfoForStorage = normalizeEntryInfoForStorage({
      ...this.data.entryForm,
      extra: cloneExtras(this.data.entryExtras)
    })
    const rawExitInfo = hasExitContent(this.data.exitForm)
      ? { ...this.data.exitForm, extra: cloneExtras(this.data.exitExtras) }
      : null
    const exitInfoForStorage = rawExitInfo ? normalizeExitInfoForStorage({ ...rawExitInfo, inspectionCert: this.getCertificateFromState('exit') }) : null
    const payload = {
      ...this.data.todayForm,
      status,
      batchId,
      entryInfo: entryInfoForStorage,
      exitInfo: exitInfoForStorage
    }
    payload.extras = cloneExtras(this.data.dailyExtras)
    if ((!payload.feedGrams || `${payload.feedGrams}`.trim() === '') && payload.feedSuggestion) {
      payload.feedGrams = payload.feedSuggestion
    }
    const supplementWeight = Number(payload.feedSupplementWeight) || 0
    const deaths = Number(payload.deaths) || 0
    const totalFeed = Number(this.data.todayFeedTotal) || Number(payload.totalFeed) || 0
    payload.totalFeed = totalFeed
    payload.deathsConfirmed = this.data.deathsConfirmed
    storage.setDailyInfo(this.data.todayDayKey, {
      ...payload,
      tenantId: context ? (context.tenantId || '') : '',
      tenantName: context ? (context.tenantName || '') : '',
      speciesId: context ? (context.speciesId || '') : '',
      groupId: context ? (context.groupId || '') : '',
      unitId: context ? (context.unitId || '') : '',
      context
    })
    let metrics = null
    if (batchId) {
      metrics = storage.computeBatchMetrics(batchId)
      storage.updateBatch(batchId, {
        lastRecordDayKey: this.data.todayDayKey,
        entryInfo: entryInfoForStorage,
        feedStats: {
          totalIn: metrics.totalFeedIn,
          totalOut: metrics.totalFeedOut,
          remaining: metrics.remainingFeed
        },
        totals: {
          entryQuantity: metrics.entryQuantity,
          currentQuantity: metrics.currentQuantity,
          totalDeaths: metrics.totalDeaths
        },
        ...(exitInfoForStorage ? { exitInfo: exitInfoForStorage } : {})
      })
    }
    try {
      await cloudSvc.upsertDailyInfo(this.data.todayDayKey, {
        temperature: payload.temperature || '',
        humidity: payload.humidity || '',
        feedGrams: payload.feedGrams || '',
        remark: payload.remark || '',
        status,
        batchId: payload.batchId || '',
        entryInfo: payload.entryInfo,
        exitInfo: payload.exitInfo,
        feedSuggestion: payload.feedSuggestion || '',
        feedSupplementWeight: supplementWeight,
        feedSupplementVendor: payload.feedSupplementVendor || '',
        deaths,
        totalFeed,
        deathsConfirmed: this.data.deathsConfirmed,
        extras: cloneExtras(this.data.dailyExtras),
        tenantId: context ? (context.tenantId || '') : '',
        tenantName: context ? (context.tenantName || '') : '',
        speciesId: context ? (context.speciesId || '') : '',
        speciesName: context ? (context.speciesName || '') : '',
        groupId: context ? (context.groupId || '') : '',
        unitId: context ? (context.unitId || '') : '',
        ...this.buildDailyMetaPayload()
      })
      if (batchId && metrics) {
        await cloudSvc.upsertBatchRecord({
          id: batchId,
          tenantId: context ? (context.tenantId || '') : '',
          tenantName: context ? (context.tenantName || '') : '',
          speciesId: context ? (context.speciesId || '') : '',
          speciesName: context ? (context.speciesName || '') : '',
          groupId: context ? (context.groupId || '') : '',
          unitId: context ? (context.unitId || '') : '',
          status: 'active',
          entryInfo: entryInfoForStorage,
          feedStats: {
            totalIn: metrics.totalFeedIn,
            totalOut: metrics.totalFeedOut,
            remaining: metrics.remainingFeed
          },
          totals: {
            entryQuantity: metrics.entryQuantity,
            currentQuantity: metrics.currentQuantity,
            totalDeaths: metrics.totalDeaths
          },
          ...(exitInfoForStorage ? { exitInfo: exitInfoForStorage } : {})
        })
      }
    } catch (err) {
      console.warn('daily info cloud sync failed', err)
    }
    if (metrics) {
      const context = getDayContext(metrics, this.data.todayDayKey)
      const remainingBefore = context.dayStat && context.dayStat.remainingBefore !== undefined
        ? context.dayStat.remainingBefore
        : (context.remainingBefore !== undefined ? context.remainingBefore : (metrics.initialRemaining || 0))
      const formatted = Math.max(0, Math.round((remainingBefore || 0) * 100) / 100)
      const currentQty = metrics.currentQuantity
      this.setData({
        batchStats: metrics,
        remainingFeedText: `${formatted}`,
        currentQuantityDisplay: `${currentQty}`
      })
    }
    this.updateFeedSuggestion({ preserveExistingTotal: true })
    this.refreshHistory()
    this.loadBatchSummaries(activeBatch)
  },
  submitToday: async function () {
    if (this.data.stage === STAGES.entry.value) {
      const batch = await this.ensureEntrySaved()
      if (!batch) return
    }
    if (this.data.exitFormVisible && hasExitContent(this.data.exitForm) && !isExitComplete(this.data.exitForm)) {
      wx.showToast({ title: '请补充完整出栏信息', icon: 'none' })
      return
    }
    await this.persistDaily('已提交')
    wx.showToast({ title: '已提交/更新', icon: 'success' })
  },
  openExitForm() {
    this.setData({ exitFormVisible: true })
  },
  closeExitForm() {
    this.setData({ exitFormVisible: false })
  },
  goHistory() {
    wx.navigateTo({ url: '/pages/history/index' })
  },
  goEdit(e) {
    const day = e.currentTarget.dataset.day
    const batchId = e.currentTarget.dataset.batch || ''
    const query = batchId ? `day=${day}&batchId=${encodeURIComponent(batchId)}` : `day=${day}`
    wx.navigateTo({ url: `/pages/edit/index?${query}` })
  },
  onToggleExtraSection(e) {
    const { type, id } = e.currentTarget.dataset || {}
    if (!type || !id) return
    const current = this.data.extraSectionCollapse[type] || {}
    const path = `extraSectionCollapse.${type}.${id}`
    this.setData({
      [path]: !current[id]
    })
  }
})
