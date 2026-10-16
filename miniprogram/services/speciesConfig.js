const BASE_ENTRY_FIELDS = {
  supplier: { label: '进鸡厂商', placeholder: '请输入', required: true },
  entryTime: { label: '进栏日期', placeholder: '请选择日期', required: true },
  entryQuantity: { label: '数量(羽)', placeholder: '请输入', required: true },
  breed: { label: '品种', placeholder: '如 817肉鸡' },
  feedVendor: { label: '饲料厂', placeholder: '如 XX 饲料' },
  entryFeedWeight: { label: '首次饲料(千克)', placeholder: '如 0.5' },
  initialChickenAge: { label: '初始鸡龄(天)', placeholder: '请输入' }
}

const DEFAULT_ENTRY_BASE_ORDER = Object.keys(BASE_ENTRY_FIELDS)

const BASE_EXIT_FIELDS = {
  exitTime: { label: '出栏日期', placeholder: '请选择', required: true },
  exitQuantity: { label: '出栏数量(羽)', placeholder: '请输入', required: true },
  exitBreed: { label: '出栏品种', placeholder: '请输入' },
  exitWeight: { label: '重量(kg)', placeholder: '请输入' },
  exitQuality: { label: '质量说明', placeholder: '如 合格/均重1.8kg' }
}

const DEFAULT_EXIT_BASE_ORDER = Object.keys(BASE_EXIT_FIELDS)

const BASE_DAILY_FIELDS = {
  feedSupplementWeight: { label: '今日补料(克)', placeholder: '如 1000' },
  feedSupplementVendor: { label: '补料厂商', placeholder: '如 XX 饲料' },
  temperature: { label: '温度(℃)', placeholder: '如 25' },
  humidity: { label: '湿度(%)', placeholder: '如 60' },
  chickenAge: { label: '鸡龄(天)' },
  feedSuggestion: { label: '推荐饲料(克/羽)' },
  totalFeed: { label: '今日喂料总量(克)' },
  currentQuantity: { label: '当前存栏(只)' },
  remainingFeed: { label: '剩余饲料(克)' },
  deaths: { label: '死亡数量' },
  remark: { label: '备注', placeholder: '补充情况' }
}

const DEFAULT_DAILY_BASE_ORDER = Object.keys(BASE_DAILY_FIELDS)

