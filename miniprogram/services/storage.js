const { formatDayKey } = require('../utils/date')

const DAY_MS = 24 * 60 * 60 * 1000
const LEGACY_STATUS_SUBMITTED = 'submitted'

const KEYS = {
  photos: 'photos',
  dailyInfos: 'dailyInfos',
  user: 'user',
  weather: 'weatherCache',
  batches: 'batches',
  feedPlan: 'feedPlan',
  activeContext: 'activeContext',
  resourceTree: 'resourceTree'
}

function normalizeCertificate(cert) {
  if (!cert || typeof cert !== 'object') return null
  const normalized = {
    fileId: typeof cert.fileId === 'string' ? cert.fileId : '',
    cloudPath: typeof cert.cloudPath === 'string' ? cert.cloudPath : '',
    uploadedAt: Number(cert.uploadedAt) || 0,
    localPath: typeof cert.localPath === 'string' ? cert.localPath : '',
    previewUrl: typeof cert.previewUrl === 'string' ? cert.previewUrl : '',
    status: typeof cert.status === 'string' ? cert.status : '',
    error: typeof cert.error === 'string' ? cert.error : ''
  }
  if (!normalized.localPath && typeof cert.tempFilePath === 'string') {
    normalized.localPath = cert.tempFilePath
  }
  if (!normalized.previewUrl && normalized.localPath) {
    normalized.previewUrl = normalized.localPath
  }
  return normalized
}

function cloneExtras(map) {
  if (!map || typeof map !== 'object') return {}
  return Object.keys(map).reduce((acc, key) => {
    acc[key] = map[key]
    return acc
  }, {})
}

function normalizeEntryExitInfo(info) {
  if (!info || typeof info !== 'object') return null
  const normalized = { ...info }
  if (Object.prototype.hasOwnProperty.call(normalized, 'inspectionCert')) {
    normalized.inspectionCert = normalizeCertificate(normalized.inspectionCert)
  }
  if (info.extra && typeof info.extra === 'object') {
    normalized.extra = cloneExtras(info.extra)
  } else if (info.extraFields && typeof info.extraFields === 'object') {
    normalized.extra = cloneExtras(info.extraFields)
  } else if (!normalized.extra) {
    normalized.extra = {}
  }
  return normalized
}

function normalizeDailyInfoPayload(info, overrides = {}) {
  if (!info || typeof info !== 'object') return null
  const normalized = { ...info }
  if (normalized.entryInfo) normalized.entryInfo = normalizeEntryExitInfo(normalized.entryInfo)
  if (normalized.exitInfo) normalized.exitInfo = normalizeEntryExitInfo(normalized.exitInfo)
  normalized.status = normalizeStatus(normalized.status || '')
  normalized.deathsConfirmed = !!normalized.deathsConfirmed
  if (normalized.extras && typeof normalized.extras === 'object') {
    normalized.extras = cloneExtras(normalized.extras)
  } else {
    normalized.extras = {}
  }
  normalized.tenantId = sanitizeId(normalized.tenantId || '')
  normalized.tenantName = normalized.tenantName || ''
  if (overrides.dayKey) normalized.dayKey = overrides.dayKey
  if (overrides.batchId !== undefined) normalized.batchId = overrides.batchId
  if (overrides.tenantId !== undefined) normalized.tenantId = sanitizeId(overrides.tenantId)
  return normalized
}

function sanitizeDailyKeyPart(value) {
  return `${value || ''}`.replace(/[^\w-]/g, '')
}

function buildDailyKey(batchId, dayKey) {
  const safeBatch = sanitizeDailyKeyPart(batchId || 'unassigned')
  const safeDay = sanitizeDailyKeyPart(dayKey || '')
  return `${safeBatch}__${safeDay}`
}

function parseDailyKey(key) {
  if (!key) return { batchId: '', dayKey: '' }
  const parts = key.split('__')
  if (parts.length >= 2) {
    const dayKey = parts.slice(1).join('__')
    return { batchId: parts[0], dayKey }
  }
  return { batchId: '', dayKey: key }
}

function safeGet(key, defVal) {
  try { return wx.getStorageSync(key) || defVal } catch (e) { return defVal }
}

function safeSet(key, val) { try { wx.setStorageSync(key, val) } catch (e) {} }

function genId() { return `${Date.now()}_${Math.floor(Math.random()*10000)}` }

const BATCH_ID_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz'
function genBatchId(date = new Date()) {
  const dayKey = formatDayKey(date).replace(/-/g, '')
  let suffix = ''
  for (let i = 0; i < 4; i++) {
    const idx = Math.floor(Math.random() * BATCH_ID_CHARS.length)
    suffix += BATCH_ID_CHARS[idx]
  }
  return `${dayKey}${suffix}`
}

function parseDayKey(dayKey) {
  if (!dayKey || typeof dayKey !== 'string') return null
  const parts = dayKey.split('-')
  if (parts.length !== 3) return null
  const [y, m, d] = parts.map(n => Number(n))
  if ([y, m, d].some(n => Number.isNaN(n))) return null
  return new Date(y, m - 1, d)
}

