const config = require('../config')

function db() { return wx.cloud.database({ env: config.envId }) }

function sanitizeId(value) {
  if (value === undefined || value === null) return ''
  return `${value}`.trim()
}

async function loginAndEnsureUser(profile = null) {
  const { result } = await wx.cloud.callFunction({ name: 'login' })
  const openid = result && result.openid
  if (!openid) throw new Error('获取 openid 失败')
  const users = db().collection('users')
  const docId = openid // 使用 openid 作为 _id，便于查找
  const now = Date.now()
  const dataToUpdate = { updatedAt: now }
  if (profile && Object.prototype.hasOwnProperty.call(profile, 'nickName')) {
    dataToUpdate.nickname = profile.nickName || ''
  }
  if (profile && Object.prototype.hasOwnProperty.call(profile, 'avatarUrl')) {
    dataToUpdate.avatar = profile.avatarUrl || ''
  }
  let existing = null
  try {
    const { data } = await users.doc(docId).get()
    existing = data || null
  } catch (e) {
    existing = null
  }
  if (existing) {
    await users.doc(docId).update({ data: dataToUpdate })
  } else {
    await users.doc(docId).set({
      data: {
        nickname: dataToUpdate.nickname || '',
        avatar: dataToUpdate.avatar || '',
        phone: '',
        address: '',
        tenantId: '',
        updatedAt: now
      }
    })
  }
  const nicknameSnapshot = dataToUpdate.nickname || (existing && existing.nickname) || ''
  if (nicknameSnapshot) {
    try {
      await db().collection('user_roles').doc(docId).update({
        data: { nicknameSnapshot, updatedAt: now }
      })
    } catch (err) {
      // ignore if role doc不存在
    }
  }
  return openid
}

async function getUser(openid) {
  const users = db().collection('users')
  try {
    const { data } = await users.doc(openid).get()
    return data
  } catch (e) { return null }
}

async function updateUser(openid, payload) {
  const users = db().collection('users')
  const now = Date.now()
  const data = {
    nickname: payload.nickname || '',
    avatar: payload.avatar || '',
    phone: payload.phone || '',
    address: payload.address || '',
    updatedAt: now
  }
  let exists = false
  try {
    await users.doc(openid).update({ data })
    exists = true
  } catch (err) {
    if (err && err.errMsg && err.errMsg.includes('not exist')) {
      exists = false
    } else {
      throw err
    }
  }
  if (!exists) {
    await users.doc(openid).set({
      data: {
        ...data,
        tenantId: ''
      }
    })
  }
  if (data.nickname) {
    try {
      await db().collection('user_roles').doc(openid).update({
        data: { nicknameSnapshot: data.nickname, updatedAt: now }
      })
    } catch (err) {
      // ignore when角色不存在
    }
  }
}

function isPermissionDenied(err) {
  if (!err) return false
  if (typeof err === 'number') return err === -502003
  const code = typeof err.errCode === 'number' ? err.errCode : (typeof err.code === 'number' ? err.code : null)
  if (code === -502003) return true
  const msg = err.errMsg || err.message || ''
  return msg.includes('permission denied') || msg.includes('Permission denied')
}

async function callDataProxy(action, payload) {
  const { result } = await wx.cloud.callFunction({
    name: 'dataProxy',
    data: { action, payload },
    config: { timeout: 60000 }
  })
  if (result && result.error) {
    const err = new Error(result.message || 'dataProxy error')
    err.code = result.code || ''
    throw err
  }
  return result
}