const BUILTIN_SPECIES = {
  chicken: {
    id: 'chicken',
    name: '肉鸡',
    code: 'chicken',
    category: 'poultry',
    entryOverrides: {},
    exitOverrides: {},
    dailyOverrides: {},
    extraEntryFields: [],
    extraExitFields: [],
    extraDailyFields: []
  },
  goose: {
    id: 'goose',
    name: '鹅',
    code: 'goose',
    category: 'poultry',
    entryOverrides: {
      supplier: { label: '苗源/供应商', placeholder: '如 XX 苗场' },
      entryQuantity: { label: '进栏数量(只)' },
      breed: { label: '品种/批次', placeholder: '如 狮头鹅' },
      feedVendor: { label: '饲料/饲草来源' },
      initialChickenAge: { label: '初始鹅龄(天)' }
    },
    exitOverrides: {
      exitQuantity: { label: '出栏数量(只)' },
      exitBreed: { label: '出栏规格', placeholder: '如 4kg/只' },
      exitQuality: { label: '检疫批次号/质量', placeholder: '如 粤检字2024-01' }
    },
    dailyOverrides: {
      feedSupplementWeight: { label: '追加饲料(kg)', placeholder: '如 20' },
      feedSupplementVendor: { label: '饲草/饲料来源' },
      temperature: { label: '舍内温度(℃)' },
      humidity: { label: '舍内湿度(%)' },
      feedSuggestion: { label: '推荐投喂(克/只)' },
      currentQuantity: { label: '当前存栏(只)' },
      remainingFeed: { label: '剩余饲料(克)' },
      remark: { label: '日常情况', placeholder: '如 开窗通风 20分钟' }
    },
    extraEntryFields: [
      { key: 'goslingSource', label: '苗源批次', type: 'text', placeholder: '如 2024-03-A', required: false },
      { key: 'entryWeightKg', label: '进栏重量(kg)', type: 'digit', placeholder: '如 350' },
      { key: 'coopCleanliness', label: '圈舍清洁度', type: 'textarea', placeholder: '如 已消毒', rows: 2 }
    ],
    extraExitFields: [
      { key: 'averageWeightKg', label: '平均体重(kg/只)', type: 'digit', placeholder: '如 4.5' },
      { key: 'quarantineBatchNo', label: '检疫批次号', type: 'text', placeholder: '请输入批次号' }
    ],
    extraDailyFields: [
      { key: 'waterIntakeL', label: '饮水量(L)', type: 'digit', placeholder: '如 25' },
      { key: 'activityNote', label: '活动记录', type: 'textarea', placeholder: '如 稳定，无异常', rows: 2 }
    ]
  },
  aquaculture: {
    id: 'aquaculture',
    name: '水产',
    code: 'aquaculture',
    category: 'aquaculture',
    entryOverrides: {
      supplier: { label: '苗种供应商', placeholder: '如 XX 水产苗场' },
      entryQuantity: { label: '投放数量(尾)' },
      breed: { label: '苗种规格(尾/斤)', placeholder: '如 80 尾/斤' },
      feedVendor: { label: '饲料/饵料类型', placeholder: '如 颗粒饲料' },
      entryFeedWeight: { label: '首次投喂(kg)', placeholder: '如 5' },
      initialChickenAge: { label: '放养日龄(天)', placeholder: '如 20' }
    },
    exitOverrides: {
      exitQuantity: { label: '捕捞数量(尾)' },
      exitBreed: { label: '平均规格', placeholder: '如 1.2斤/尾' },
      exitQuality: { label: '水质终检', placeholder: '如 氨氮达标' }
    },
    dailyOverrides: {
      feedSupplementWeight: { label: '追加投喂(kg)', placeholder: '如 12' },
      feedSupplementVendor: { label: '饲料/饵料', placeholder: '如 鲤鱼配合饲料' },
      temperature: { label: '水温(℃)', placeholder: '如 22' },
      humidity: { label: '溶氧(mg/L)', placeholder: '如 6.5' },
      feedSuggestion: { label: '推荐投喂(克/尾)' },
      currentQuantity: { label: '当前存塘(尾)' },
      remainingFeed: { label: '剩余饵料(克)' },
      remark: { label: '水质备注', placeholder: '如 透明度30cm' }
    },
    extraEntryFields: [
      { key: 'waterVolume', label: '水体体积(m³)', type: 'digit', placeholder: '如 1200' },
      { key: 'aerationEquipment', label: '增氧设备', type: 'text', placeholder: '如 2 台增氧机' }
    ],
    extraExitFields: [
      { key: 'harvestMethod', label: '捕捞方式', type: 'text', placeholder: '如 拖网' }
    ],
    extraDailyFields: [
      { key: 'feedingMorningKg', label: '早投喂(kg)', type: 'digit', placeholder: '如 10' },
      { key: 'feedingEveningKg', label: '晚投喂(kg)', type: 'digit', placeholder: '如 12' },
      { key: 'waterQualityNote', label: '水质备注', type: 'textarea', placeholder: '如 气泡稳定', rows: 2 }
    ]
  }
}

const remoteSpeciesMap = {}
let remoteOrder = []
let defaultSpeciesId = 'chicken'

function mergeFieldMeta(baseMeta, overrides = {}) {
  const merged = {}
  Object.keys(baseMeta).forEach(key => {
    merged[key] = { ...baseMeta[key], ...(overrides[key] || {}) }
  })
  Object.keys(overrides).forEach(key => {
    if (!merged[key]) merged[key] = { ...(overrides[key] || {}) }
  })
  return merged
}