function normalizeDayKey(value) {
  if (!value) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number') return formatDayKey(new Date(value))
  if (value instanceof Date) return formatDayKey(value)
  return ''
}

function normalizeStatus(value) {
  if (!value) return value
  if (value === LEGACY_STATUS_SUBMITTED) return '已提交'
  return value
}

function sanitizeId(value) {
  if (value === undefined || value === null) return ''
  const text = `${value}`.trim()
  return text
}

function normalizeContext(ctx = {}) {
  if (!ctx || typeof ctx !== 'object') return null
  const speciesId = sanitizeId(ctx.speciesId || ctx.species)
  const groupId = sanitizeId(ctx.groupId || ctx.group)
  const unitId = sanitizeId(ctx.unitId || ctx.unit)
  const tenantId = sanitizeId(ctx.tenantId || ctx.tenant)
  const snapshot = {
    tenantId,
    tenantName: ctx.tenantName || ctx.tenantLabel || '',
    speciesId,
    speciesName: ctx.speciesName || ctx.speciesLabel || '',
    groupId,
    groupName: ctx.groupName || ctx.groupLabel || '',
    unitId,
    unitName: ctx.unitName || ctx.unitLabel || '',
    role: ctx.role || '',
    assignedIds: Array.isArray(ctx.assignedIds) ? ctx.assignedIds.slice() : undefined
  }
  if (!snapshot.tenantId && !snapshot.speciesId && !snapshot.groupId && !snapshot.unitId) {
    return null
  }
  return snapshot
}

function matchesContext(target, ctx) {
  if (!ctx) return true
  if (!target) return false
  const targetTenant = sanitizeId(target.tenantId || '')
  if (ctx.tenantId && targetTenant && targetTenant !== ctx.tenantId) return false
  if (ctx.unitId && sanitizeId(target.unitId) !== ctx.unitId) return false
  if (ctx.groupId && sanitizeId(target.groupId) !== ctx.groupId) return false
  if (ctx.speciesId && sanitizeId(target.speciesId) !== ctx.speciesId) return false
  return true
}

function getActiveContext() {
  const cached = safeGet(KEYS.activeContext, null)
  if (!cached || typeof cached !== 'object') return null
  return normalizeContext(cached)
}

function setActiveContext(ctx) {
  const normalized = normalizeContext(ctx)
  if (!normalized) {
    try { wx.removeStorageSync(KEYS.activeContext) } catch (e) { safeSet(KEYS.activeContext, null) }
    return
  }
  safeSet(KEYS.activeContext, normalized)
}

function clearActiveContext() {
  try { wx.removeStorageSync(KEYS.activeContext) } catch (e) { safeSet(KEYS.activeContext, null) }
}

function getCachedResourceTree(tenantId) {
  if (!tenantId) return null
  const cached = safeGet(KEYS.resourceTree, {})
  if (!cached || typeof cached !== 'object') return null
  const entry = cached[tenantId]
  if (!entry || typeof entry !== 'object') return null
  return {
    species: Array.isArray(entry.species) ? entry.species.slice() : [],
    groups: Array.isArray(entry.groups) ? entry.groups.slice() : [],
    units: Array.isArray(entry.units) ? entry.units.slice() : [],
    updatedAt: entry.updatedAt || 0,
    resourceVersion: Number.isFinite(entry.resourceVersion) ? entry.resourceVersion : 0,
    fallback: !!entry.fallback
  }
}

function setCachedResourceTree(tenantId, tree) {
  if (!tenantId || !tree || typeof tree !== 'object') return
  const payload = {
    species: Array.isArray(tree.species) ? tree.species.slice() : [],
    groups: Array.isArray(tree.groups) ? tree.groups.slice() : [],
    units: Array.isArray(tree.units) ? tree.units.slice() : [],
    updatedAt: tree.updatedAt || Date.now(),
    resourceVersion: Number.isFinite(tree.resourceVersion) ? tree.resourceVersion : 0,
    fallback: !!tree.fallback
  }
  const cached = safeGet(KEYS.resourceTree, {})
  cached[tenantId] = payload
  safeSet(KEYS.resourceTree, cached)
}

function clearCachedResourceTree(tenantId = '') {
  if (!tenantId) {
    try { wx.removeStorageSync(KEYS.resourceTree) } catch (e) { safeSet(KEYS.resourceTree, {}) }
    return
  }
  const cached = safeGet(KEYS.resourceTree, {})
  if (cached && typeof cached === 'object') {
    if (Object.prototype.hasOwnProperty.call(cached, tenantId)) {
      delete cached[tenantId]
      safeSet(KEYS.resourceTree, cached)
    }
  }
}

// Batches
function getBatches() { return safeGet(KEYS.batches, []) }
function saveBatches(list) { safeSet(KEYS.batches, Array.isArray(list) ? list : []) }

function getBatchById(id) {
  if (!id) return null
  const batches = getBatches()
  return batches.find(item => item && item.id === id) || null
}

function getBatchesByContext(context = null) {
  const batches = getBatches()
  const ctx = context ? normalizeContext(context) : null
  if (!ctx) return batches
  return batches.filter(item => item && matchesContext(item, ctx))
}