async function upsertDailyInfo(dayKey, payload) {
  const col = db().collection('daily_info')
  const batchId = payload && payload.batchId ? payload.batchId : ''
  const ownerId = payload && payload.ownerId ? payload.ownerId : ''
  const docId = `${batchId || 'unassigned'}_${dayKey}`
  const extras = payload && typeof payload.extras === 'object' ? payload.extras : null
  const { chickenAge, ...restPayload } = payload || {}
  const data = {
    ...restPayload,
    dayKey,
    batchId,
    ownerId,
    tenantId: sanitizeId(payload && payload.tenantId ? payload.tenantId : ''),
    speciesId: payload && payload.speciesId ? payload.speciesId : (extras && extras.speciesId) || '',
    groupId: payload && payload.groupId ? payload.groupId : '',
    unitId: payload && payload.unitId ? payload.unitId : '',
    contextKey: payload && payload.contextKey ? payload.contextKey : '',
    updatedAt: Date.now()
  }
  if (extras) {
    data.extras = extras
  }
  try {
    await col.doc(docId).set({
      data: {
        ...data,
        createdAt: payload.createdAt || Date.now()
      }
    })
    return docId
  } catch (err) {
    if (!isPermissionDenied(err)) {
      try {
        await col.doc(docId).update({ data })
        return docId
      } catch (updateErr) {
        if (!isPermissionDenied(updateErr)) throw updateErr
      }
    }
    const result = await callDataProxy('upsertDailyInfo', { dayKey, payload: data })
    return result && result._id ? result._id : (result && result.id) || ''
  }
}

async function createPhotoRecord({ openid, fileId, filePath, dayKey, createdAt, location, remark, weather, batchId = '', dailyId = '', type = 'general', speciesId = '', groupId = '', unitId = '', contextKey = '', tenantId = '', tenantName = '', speciesName = '', groupName = '', unitName = '' }) {
  const col = db().collection('photos')
  const data = {
    userId: openid,
    fileId,
    filePath: filePath || '',
    dayKey,
    createdAt,
    remark: remark || '',
    location: location || null,
    weather: weather || null,
    batchId: batchId || '',
    dailyId: dailyId || (batchId ? `${batchId}_${dayKey}` : ''),
    type: type || 'general',
    status: 'uploaded',
    uploadedAt: Date.now(),
    cvat: { status: 'pending', taskId: '' },
    tenantId: sanitizeId(tenantId),
    tenantName: tenantName || '',
    speciesId: speciesId || '',
    groupId: groupId || '',
    unitId: unitId || '',
    contextKey: contextKey || '',
    speciesName: speciesName || '',
    groupName: groupName || '',
    unitName: unitName || ''
  }
  try {
    const res = await col.add({ data })
    return res._id
  } catch (err) {
    if (!isPermissionDenied(err)) throw err
    const result = await callDataProxy('createPhotoRecord', { data })
    return result && result._id ? result._id : (result && result.id) || ''
  }
}

async function listUnitPhotos({ tenantId = '', unitId = '', dayKey = '', type = '', offset = 0, limit = 50 } = {}) {
  const safeTenant = sanitizeId(tenantId)
  const safeUnit = sanitizeId(unitId)
  if (!safeTenant || !safeUnit) {
    return { list: [], total: 0, hasMore: false, nextOffset: 0 }
  }
  const realLimit = Math.min(Math.max(Number(limit) || 20, 1), 100)
  const realOffset = Math.max(Number(offset) || 0, 0)
  let list = []
  let hasMore = false
  let total = null
  let nextOffset = realOffset
  try {
    let query = db()
      .collection('photos')
      .where({
        tenantId: safeTenant,
        unitId: safeUnit,
        ...(dayKey ? { dayKey } : {}),
        ...(type ? { type } : {})
      })
      .orderBy('createdAt', 'desc')
    const { data } = await query.skip(realOffset).limit(realLimit).get()
    list = data || []
    hasMore = !!list.length && list.length === realLimit
    nextOffset = realOffset + (list ? list.length : 0)
    try {
      const { total: counted } = await query.count()
      total = counted
    } catch (countErr) {
      total = null
    }
  } catch (err) {
    try {
      const result = await callDataProxy('listUnitPhotos', {
        tenantId: safeTenant,
        unitId: safeUnit,
        dayKey,
        type,
        offset: realOffset,
        limit: realLimit
      })
      const rawList = (result && (result.list || result.data)) || []
      list = Array.isArray(rawList) ? rawList : []
      total = typeof result.total === 'number' ? result.total : null
      hasMore = !!result.hasMore
      nextOffset =
        typeof result.nextOffset === 'number'
          ? result.nextOffset
          : realOffset + (list ? list.length : 0)
    } catch (fallbackErr) {
      console.warn('listUnitPhotos failed', fallbackErr)
      return { list: [], total: 0, hasMore: false, nextOffset: 0 }
    }
  }
  return { list, total, hasMore, nextOffset }
}