function getBaseMap(type) {
  if (type === 'entry') return BASE_ENTRY_FIELDS
  if (type === 'exit') return BASE_EXIT_FIELDS
  if (type === 'daily') return BASE_DAILY_FIELDS
  return {}
}

function mapFieldType(type) {
  const t = (type || '').toLowerCase()
  if (t === 'number' || t === 'digit' || t === 'int' || t === 'float') return 'digit'
  if (t === 'textarea' || t === 'text-area') return 'textarea'
  if (t === 'date' || t === 'datetime' || t === 'time') return 'date'
  if (t === 'select' || t === 'picker') return 'picker'
  if (t === 'toggle' || t === 'switch') return 'switch'
  return 'text'
}

function normalizeExtraField(field) {
  if (!field || typeof field !== 'object') return null
  const key = typeof field.key === 'string' ? field.key.trim() : ''
  if (!key) return null
  const sectionId =
    typeof field.sectionId === 'string'
      ? field.sectionId.trim()
      : (typeof field.groupId === 'string' ? field.groupId.trim() : '')
  return {
    key,
    label: typeof field.label === 'string' ? field.label : key,
    type: mapFieldType(field.type),
    placeholder: typeof field.placeholder === 'string' ? field.placeholder : '',
    required: !!field.required,
    rows: Number.isFinite(field.rows) ? field.rows : undefined,
    unit: typeof field.unit === 'string' ? field.unit : '',
    options: Array.isArray(field.options) ? field.options.slice() : [],
    sectionId
  }
}

function normalizeOverrides(schema, type) {
  const overrides = {}
  const extras = []
  const sections = []
  const sectionMap = {}
  const baseOrder = []
  const seenBaseKeys = new Set()
  const baseMap = getBaseMap(type)
  const hasSchema = Array.isArray(schema) && schema.length > 0
  if (!Array.isArray(schema)) {
    return { overrides, extras, sections, sectionMap, baseOrder, disabledBaseKeys: [], hasSchema }
  }
  let currentSectionId = ''
  schema.forEach(raw => {
    if (!raw || typeof raw !== 'object') return
    const rawNode =
      typeof raw.nodeType === 'string'
        ? raw.nodeType.trim().toLowerCase()
        : typeof raw.type === 'string'
        ? raw.type.trim().toLowerCase()
        : 'field'
    if (rawNode === 'section') {
      const sectionKey = typeof raw.key === 'string' ? raw.key.trim() : ''
      if (!sectionKey) return
      sections.push({
        id: sectionKey,
        label: typeof raw.label === 'string' ? raw.label : sectionKey,
        description:
          typeof raw.description === 'string' ? raw.description : ''
      })
      currentSectionId = sectionKey
      return
    }
    const key = typeof raw.key === 'string' ? raw.key.trim() : ''
    if (!key) return
    const label = typeof raw.label === 'string' ? raw.label : key
    const placeholder =
      typeof raw.placeholder === 'string' ? raw.placeholder : ''
    const required =
      raw.required === undefined ? undefined : !!raw.required
    const hasExplicitSection =
      Object.prototype.hasOwnProperty.call(raw, 'sectionId') ||
      Object.prototype.hasOwnProperty.call(raw, 'groupId')
    const assignedSectionIdRaw =
      typeof raw.sectionId === 'string' && raw.sectionId.trim()
        ? raw.sectionId.trim()
        : ''
    const assignedLegacyGroup =
      typeof raw.groupId === 'string' && raw.groupId.trim()
        ? raw.groupId.trim()
        : ''
    const assignedSectionId = hasExplicitSection
      ? (assignedSectionIdRaw || assignedLegacyGroup || '')
      : (assignedSectionIdRaw || assignedLegacyGroup || currentSectionId)
    if (assignedSectionId) {
      sectionMap[key] = assignedSectionId
    }
    if (baseMap[key]) {
      overrides[key] = {
        label,
        placeholder
      }
      if (required !== undefined) overrides[key].required = required
      if (raw.unit) overrides[key].unit = raw.unit
      if (assignedSectionId) overrides[key].sectionId = assignedSectionId
      if (!seenBaseKeys.has(key)) {
        baseOrder.push(key)
        seenBaseKeys.add(key)
      }
    } else {
      const extra = normalizeExtraField({
        ...raw,
        label,
        placeholder,
        required
      })
      if (extra) {
        extras.push({
          ...extra,
          sectionId: extra.sectionId || assignedSectionId || ''
        })
      }
    }
  })
  const disabledBaseKeys = hasSchema
    ? Object.keys(baseMap).filter(key => !seenBaseKeys.has(key))
    : []
  return { overrides, extras, sections, sectionMap, baseOrder, disabledBaseKeys, hasSchema }
}