function getActiveBatch(context = null) {
  const batches = getBatches()
  const ctx = context ? normalizeContext(context) : getActiveContext()
  if (ctx) {
    return batches.find(item => item && item.status === 'active' && matchesContext(item, ctx)) || null
  }
  return batches.find(item => item && item.status === 'active') || null
}

function getLatestCompletedBatch(context = null) {
  const ctx = context ? normalizeContext(context) : getActiveContext()
  const batches = getBatches()
    .filter(item => {
      if (!item) return false
      const status = item.status || ''
      const isCompleted = status === 'completed' || status === 'inactive'
      if (!isCompleted) return false
      if (!ctx) return true
      return matchesContext(item, ctx)
    })
  if (!batches.length) return null
  return batches
    .slice()
    .sort((a, b) => {
      const at = a.exitCompletedAt || a.updatedAt || 0
      const bt = b.exitCompletedAt || b.updatedAt || 0
      return bt - at
    })[0]
}

function upsertBatch(batch) {
  if (!batch || !batch.id) return null
  const batches = getBatches()
  const index = batches.findIndex(item => item && item.id === batch.id)
  const now = Date.now()
  if (index >= 0) {
    const merged = { ...batches[index], ...batch, updatedAt: now }
    if (batch.entryInfo) {
      const entry = { ...(batches[index].entryInfo || {}), ...batch.entryInfo }
      merged.entryInfo = normalizeEntryExitInfo(entry)
    } else if (merged.entryInfo) {
      merged.entryInfo = normalizeEntryExitInfo(merged.entryInfo)
    }
    if (batch.exitInfo) {
      const exit = { ...(batches[index].exitInfo || {}), ...batch.exitInfo }
      merged.exitInfo = normalizeEntryExitInfo(exit)
    } else if (merged.exitInfo) {
      merged.exitInfo = normalizeEntryExitInfo(merged.exitInfo)
    }
    batches[index] = merged
  } else {
    const created = { ...batch, createdAt: now, updatedAt: now }
    if (created.entryInfo) created.entryInfo = normalizeEntryExitInfo(created.entryInfo)
    if (created.exitInfo) created.exitInfo = normalizeEntryExitInfo(created.exitInfo)
    batches.unshift(created)
  }
  saveBatches(batches)
  return batch
}

function createBatch(entryInfo = {}, extra = {}) {
  const now = Date.now()
  const entryDayKey = normalizeDayKey(entryInfo.entryDayKey) || formatDayKey(new Date())
  const entryQuantity = Number(entryInfo.entryQuantity) || 0
  const entryFeedWeight = Number(entryInfo.entryFeedWeight) || 0
  const entryExtra = (entryInfo && typeof entryInfo.extra === 'object') ? cloneExtras(entryInfo.extra) : {}
  const entryPayload = {
    supplier: entryInfo.supplier || '',
    entryTime: entryInfo.entryTime || '',
    entryQuantity: entryInfo.entryQuantity || '',
    breed: entryInfo.breed || '',
    feedVendor: entryInfo.feedVendor || '',
    initialChickenAge: entryInfo.initialChickenAge || '',
    entryFeedWeight,
    entryDayKey,
    inspectionCert: entryInfo.inspectionCert || null,
    extra: entryExtra
  }
  const {
    tenantId: rawTenantId,
    tenantName = '',
    speciesId: rawSpeciesId,
    speciesName = '',
    groupId: rawGroupId,
    groupName = '',
    unitId: rawUnitId,
    unitName = '',
    ownerId = '',
    managerIds: rawManagerIds,
    assigneeIds: rawAssigneeIds,
    assignedUserIds: rawAssignedUserIds,
    contextKey: rawContextKey,
    ...restExtra
  } = extra || {}
  const speciesId = sanitizeId(rawSpeciesId || entryInfo.speciesId || 'chicken')
  const groupId = sanitizeId(rawGroupId || entryInfo.groupId || '')
  const unitId = sanitizeId(rawUnitId || entryInfo.unitId || '')
  const tenantId = sanitizeId(rawTenantId || entryInfo.tenantId || '')
  const managerIds = Array.isArray(rawManagerIds) ? rawManagerIds.slice() : []
  const assigneeIdsSource = Array.isArray(rawAssigneeIds)
    ? rawAssigneeIds
    : (Array.isArray(rawAssignedUserIds) ? rawAssignedUserIds : [])
  const assigneeIds = assigneeIdsSource.slice()
  const contextKey = rawContextKey || [speciesId || 'none', groupId || 'none', unitId || 'none'].join('__')
  const batch = {
    id: genBatchId(new Date(entryDayKey)),
    status: 'active',
    tenantId,
    tenantName: tenantName || '',
    speciesId,
    speciesName: speciesName || '',
    groupId,
    groupName: groupName || '',
    unitId,
    unitName: unitName || '',
    ownerId: ownerId || '',
    managerIds,
    assigneeIds,
    contextKey,
    entryDayKey,
    entryInfo: normalizeEntryExitInfo(entryPayload),
    exitInfo: null,
    feedStats: {
      totalIn: entryFeedWeight,
      totalOut: 0,
      remaining: entryFeedWeight
    },
    totals: {
      entryQuantity,
      currentQuantity: entryQuantity,
      totalDeaths: 0
    },
    createdAt: now,
    updatedAt: now,
    ...restExtra
  }
  const batches = getBatches()
  batches.unshift(batch)
  saveBatches(batches)
  return batch
}