async function uploadToCloud(filePath, cloudPath) {
  const res = await wx.cloud.uploadFile({ filePath, cloudPath, env: config.envId })
  return res.fileID
}

async function getTempUrls(fileIdList) {
  if (!fileIdList || !fileIdList.length) return []
  const { fileList } = await wx.cloud.getTempFileURL({ fileList: fileIdList })
  return fileList
}

async function pushToCVAT(fileIds) {
  try {
    await wx.cloud.callFunction({ name: 'cvatPushTask', data: { fileIds } })
  } catch (e) {
    // 占位失败可忽略
  }
}

async function getWeatherFromProxy({ latitude, longitude, key }) {
  const result = await callDataProxy('getWeather', { latitude, longitude, key })
  return result
}

async function upsertBatchRecord(batch) {
  if (!batch || !batch.id) throw new Error('缺少 batchId')
  const col = db().collection('batches')
  const docId = batch.id
  const data = {
    ...batch,
    updatedAt: Date.now()
  }
  data.tenantId = sanitizeId(batch.tenantId || '')
  data.tenantName = batch.tenantName || ''
  data.speciesId = data.speciesId || ''
  data.speciesName = batch.speciesName || ''
  data.groupId = data.groupId || ''
  data.unitId = data.unitId || ''
  data.contextKey = data.contextKey || [data.speciesId || 'none', data.groupId || 'none', data.unitId || 'none'].join('__')
  if (!Array.isArray(data.managerIds)) data.managerIds = []
  if (!Array.isArray(data.assigneeIds)) data.assigneeIds = []
  try {
    await col.doc(docId).set({ data })
    return docId
  } catch (setErr) {
    try {
      await col.doc(docId).update({ data })
      return docId
    } catch (updateErr) {
      if (!isPermissionDenied(updateErr)) throw updateErr
      const result = await callDataProxy('upsertBatch', { docId, data })
      return result && (result._id || result.id) ? (result._id || result.id) : docId
    }
  }
}

async function completeBatchRecord(batchId, payload = {}) {
  if (!batchId) throw new Error('缺少 batchId')
  const col = db().collection('batches')
  const now = Date.now()
  const data = {
    status: 'inactive',
    updatedAt: now
  }
  if (payload.exitInfo) {
    data.exitInfo = payload.exitInfo
    if (payload.exitInfo.exitDayKey) data.exitDayKey = payload.exitInfo.exitDayKey
  }
  if (payload.exitDayKey) data.exitDayKey = payload.exitDayKey
  if (payload.exitCompletedAt) data.exitCompletedAt = payload.exitCompletedAt
  if (!data.exitCompletedAt) data.exitCompletedAt = now
  if (payload.entryInfo) data.entryInfo = payload.entryInfo
  if (payload.feedStats) data.feedStats = payload.feedStats
  if (payload.totals) data.totals = payload.totals
  try {
    await col.doc(batchId).update({ data })
  } catch (err) {
    if (!isPermissionDenied(err)) throw err
    await callDataProxy('completeBatch', { batchId, data })
  }
}

async function createPdfBatch({ filesCount, remark = '', title = '' }) {
  const payload = { filesCount, remark }
  if (title) payload.title = title
  const result = await callDataProxy('createPdfBatch', payload)
  return result && result.batchId ? result.batchId : ''
}

async function registerPdfFile(batchId, payload) {
  if (!batchId) throw new Error('缺少 batchId')
  await callDataProxy('registerPdfFile', { batchId, ...payload })
}

async function mergePdfBatch(batchId, payload = {}) {
  if (!batchId) throw new Error('缺少 batchId')
  const params = { batchId }
  if (payload && payload.fileName) params.fileName = payload.fileName
  const result = await callDataProxy('mergePdfBatch', params)
  return result
}

async function getPdfBatch(batchId) {
  if (!batchId) throw new Error('缺少 batchId')
  const result = await callDataProxy('getPdfBatch', { batchId })
  return result
}

async function listPdfBatches({ limit = 5, offset = 0, includeTotal = false } = {}) {
  const payload = { limit, offset }
  if (includeTotal) payload.includeTotal = true
  const result = await callDataProxy('listPdfBatches', payload)
  return result
}