function normalizeRemoteSpecies(doc) {
  if (!doc) return null
  const id = doc._id || doc.id || doc.code
  if (!id) return null
  const entry = normalizeOverrides(doc.entrySchema, 'entry')
  const exit = normalizeOverrides(doc.exitSchema, 'exit')
  const daily = normalizeOverrides(doc.dailySchema, 'daily')
  const entryBaseOrder = entry.baseOrder && entry.baseOrder.length
    ? entry.baseOrder
    : (entry.hasSchema ? [] : DEFAULT_ENTRY_BASE_ORDER)
  const exitBaseOrder = exit.baseOrder && exit.baseOrder.length
    ? exit.baseOrder
    : (exit.hasSchema ? [] : DEFAULT_EXIT_BASE_ORDER)
  const dailyBaseOrder = daily.baseOrder && daily.baseOrder.length
    ? daily.baseOrder
    : (daily.hasSchema ? [] : DEFAULT_DAILY_BASE_ORDER)
  return {
    id,
    code: doc.code || id,
    name: doc.name || id,
    category: doc.category || 'poultry',
    entryOverrides: entry.overrides,
    exitOverrides: exit.overrides,
    dailyOverrides: daily.overrides,
    extraEntryFields: entry.extras,
    extraExitFields: exit.extras,
    extraDailyFields: daily.extras,
    entrySections: entry.sections || [],
    exitSections: exit.sections || [],
    dailySections: daily.sections || [],
    entrySectionMap: entry.sectionMap || {},
    exitSectionMap: exit.sectionMap || {},
    dailySectionMap: daily.sectionMap || {},
    entryBaseOrder,
    exitBaseOrder,
    dailyBaseOrder,
    entryDisabledBaseKeys: entry.disabledBaseKeys || [],
    exitDisabledBaseKeys: exit.disabledBaseKeys || [],
    dailyDisabledBaseKeys: daily.disabledBaseKeys || []
  }
}

function getSpeciesMap() {
  if (remoteOrder.length) return remoteSpeciesMap
  return BUILTIN_SPECIES
}

function getSpeciesList() {
  const map = getSpeciesMap()
  return Object.values(map).map(item => ({
    id: item.id,
    code: item.code,
    name: item.name,
    category: item.category || 'poultry'
  }))
}

function getSpeciesById(id) {
  const key = id || defaultSpeciesId
  if (remoteOrder.length && remoteSpeciesMap[key]) {
    return remoteSpeciesMap[key]
  }
  if (BUILTIN_SPECIES[key]) return BUILTIN_SPECIES[key]
  return BUILTIN_SPECIES.chicken
}

function getEntryFieldMeta(speciesId) {
  const config = getSpeciesById(speciesId)
  return mergeFieldMeta(BASE_ENTRY_FIELDS, config.entryOverrides || {})
}

function getExitFieldMeta(speciesId) {
  const config = getSpeciesById(speciesId)
  return mergeFieldMeta(BASE_EXIT_FIELDS, config.exitOverrides || {})
}

function getDailyFieldMeta(speciesId) {
  const config = getSpeciesById(speciesId)
  return mergeFieldMeta(BASE_DAILY_FIELDS, config.dailyOverrides || {})
}