function updateBatch(id, patch = {}) {
  if (!id) return null
  const batches = getBatches()
  const index = batches.findIndex(item => item && item.id === id)
  if (index < 0) return null
  const current = batches[index]
  const now = Date.now()
  const {
    tenantId: rawTenantId,
    tenantName,
    speciesId: rawSpeciesId,
    speciesName,
    groupId: rawGroupId,
    groupName,
    unitId: rawUnitId,
    unitName,
    contextKey: rawContextKey,
    managerIds: rawManagerIds,
    assigneeIds: rawAssigneeIds,
    assignedUserIds: rawAssignedUserIds,
    ...restPatch
  } = patch || {}
  const entryInfo = patch.entryInfo
    ? normalizeEntryExitInfo({ ...(current.entryInfo || {}), ...patch.entryInfo })
    : (current.entryInfo ? normalizeEntryExitInfo(current.entryInfo) : current.entryInfo)
  const exitInfo = patch.exitInfo
    ? normalizeEntryExitInfo({ ...(current.exitInfo || {}), ...patch.exitInfo })
    : (current.exitInfo ? normalizeEntryExitInfo(current.exitInfo) : current.exitInfo)
  const feedStats = patch.feedStats ? { ...(current.feedStats || {}), ...patch.feedStats } : current.feedStats
  const totals = patch.totals ? { ...(current.totals || {}), ...patch.totals } : current.totals
  const sanitizedPatch = { ...restPatch }
  if (rawTenantId !== undefined) sanitizedPatch.tenantId = sanitizeId(rawTenantId)
  if (tenantName !== undefined) sanitizedPatch.tenantName = tenantName || ''
  if (rawSpeciesId !== undefined) sanitizedPatch.speciesId = sanitizeId(rawSpeciesId)
  if (speciesName !== undefined) sanitizedPatch.speciesName = speciesName || ''
  if (rawGroupId !== undefined) sanitizedPatch.groupId = sanitizeId(rawGroupId)
  if (groupName !== undefined) sanitizedPatch.groupName = groupName || ''
  if (rawUnitId !== undefined) sanitizedPatch.unitId = sanitizeId(rawUnitId)
  if (unitName !== undefined) sanitizedPatch.unitName = unitName || ''
  if (rawManagerIds !== undefined) sanitizedPatch.managerIds = Array.isArray(rawManagerIds) ? rawManagerIds.slice() : []
  if (rawAssigneeIds !== undefined || rawAssignedUserIds !== undefined) {
    const source = rawAssigneeIds !== undefined ? rawAssigneeIds : rawAssignedUserIds
    sanitizedPatch.assigneeIds = Array.isArray(source) ? source.slice() : []
  }
  if (rawContextKey !== undefined) sanitizedPatch.contextKey = rawContextKey || ''
  const updated = { ...current, ...sanitizedPatch, entryInfo, exitInfo, feedStats, totals, updatedAt: now }
  const effectiveTenant = sanitizeId(updated.tenantId)
  const effectiveSpecies = sanitizeId(updated.speciesId)
  const effectiveGroup = sanitizeId(updated.groupId)
  const effectiveUnit = sanitizeId(updated.unitId)
  updated.speciesId = effectiveSpecies
  updated.groupId = effectiveGroup
  updated.unitId = effectiveUnit
  if (!Array.isArray(updated.managerIds)) updated.managerIds = []
  if (!Array.isArray(updated.assigneeIds)) updated.assigneeIds = []
  updated.contextKey = updated.contextKey || [effectiveSpecies || 'none', effectiveGroup || 'none', effectiveUnit || 'none'].join('__')
  batches[index] = updated
  saveBatches(batches)
  return updated
}

function completeBatch(id, exitInfo = {}) {
  if (!id) return null
  const exitDayKey = normalizeDayKey(exitInfo.exitDayKey) ||
    normalizeDayKey(exitInfo.exitTime) ||
    formatDayKey(new Date())
  const metrics = computeBatchMetrics(id)
  const payload = {
    status: 'inactive',
    exitDayKey,
    exitCompletedAt: Date.now(),
    exitInfo: {
      ...(exitInfo || {}),
      exitDayKey
    },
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
  }
  return updateBatch(id, payload)
}

function clearActiveBatch(context = null) {
  const ctx = context ? normalizeContext(context) : getActiveContext()
  const batches = getBatches()
  const retained = batches.filter(item => {
    if (!item) return false
    if (item.status !== 'active') return true
    if (!ctx) return false
    return !matchesContext(item, ctx)
  })
  if (retained.length !== batches.length) saveBatches(retained)
}

