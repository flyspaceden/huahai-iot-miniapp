const config = require('../config')
const storage = require('./storage')
const cloud = require('./cloud')

const MAX_CONCURRENT_UPLOADS = 4
const TARGET_FILE_SIZE = 1 * 1024 * 1024 // 1MB 目标大小
const COMPRESSION_PRESETS = [70, 55, 45, 35]

const fs = (typeof wx !== 'undefined' && typeof wx.getFileSystemManager === 'function')
  ? wx.getFileSystemManager()
  : null

function statFileSize(path) {
  if (!fs || !path) return Promise.resolve(0)
  return new Promise(resolve => {
    fs.stat({
      path,
      success: res => resolve(res.size || 0),
      fail: () => resolve(0)
    })
  })
}

function compressImage(path, quality) {
  if (!path || typeof wx === 'undefined' || typeof wx.compressImage !== 'function') {
    return Promise.resolve(null)
  }
  const realQuality = typeof quality === 'number' ? Math.min(Math.max(quality, 10), 100) : 70
  return new Promise((resolve, reject) => {
    wx.compressImage({
      src: path,
      quality: realQuality,
      success: res => {
        if (res.tempFilePath) {
          resolve(res.tempFilePath)
        } else if (Array.isArray(res.tempFiles) && res.tempFiles.length) {
          resolve(res.tempFiles[0].tempFilePath)
        } else {
          resolve(null)
        }
      },
      fail: err => reject(err)
    })
  })
}

async function prepareUploadFile(photo) {
  const originalPath = photo && photo.tempFilePath
  if (!originalPath) return ''

  let cachedPath = photo.uploadTempFilePath || ''
  let pathToUse = cachedPath || originalPath
  let size = await statFileSize(pathToUse)

  if (!size && cachedPath) {
    // 缓存文件丢失时回退到原图
    cachedPath = ''
    pathToUse = originalPath
    size = await statFileSize(pathToUse)
  }

  let bestPath = pathToUse
  let bestSize = size

  if (size && size <= TARGET_FILE_SIZE) {
    if (!cachedPath && size !== photo.uploadFileSize) {
      storage.updatePhoto(photo.id, { uploadFileSize: size })
    }
    return bestPath
  }

  if (!size) {
    // 无法获取文件大小，直接使用当前路径
    return bestPath
  }

  for (const quality of COMPRESSION_PRESETS) {
    try {
      const compressedPath = await compressImage(originalPath, quality)
      if (!compressedPath) continue
      const compressedSize = await statFileSize(compressedPath)
      if (!compressedSize) continue
      if (!bestSize || compressedSize < bestSize) {
        bestSize = compressedSize
        bestPath = compressedPath
      }
      if (compressedSize <= TARGET_FILE_SIZE) {
        break
      }
    } catch (err) {
      console.warn('压缩图片失败', err)
    }
  }

  const payload = {
    uploadTempFilePath: bestPath === originalPath ? '' : bestPath,
    uploadFileSize: bestSize || 0
  }
  storage.updatePhoto(photo.id, payload)
  return bestPath
}

function buildCloudPath(openid, photo) {
  const unique = `${photo.createdAt || Date.now()}_${photo.id}`
  return `photos/${openid}/${photo.dayKey}/${unique}.jpg`
}