function getExtraFields(speciesId, type) {
  const config = getSpeciesById(speciesId)
  if (type === 'entry') return (config.extraEntryFields || []).slice()
  if (type === 'exit') return (config.extraExitFields || []).slice()
  if (type === 'daily') return (config.extraDailyFields || []).slice()
  return []
}

function getSectionMeta(speciesId, type) {
  const config = getSpeciesById(speciesId)
  if (type === 'entry') {
    return {
      sections: Array.isArray(config.entrySections) ? config.entrySections.slice() : [],
      sectionMap: { ...(config.entrySectionMap || {}) },
      baseOrder: Array.isArray(config.entryBaseOrder) && config.entryBaseOrder.length ? config.entryBaseOrder.slice() : DEFAULT_ENTRY_BASE_ORDER.slice(),
      disabledBaseKeys: Array.isArray(config.entryDisabledBaseKeys) ? config.entryDisabledBaseKeys.slice() : []
    }
  }
  if (type === 'exit') {
    return {
      sections: Array.isArray(config.exitSections) ? config.exitSections.slice() : [],
      sectionMap: { ...(config.exitSectionMap || {}) },
      baseOrder: Array.isArray(config.exitBaseOrder) && config.exitBaseOrder.length ? config.exitBaseOrder.slice() : DEFAULT_EXIT_BASE_ORDER.slice(),
      disabledBaseKeys: Array.isArray(config.exitDisabledBaseKeys) ? config.exitDisabledBaseKeys.slice() : []
    }
  }
  if (type === 'daily') {
    return {
      sections: Array.isArray(config.dailySections) ? config.dailySections.slice() : [],
      sectionMap: { ...(config.dailySectionMap || {}) },
      baseOrder: Array.isArray(config.dailyBaseOrder) && config.dailyBaseOrder.length ? config.dailyBaseOrder.slice() : DEFAULT_DAILY_BASE_ORDER.slice(),
      disabledBaseKeys: Array.isArray(config.dailyDisabledBaseKeys) ? config.dailyDisabledBaseKeys.slice() : []
    }
  }
  return { sections: [], sectionMap: {}, baseOrder: [], disabledBaseKeys: [] }
}

function getDefaultSpeciesId() {
  if (remoteOrder.length && remoteSpeciesMap[defaultSpeciesId]) {
    return defaultSpeciesId
  }
  if (remoteOrder.length) return remoteOrder[0]
  return defaultSpeciesId
}

function getBaseFieldDefinitions(type) {
  if (type === 'entry') return JSON.parse(JSON.stringify(BASE_ENTRY_FIELDS))
  if (type === 'exit') return JSON.parse(JSON.stringify(BASE_EXIT_FIELDS))
  if (type === 'daily') return JSON.parse(JSON.stringify(BASE_DAILY_FIELDS))
  return {}
}

function setRemoteSpecies(speciesList = [], options = {}) {
  Object.keys(remoteSpeciesMap).forEach(key => {
    delete remoteSpeciesMap[key]
  })
  remoteOrder = []
  if (!Array.isArray(speciesList) || !speciesList.length) {
    if (options.defaultId && BUILTIN_SPECIES[options.defaultId]) {
      defaultSpeciesId = options.defaultId
    }
    return
  }
  speciesList.forEach(item => {
    const normalized = normalizeRemoteSpecies(item)
    if (!normalized) return
    remoteSpeciesMap[normalized.id] = normalized
    remoteOrder.push(normalized.id)
  })
  if (options.defaultId && remoteSpeciesMap[options.defaultId]) {
    defaultSpeciesId = options.defaultId
  } else if (remoteOrder.length) {
    defaultSpeciesId = remoteOrder[0]
  }
}

module.exports = {
  getSpeciesList,
  getSpeciesById,
  getEntryFieldMeta,
  getExitFieldMeta,
  getDailyFieldMeta,
  getExtraFields,
  getSectionMeta,
  getDefaultSpeciesId,
  setRemoteSpecies,
  getBaseFieldDefinitions
}