function upsertActiveBatchEntry(entryInfo = {}, extra = {}, context = null) {
  const ctx = context ? normalizeContext(context) : getActiveContext()
  const appliedExtra = { ...extra }
  if (ctx) {
    appliedExtra.tenantId = ctx.tenantId || appliedExtra.tenantId
    appliedExtra.tenantName = ctx.tenantName || appliedExtra.tenantName
    appliedExtra.speciesId = ctx.speciesId || appliedExtra.speciesId
    appliedExtra.speciesName = ctx.speciesName || appliedExtra.speciesName
    appliedExtra.groupId = ctx.groupId || appliedExtra.groupId
    appliedExtra.groupName = ctx.groupName || appliedExtra.groupName
    appliedExtra.unitId = ctx.unitId || appliedExtra.unitId
    appliedExtra.unitName = ctx.unitName || appliedExtra.unitName
  }
  const active = getActiveBatch(ctx)
  if (active) {
    return updateBatch(active.id, { entryInfo, ...appliedExtra })
  }
  return createBatch(entryInfo, appliedExtra)
}

function setActiveBatchExit(exitInfo = {}, context = null) {
  const ctx = context ? normalizeContext(context) : getActiveContext()
  const active = getActiveBatch(ctx)
  if (!active) return null
  return completeBatch(active.id, exitInfo)
}

function calculateChickenAge(batch, referenceDayKey = null) {
  if (!batch) return 0
  const entryInfo = batch.entryInfo || {}
  const base = Number(entryInfo.initialChickenAge) || 0
  const entryDay = parseDayKey(batch.entryDayKey || entryInfo.entryDayKey)
  if (!entryDay) return base
  const refDay = referenceDayKey ? parseDayKey(referenceDayKey) : new Date()
  if (!refDay) return base
  const diff = Math.floor((refDay.getTime() - entryDay.getTime()) / DAY_MS)
  return Math.max(0, base + diff)
}

// Photos
function getPhotos() { return safeGet(KEYS.photos, []) }
function savePhotos(photos) { safeSet(KEYS.photos, photos) }

function addPhoto({ tempFilePath, location, remark = '', weather = null, batchId = '', type = 'general', speciesId = '', groupId = '', unitId = '', context = null, speciesName = '', groupName = '', unitName = '', tenantName = '' }) {
  const photos = getPhotos()
  const createdAt = Date.now()
  const dayKey = formatDayKey(new Date(createdAt))
  const ctx = context ? normalizeContext(context) : getActiveContext()
  const tenantId = ctx ? ctx.tenantId || '' : ''
  const tenantNameResolved = tenantName || (ctx ? ctx.tenantName || '' : '')
  const activeBatch = batchId ? getBatchById(batchId) : (ctx ? getActiveBatch(ctx) : getActiveBatch())
  const resolvedBatchId = batchId || (activeBatch ? activeBatch.id : '')
  const resolvedSpecies = sanitizeId(speciesId) || (ctx && ctx.speciesId) || (activeBatch && sanitizeId(activeBatch.speciesId)) || ''
  const resolvedGroup = sanitizeId(groupId) || (ctx && ctx.groupId) || (activeBatch && sanitizeId(activeBatch.groupId)) || ''
  const resolvedUnit = sanitizeId(unitId) || (ctx && ctx.unitId) || (activeBatch && sanitizeId(activeBatch.unitId)) || ''
  const resolvedSpeciesName = speciesName || (ctx && ctx.speciesName) || (activeBatch && activeBatch.speciesName) || ''
  const resolvedGroupName = groupName || (ctx && ctx.groupName) || (activeBatch && activeBatch.groupName) || ''
  const resolvedUnitName = unitName || (ctx && ctx.unitName) || (activeBatch && activeBatch.unitName) || ''
  const dailyId = resolvedBatchId ? buildDailyKey(resolvedBatchId, dayKey) : ''
  const p = {
    id: genId(),
    dayKey,
    tempFilePath,
    uploadTempFilePath: '',
    fileSize: 0,
    uploadFileSize: 0,
    createdAt,
    location: location ? {
      latitude: location.latitude,
      longitude: location.longitude,
      accuracy: location.accuracy
    } : null,
    remark,
    weather: weather ? {
      temperature: weather.temperature || '',
      humidity: weather.humidity || '',
      condition: weather.condition || '',
      detail: weather.detail || '',
      locationName: weather.locationName || '',
      recordedAt: weather.recordedAt || createdAt
    } : null,
    batchId: resolvedBatchId || '',
    dailyId,
    type: type || 'general',
    uploaded: false,
    cloudFileId: '',
    cloudPath: '',
    uploadedAt: 0,
    tenantId,
    tenantName: tenantNameResolved,
    speciesId: resolvedSpecies,
    groupId: resolvedGroup,
    unitId: resolvedUnit,
    speciesName: resolvedSpeciesName,
    groupName: resolvedGroupName,
    unitName: resolvedUnitName,
    contextKey: [resolvedSpecies || 'none', resolvedGroup || 'none', resolvedUnit || 'none'].join('__')
  }
  photos.unshift(p)
  savePhotos(photos)
  return p
}

function updatePhoto(id, patch) {
  const photos = getPhotos()
  const i = photos.findIndex(x => x.id === id)
  if (i >= 0) {
    photos[i] = { ...photos[i], ...patch }
    savePhotos(photos)
    return photos[i]
  }
  return null
}