async function fetchResourceTree({ tenantId = '', limit } = {}) {
  const payload = {}
  if (tenantId) payload.tenantId = tenantId
  if (Number.isFinite(limit)) payload.limit = Math.floor(limit)
  const result = await callDataProxy('listResources', payload)
  return result
}

async function getUserRole(openid) {
  if (!openid) throw new Error('缺少用户身份')
  const result = await callDataProxy('getUserRole', { openid })
  return result
}

async function saveSpecies(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少物种信息')
  const payload = { data }
  if (data.tenantId) payload.tenantId = data.tenantId
  const result = await callDataProxy('saveSpecies', payload)
  return result
}

async function deleteSpecies({ id, tenantId = '' } = {}) {
  if (!id) throw new Error('缺少物种ID')
  const payload = { id }
  if (tenantId) payload.tenantId = tenantId
  const result = await callDataProxy('deleteSpecies', payload)
  return result
}

async function saveGroup(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少管理组信息')
  const payload = { data }
  if (data.tenantId) payload.tenantId = data.tenantId
  const result = await callDataProxy('saveGroup', payload)
  return result
}

async function saveUnit(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少养殖单元信息')
  const payload = { data }
  if (data.tenantId) payload.tenantId = data.tenantId
  const result = await callDataProxy('saveUnit', payload)
  return result
}

async function saveUserRole(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少权限参数')
  const result = await callDataProxy('saveUserRole', data)
  return result
}

async function listUserRoles(params = {}) {
  const result = await callDataProxy('listUserRoles', params)
  return result
}

async function listAuditLogs(params = {}) {
  const result = await callDataProxy('listAuditLogs', params)
  return result
}

async function removeUserRole(openid, options = {}) {
  if (!openid) throw new Error('缺少员工 openid')
  const payload = { openid, ...options }
  const result = await callDataProxy('removeUserRole', payload)
  return result
}

async function syncGroupUnitStructure(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少同步参数')
  const result = await callDataProxy('syncGroupUnitStructure', data)
  return result
}

async function listTenants(params = {}) {
  const result = await callDataProxy('listTenants', params)
  return result
}

async function saveTenant(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少授权企业信息')
  const result = await callDataProxy('saveTenant', data)
  return result
}

async function searchUsers(params = {}) {
  const result = await callDataProxy('searchUsers', params)
  return result
}

async function listSpecies(params = {}) {
  const result = await callDataProxy('listSpecies', params)
  return result
}

async function getSpeciesMeta(options = {}) {
  const payload = {}
  if (options && options.force) {
    payload.force = true
  }
  const result = await callDataProxy('getSpeciesMeta', payload)
  return result
}

async function listSpeciesTemplates(params = {}) {
  const result = await callDataProxy('listSpeciesTemplates', params)
  return result
}

async function saveSpeciesTemplate(data = {}) {
  if (!data || typeof data !== 'object') throw new Error('缺少模板参数')
  const payload = { data }
  const result = await callDataProxy('saveSpeciesTemplate', payload)
  return result
}

async function deleteSpeciesTemplate(id) {
  if (!id) throw new Error('缺少模板ID')
  const result = await callDataProxy('deleteSpeciesTemplate', { id })
  return result
}

module.exports = {
  loginAndEnsureUser,
  upsertDailyInfo,
  createPhotoRecord,
  listUnitPhotos,
  uploadToCloud,
  getTempUrls,
  pushToCVAT,
  db,
  getUser,
  updateUser,
  getWeatherFromProxy,
  upsertBatchRecord,
  completeBatchRecord,
  createPdfBatch,
  registerPdfFile,
  mergePdfBatch,
  getPdfBatch,
  listPdfBatches,
  fetchResourceTree,
  getUserRole,
  saveSpecies,
  saveGroup,
  saveUnit,
  saveUserRole,
  listUserRoles,
  listAuditLogs,
  removeUserRole,
  syncGroupUnitStructure,
  listTenants,
  saveTenant,
  searchUsers,
  listSpecies,
  getSpeciesMeta,
  listSpeciesTemplates,
  saveSpeciesTemplate,
  deleteSpeciesTemplate,
  deleteSpecies
}