async function uploadUnsynced({ dayKey = null, unitId = '', onProgress = null } = {}) {
  const user = storage.getLocalUser() || {}
  let openid = user.openid
  if (!openid) {
    openid = await cloud.loginAndEnsureUser(user.profile || null)
    storage.setLocalUser({ ...user, openid })
  }

  const photos = storage
    .getUnsyncedPhotos(dayKey)
    .filter(p => !unitId || p.unitId === unitId)
  const total = photos.length
  let success = 0
  let fail = 0
  const uploadedFileIds = []

  onProgress && onProgress({ total, success, fail, current: 0 })

  // 将涉及到的 dayKey 先 upsert 当日信息（若本地存在）
  const groupMap = new Map()
  photos.forEach((photo) => {
    const groupKey = `${photo.batchId || ''}__${photo.dayKey}`
    if (!groupMap.has(groupKey)) {
      groupMap.set(groupKey, { dayKey: photo.dayKey, batchId: photo.batchId || '' })
    }
  })
  const groups = dayKey
    ? Array.from(groupMap.values()).filter(item => item.dayKey === dayKey)
    : Array.from(groupMap.values())

  for (const { dayKey: dk, batchId: bk } of groups) {
    const info = storage.getDailyInfo(dk, bk)
    if (info && !info.synced) {
      try {
        const docId = await cloud.upsertDailyInfo(dk, {
          temperature: info.temperature || '',
          humidity: info.humidity || '',
          chickenAge: info.chickenAge || '',
          feedGrams: info.feedGrams || '',
          remark: info.remark || '',
          batchId: info.batchId || bk || '',
          entryInfo: info.entryInfo || null,
          exitInfo: info.exitInfo || null,
          feedSuggestion: info.feedSuggestion || '',
          status: info.status || '',
          feedSupplementWeight: Number(info.feedSupplementWeight) || 0,
          feedSupplementVendor: info.feedSupplementVendor || '',
          deaths: Number(info.deaths) || 0,
          totalFeed: Number(info.totalFeed) || 0,
          deathsConfirmed: !!info.deathsConfirmed,
          ownerId: info.ownerId || (storage.getLocalUser() && storage.getLocalUser().openid) || '',
          tenantId: info.tenantId || (storage.getActiveContext() && storage.getActiveContext().tenantId) || '',
          tenantName: info.tenantName || (storage.getActiveContext() && storage.getActiveContext().tenantName) || '',
          speciesId: info.speciesId || '',
          groupId: info.groupId || '',
          unitId: info.unitId || '',
          extras: info.extras || {},
          contextKey: info.contextKey || ''
        })
        storage.markDailyInfoSynced(dk, info.batchId || bk || '', docId)
      } catch (e) { /* 忽略单日失败，继续上传图片 */ }
    }
  }

  if (!total) {
    return { total, success, fail }
  }

  let processed = 0
  let index = 0

  async function worker() {
    while (index < photos.length) {
      const currentIndex = index++
      const p = photos[currentIndex]
      try {
        const uploadPath = await prepareUploadFile(p)
        const cloudPath = buildCloudPath(openid, p)
        const fileId = await cloud.uploadToCloud(uploadPath || p.tempFilePath, cloudPath)
        await cloud.createPhotoRecord({
          openid,
          fileId,
          filePath: cloudPath,
          dayKey: p.dayKey,
          createdAt: p.createdAt,
          location: p.location || null,
          remark: p.remark || '',
          weather: p.weather || null,
          batchId: p.batchId || '',
          dailyId: p.dailyId || (p.batchId ? `${p.batchId}__${p.dayKey}` : ''),
          type: p.type || 'general',
          speciesId: p.speciesId || '',
          groupId: p.groupId || '',
          unitId: p.unitId || '',
          contextKey: p.contextKey || '',
          tenantId: p.tenantId || (storage.getActiveContext() && storage.getActiveContext().tenantId) || '',
          tenantName: p.tenantName || (storage.getActiveContext() && storage.getActiveContext().tenantName) || '',
          speciesName: p.speciesName || (storage.getActiveContext() && storage.getActiveContext().speciesName) || '',
          groupName: p.groupName || (storage.getActiveContext() && storage.getActiveContext().groupName) || '',
          unitName: p.unitName || (storage.getActiveContext() && storage.getActiveContext().unitName) || ''
        })
        storage.markPhotoUploaded(p.id, fileId, cloudPath)
        uploadedFileIds.push(fileId)
        success++
      } catch (e) {
        console.warn('上传失败', e)
        fail++
      }
      processed++
      onProgress && onProgress({ total, success, fail, current: processed })
    }
  }

  const workerCount = Math.min(MAX_CONCURRENT_UPLOADS, photos.length || 0) || 1
  const workers = []
  for (let i = 0; i < workerCount; i++) {
    workers.push(worker())
  }
  await Promise.all(workers)

  // 尝试调用占位 CVAT 推送
  if (uploadedFileIds.length) {
    cloud.pushToCVAT(uploadedFileIds).catch(() => {})
  }

  return { total, success, fail }
}

module.exports = {
  uploadUnsynced
}