function deletePhoto(id) {
  const photos = getPhotos().filter(x => x.id !== id)
  savePhotos(photos)
}

function markPhotoUploaded(id, cloudFileId, cloudPath) {
  return updatePhoto(id, {
    uploaded: true,
    cloudFileId,
    cloudPath: cloudPath || '',
    uploadedAt: Date.now(),
    uploadTempFilePath: '',
    uploadFileSize: 0
  })
}

function getPhotosByDay(dayKey) {
  return getPhotos().filter(p => p.dayKey === dayKey)
}

function getUnsyncedPhotos(dayKey = null) {
  return getPhotos().filter(p => !p.uploaded && (!dayKey || p.dayKey === dayKey))
}

function groupPhotosByDay(context = null) {
  const ctx = context ? normalizeContext(context) : null
  const map = {}
  getPhotos().forEach(p => {
    if (ctx && !matchesContext(p, ctx)) return
    if (!map[p.dayKey]) map[p.dayKey] = []
    map[p.dayKey].push(p)
  })
  return map
}

// Daily Info
function getDailyInfos() { return safeGet(KEYS.dailyInfos, {}) }
function saveDailyInfos(obj) { safeSet(KEYS.dailyInfos, obj) }

function getDailyInfo(dayKey, batchId = '') {
  if (!dayKey) return null
  const all = getDailyInfos()
  if (batchId) {
    const key = buildDailyKey(batchId, dayKey)
    if (all[key]) {
      return normalizeDailyInfoPayload(all[key], { dayKey, batchId })
    }
  }
  if (all[dayKey]) {
    const info = all[dayKey]
    const resolvedBatch = info.batchId || ''
    return normalizeDailyInfoPayload(info, { dayKey, batchId: resolvedBatch })
  }
  const fallbackKey = Object.keys(all).find(k => parseDailyKey(k).dayKey === dayKey)
  if (fallbackKey) {
    const parsed = parseDailyKey(fallbackKey)
    const info = all[fallbackKey]
    return normalizeDailyInfoPayload(info, { dayKey, batchId: info.batchId || parsed.batchId })
  }
  return null
}

function setDailyInfo(dayKey, data = {}) {
  const all = getDailyInfos()
  const now = Date.now()
  let batchId = data.batchId || data.batchID || ''
  const existingRaw = all[dayKey]
  const tentativeKey = buildDailyKey(batchId, dayKey)
  const existing = all[tentativeKey] || existingRaw || {}
  if (!batchId) {
    if (existing.batchId) {
      batchId = existing.batchId
    } else if (existingRaw && existingRaw.batchId) {
      batchId = existingRaw.batchId
    } else {
      const fallbackKey = Object.keys(all).find(k => parseDailyKey(k).dayKey === dayKey)
      if (fallbackKey) {
        batchId = parseDailyKey(fallbackKey).batchId || ''
      }
    }
  }
  const key = buildDailyKey(batchId, dayKey)
  const finalExisting = all[key] || existing
  const entryInfo = data.entryInfo
    ? normalizeEntryExitInfo({ ...(finalExisting.entryInfo || {}), ...data.entryInfo })
    : finalExisting.entryInfo ? normalizeEntryExitInfo(finalExisting.entryInfo) : null
  const exitInfo = data.exitInfo
    ? normalizeEntryExitInfo({ ...(finalExisting.exitInfo || {}), ...data.exitInfo })
    : finalExisting.exitInfo ? normalizeEntryExitInfo(finalExisting.exitInfo) : null
  let ownerId = data.ownerId !== undefined ? data.ownerId : (finalExisting.ownerId || '')
  if (!ownerId) {
    const localUser = safeGet(KEYS.user, {})
    ownerId = localUser && localUser.openid ? localUser.openid : ''
  }
  const ctx = data.context ? normalizeContext(data.context) : null
  let tenantId = sanitizeId(data.tenantId || (ctx && ctx.tenantId) || (finalExisting && finalExisting.tenantId) || '')
  let tenantName = data.tenantName || (ctx && ctx.tenantName) || (finalExisting && finalExisting.tenantName) || ''
  let speciesId = sanitizeId(data.speciesId || (ctx && ctx.speciesId) || (finalExisting && finalExisting.speciesId) || '')
  let groupId = sanitizeId(data.groupId || (ctx && ctx.groupId) || (finalExisting && finalExisting.groupId) || '')
  let unitId = sanitizeId(data.unitId || (ctx && ctx.unitId) || (finalExisting && finalExisting.unitId) || '')
  if ((!speciesId || !unitId || !groupId) && batchId) {
    const batch = getBatchById(batchId)
    if (batch) {
      tenantId = tenantId || sanitizeId(batch.tenantId)
      tenantName = tenantName || batch.tenantName || ''
      speciesId = speciesId || sanitizeId(batch.speciesId)
      groupId = groupId || sanitizeId(batch.groupId)
      unitId = unitId || sanitizeId(batch.unitId)
    }
  }
  const extras = (data.extras && typeof data.extras === 'object')
    ? cloneExtras(data.extras)
    : (finalExisting.extras && typeof finalExisting.extras === 'object' ? cloneExtras(finalExisting.extras) : {})
  const contextKey = [speciesId || 'none', groupId || 'none', unitId || 'none'].join('__')
  const photoIds = Array.isArray(data.photoIds)
    ? data.photoIds
    : (finalExisting.photoIds && Array.isArray(finalExisting.photoIds) ? finalExisting.photoIds : [])
  const record = {
    ...finalExisting,
    dayKey,
    batchId,
    ownerId,
    tenantId,
    tenantName,
    temperature: data.temperature !== undefined ? data.temperature : (finalExisting.temperature || ''),
    humidity: data.humidity !== undefined ? data.humidity : (finalExisting.humidity || ''),
    chickenAge: data.chickenAge !== undefined ? data.chickenAge : (finalExisting.chickenAge || ''),
    feedGrams: data.feedGrams !== undefined ? data.feedGrams : (finalExisting.feedGrams || ''),
    remark: data.remark !== undefined ? data.remark : (finalExisting.remark || ''),
    status: normalizeStatus(data.status || finalExisting.status || 'draft'),
    updatedAt: now,
    synced: data.synced !== undefined ? data.synced : (finalExisting.synced || false),
    cloudDocId: data.cloudDocId !== undefined ? data.cloudDocId : (finalExisting.cloudDocId || ''),
    entryInfo,
    exitInfo,
    feedSuggestion: data.feedSuggestion !== undefined ? data.feedSuggestion : (finalExisting.feedSuggestion || ''),
    recordedAt: data.recordedAt !== undefined ? data.recordedAt : (finalExisting.recordedAt || now),
    feedSupplementWeight: data.feedSupplementWeight !== undefined ? (Number(data.feedSupplementWeight) || 0) : (finalExisting.feedSupplementWeight || 0),
    feedSupplementVendor: data.feedSupplementVendor !== undefined ? data.feedSupplementVendor : (finalExisting.feedSupplementVendor || ''),
    deaths: data.deaths !== undefined ? (Number(data.deaths) || 0) : (finalExisting.deaths || 0),
    totalFeed: data.totalFeed !== undefined ? (Number(data.totalFeed) || 0) : (finalExisting.totalFeed || 0),
    deathsConfirmed: data.deathsConfirmed !== undefined ? !!data.deathsConfirmed : !!finalExisting.deathsConfirmed,
    photoIds,
    createdAt: finalExisting.createdAt || now,
    speciesId,
    groupId,
    unitId,
    contextKey,
    extras
  }
  all[key] = record
  if (key !== dayKey && all[dayKey]) {
    delete all[dayKey]
  }
  saveDailyInfos(all)
  return record
}

function markDailyInfoSynced(dayKey, batchId, cloudDocId) {
  const info = getDailyInfo(dayKey, batchId) || { dayKey, batchId }
  return setDailyInfo(dayKey, {
    ...info,
    batchId,
    synced: true,
    cloudDocId,
    entryInfo: info.entryInfo ? normalizeEntryExitInfo(info.entryInfo) : null,
    exitInfo: info.exitInfo ? normalizeEntryExitInfo(info.exitInfo) : null
  })
}

function listDailyInfos() {
  const all = getDailyInfos()
  return Object.keys(all)
    .map((key) => {
      const info = all[key]
      const parsed = parseDailyKey(key)
      const dayKey = info.dayKey || parsed.dayKey
      const batchId = info.batchId || parsed.batchId
      return normalizeDailyInfoPayload(info, { dayKey, batchId })
    })
    .sort((a, b) => (a.dayKey < b.dayKey ? 1 : -1))
}

function getDailyInfosByBatch(batchId) {
  if (!batchId) return []
  return listDailyInfos().filter(item => item && item.batchId === batchId)
}

function compareDayKey(a, b) {
  if (!a && !b) return 0
  if (!a) return -1
  if (!b) return 1
  if (a === b) return 0
  return a < b ? -1 : 1
}

function computeBatchMetrics(batchId) {
  const batch = typeof batchId === 'object' && batchId && batchId.id ? batchId : getBatchById(batchId)
  if (!batch) {
    return {
      entryQuantity: 0,
      currentQuantity: 0,
      totalDeaths: 0,
      totalFeedIn: 0,
      totalFeedOut: 0,
      remainingFeed: 0,
      entryFeedWeight: 0,
      supplements: 0,
      dayStats: {}
    }
  }
  const entryQuantity = Number(batch.entryInfo && batch.entryInfo.entryQuantity) || 0
  const entryFeedWeight = Number(batch.entryInfo && batch.entryInfo.entryFeedWeight) || 0
  const dailyInfos = getDailyInfosByBatch(batch.id).slice().sort((a, b) => compareDayKey(a.dayKey, b.dayKey))
  let totalDeaths = 0
  let totalFeedIn = entryFeedWeight
  let totalFeedOut = 0
  const dayStats = {}
  let lastRemainingAfter = entryFeedWeight
  dailyInfos.forEach(info => {
    const supplementWeight = Number(info.feedSupplementWeight) || 0
    if (supplementWeight > 0) totalFeedIn += supplementWeight
    const quantityBefore = Math.max(0, entryQuantity - totalDeaths)
    const remainingBefore = Math.max(0, totalFeedIn - totalFeedOut)
    let totalFeedToday = 0
    if (info.totalFeed !== undefined && info.totalFeed !== null && info.totalFeed !== '') {
      const val = Number(info.totalFeed)
      totalFeedToday = Number.isNaN(val) ? 0 : val
    } else {
      const perChicken = Number(info.feedGrams || info.feedSuggestion) || 0
      totalFeedToday = perChicken * quantityBefore
    }
    totalFeedOut += totalFeedToday
    const deaths = Number(info.deaths) || 0
    totalDeaths += deaths
    const quantityAfter = Math.max(0, entryQuantity - totalDeaths)
    const remainingAfter = Math.max(0, totalFeedIn - totalFeedOut)
    lastRemainingAfter = remainingAfter
    dayStats[info.dayKey] = {
      supplementWeight,
      supplementVendor: info.feedSupplementVendor || '',
      totalFeed: totalFeedToday,
      deaths,
      quantityBefore,
      quantityAfter,
      remainingBefore,
      remainingAfter
    }
  })
  const remainingFeed = Math.max(0, totalFeedIn - totalFeedOut)
  const currentQuantity = Math.max(0, entryQuantity - totalDeaths)
  return {
    entryQuantity,
    currentQuantity,
    totalDeaths,
    totalFeedIn,
    totalFeedOut,
    remainingFeed,
    entryFeedWeight,
    supplements: totalFeedIn - entryFeedWeight,
    dayStats,
    initialRemaining: entryFeedWeight,
    lastRemainingAfter
  }
}

// User local
function getLocalUser() { return safeGet(KEYS.user, {}) }
function setLocalUser(u) { safeSet(KEYS.user, u) }

function getWeatherCache() { return safeGet(KEYS.weather, {}) }
function setWeatherCache(cache) { safeSet(KEYS.weather, cache || {}) }

function getCachedWeather(openid) {
  if (!openid) return null
  const cache = getWeatherCache()
  return cache[openid] || null
}

function setCachedWeather(openid, payload) {
  if (!openid) return
  const cache = { ...getWeatherCache(), [openid]: payload }
  setWeatherCache(cache)
}

function clearCachedWeather(openid) {
  if (!openid) {
    setWeatherCache({})
    return
  }
  const cache = { ...getWeatherCache() }
  if (cache[openid]) {
    delete cache[openid]
    setWeatherCache(cache)
  }
}

const DEFAULT_FEED_PLAN = (() => {
  const arr = []
  for (let day = 0; day <= 400; day++) {
    let feed = 0
    if (day === 0) {
      feed = 0
    } else {
      feed = day + 4
      if (feed > 110) feed = 110
    }
    arr.push({ day, feed })
  }
  return arr
})()

function getFeedPlan() {
  const plan = safeGet(KEYS.feedPlan, null)
  if (Array.isArray(plan) && plan.every(item => item && typeof item.day === 'number')) return plan
  return DEFAULT_FEED_PLAN
}

function setFeedPlan(plan) {
  if (!Array.isArray(plan)) return
  const normalized = plan
    .map(item => ({
      day: Number(item.day),
      feed: Number(item.feed)
    }))
    .filter(item => Number.isFinite(item.day) && Number.isFinite(item.feed) && item.day >= 0)
    .sort((a, b) => a.day - b.day)
  if (normalized.length) {
    safeSet(KEYS.feedPlan, normalized)
  }
}

function getFeedForAge(age) {
  const num = Number(age)
  if (Number.isNaN(num)) return ''
  const plan = getFeedPlan()
  if (!plan.length) return ''
  const day = Math.max(0, Math.floor(num))
  let match = plan.find(item => item.day === day)
  if (!match) {
    match = plan.find(item => item.day > day)
  }
  if (!match) {
    match = plan[plan.length - 1]
  }
  return match ? match.feed : ''
}

module.exports = {
  KEYS,
  // context & resources
  getActiveContext,
  setActiveContext,
  clearActiveContext,
  getCachedResourceTree,
  setCachedResourceTree,
  clearCachedResourceTree,
  // photos
  getPhotos,
  savePhotos,
  addPhoto,
  updatePhoto,
  deletePhoto,
  getPhotosByDay,
  getUnsyncedPhotos,
  groupPhotosByDay,
  markPhotoUploaded,
  // daily
  getDailyInfo,
  setDailyInfo,
  listDailyInfos,
  getDailyInfosByBatch,
  markDailyInfoSynced,
  computeBatchMetrics,
  // batch
  getBatches,
  saveBatches,
  getBatchById,
  getBatchesByContext,
  getActiveBatch,
  createBatch,
  updateBatch,
  completeBatch,
  clearActiveBatch,
  upsertActiveBatchEntry,
  setActiveBatchExit,
  getLatestCompletedBatch,
  calculateChickenAge,
  getFeedPlan,
  setFeedPlan,
  getFeedForAge,
  // user
  getLocalUser,
  setLocalUser,
  // weather cache
getCachedWeather,
setCachedWeather,
clearCachedWeather
}
