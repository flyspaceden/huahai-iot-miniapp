const storage = require('../../services/storage')
const cloud = require('../../services/cloud')

function formatSize(size) {
  if (!size || size <= 0) return '0B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = size
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${value.toFixed(unitIndex === 0 ? 0 : 1)}${units[unitIndex]}`
}

function sanitizeFileName(name = '') {
  const base = name.replace(/\s+/g, '_')
  return base.replace(/[^\w.\-]/g, '_')
}

function getFileNameFromPath(path = '', fallback = '') {
  if (!path || typeof path !== 'string') return fallback
  const cleanPath = path.split('?')[0] || path
  const parts = cleanPath.split(/[\\/]/)
  const last = parts[parts.length - 1] || ''
  return last || fallback
}

function guessFileType(name = '') {
  if (!name) return ''
  const match = /\.(\w+)$/.exec(name)
  if (!match || !match[1]) return ''
  return match[1].toLowerCase()
}

const ITEM_HEIGHT_RPX = 180
let ITEM_HEIGHT_PX = 96
try {
  if (typeof wx === 'object' && wx.getSystemInfoSync) {
    const info = wx.getSystemInfoSync()
    if (info && info.windowWidth) {
      ITEM_HEIGHT_PX = Math.max(80, Math.round((ITEM_HEIGHT_RPX / 750) * info.windowWidth))
    }
  }
} catch (err) {
  ITEM_HEIGHT_PX = 96
}

function applyFileLayout(files = [], itemHeight = ITEM_HEIGHT_PX) {
  return files.map((item, index) => ({
    ...item,
    order: index,
    y: index * itemHeight
  }))
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function formatTimestamp(ts) {
  const date = new Date(Number(ts) || Date.now())
  if (Number.isNaN(date.getTime())) return '未知时间'
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  const hour = `${date.getHours()}`.padStart(2, '0')
  const minute = `${date.getMinutes()}`.padStart(2, '0')
  return `${year}-${month}-${day} ${hour}:${minute}`
}

function ensurePdfSuffix(name = '') {
  if (!name) return ''
  return /\.pdf$/i.test(name) ? name : `${name}.pdf`
}

function normalizeHistoryEntry(item) {
  if (!item) return { id: '', fileId: '', mergedAt: 0, displayLabel: '' }
  const mergedAt = item.mergedAt || item.updatedAt || 0
  const rawTitle = typeof item.title === 'string' ? item.title.trim() : ''
  const rawFileName = typeof item.mergedFileName === 'string' ? item.mergedFileName.trim() : ''
  const fallbackLabel = formatTimestamp(mergedAt || Date.now()).replace(/:/g, '-')
  const label = ensurePdfSuffix(rawTitle) || ensurePdfSuffix(rawFileName) || ensurePdfSuffix(fallbackLabel)
  return {
    id: item._id,
    fileId: item.mergedFileId || '',
    mergedAt,
    displayLabel: label
  }
}

const STATUS_TEXT = {
  pending: '待上传',
  uploading: '上传中',
  success: '已上传',
  error: '上传失败'
}

Page({
  data: {
    files: [],
    uploading: false,
    merging: false,
    statusMessage: '',
    mergedFileId: '',
    mergedFileUrl: '',
    batchId: '',
    openid: '',
    mergedFileName: '',
    recentHistory: [],
    historyAvailable: false,
    historyLoading: false,
    draggingId: '',
    itemHeight: ITEM_HEIGHT_PX,
    itemHeightRpx: ITEM_HEIGHT_RPX
  },
  onMergedNameInput(e) {
    const value = e.detail && e.detail.value !== undefined ? e.detail.value : ''
    this.setData({ mergedFileName: value })
  },
  async onShow() {
    await this.ensureOpenid()
    await this.loadRecentHistory()
  },
  async ensureOpenid() {
    if (this.data.openid) return this.data.openid
    const cached = storage.getLocalUser() || {}
    let { openid } = cached
    if (!openid) {
      openid = await cloud.loginAndEnsureUser(cached.profile || null)
      storage.setLocalUser({ ...cached, openid })
    }
    this.setData({ openid })
    return openid
  },
  layoutFiles(files = []) {
    return applyFileLayout(files, this.data.itemHeight)
  },
  ingestFiles(rawFiles = [], options = {}) {
    const { append = false, defaultType = 'pdf', namePrefix = '文件' } = options
    const base = append ? [...this.data.files] : []
    const offset = base.length
    const timestamp = Date.now()
    const normalized = (rawFiles || [])
      .map((file, index) => {
        const rawPath = file.path || file.tempFilePath || file.filePath || ''
        if (!rawPath) return null
        const providedName = file.name || file.fileName || ''
        const fallbackBase = `${namePrefix}${offset + index + 1}`
        let fileType = guessFileType(providedName || rawPath)
        if (!fileType) fileType = defaultType || 'pdf'
        let finalName = providedName || getFileNameFromPath(rawPath, '')
        if (!finalName) {
          finalName = `${fallbackBase}.${fileType}`
        } else if (!/\.[^.]+$/.test(finalName) && fileType) {
          finalName = `${finalName}.${fileType}`
        }
        const size = Number(file.size) || 0
        return {
          id: `${timestamp}_${offset + index}_${Math.floor(Math.random() * 10000)}`,
          name: finalName,
          size,
          sizeText: formatSize(size),
          path: rawPath,
          status: 'pending',
          statusText: STATUS_TEXT.pending,
          fileType
        }
      })
      .filter(Boolean)
    if (!normalized.length && !base.length) return
    const combined = append ? base.concat(normalized) : normalized
    const files = this.layoutFiles(combined)
    this.setData({
      files,
      batchId: '',
      mergedFileId: '',
      mergedFileUrl: '',
      statusMessage: '',
      draggingId: ''
    })
  },
  chooseFiles(options = {}) {
    const { append = false } = options
    wx.chooseMessageFile({
      count: 10,
      type: 'file',
      extension: ['pdf', 'png', 'jpg', 'jpeg'],
      success: (res) => {
        this.ingestFiles(res.tempFiles || [], { append, defaultType: 'pdf', namePrefix: '文件' })
      },
      fail: () => {
        wx.showToast({ title: '未选择文件', icon: 'none' })
      }
    })
  },
  captureImage(options = {}) {
    if (this.data.uploading || this.data.merging) return
    const { append = false, namePrefix = '照片', sourceType = ['album', 'camera'] } = options
    wx.chooseImage({
      count: 1,
      sizeType: ['compressed'],
      sourceType,
      success: (res) => {
        const tempFiles = (res.tempFiles && res.tempFiles.length)
          ? res.tempFiles
          : (res.tempFilePaths || []).map((path) => ({ path, size: 0 }))
        if (!tempFiles.length) return
        this.ingestFiles(tempFiles, { append, defaultType: 'jpg', namePrefix })
      },
      fail: () => {
        wx.showToast({ title: '未拍摄到照片', icon: 'none' })
      }
    })
  },
  onChooseFiles() {
    if (this.data.uploading || this.data.merging) return
    this.chooseFiles({ append: false })
  },
  onAddFiles() {
    if (this.data.uploading || this.data.merging) return
    this.chooseFiles({ append: true })
  },
  onCaptureFromHero() {
    if (this.data.uploading || this.data.merging) return
    const append = this.data.files && this.data.files.length > 0
    this.captureImage({ append, namePrefix: '照片', sourceType: ['album', 'camera'] })
  },
  onAddPhoto() {
    if (this.data.uploading || this.data.merging) return
    this.captureImage({ append: true, namePrefix: '照片', sourceType: ['album', 'camera'] })
  },
  onClearFiles() {
    if (this.data.uploading || this.data.merging) return
    this.setData({
      files: [],
      batchId: '',
      mergedFileId: '',
      mergedFileUrl: '',
      statusMessage: '',
      mergedFileName: '',
      draggingId: ''
    })
  },
  onRemoveFile(e) {
    if (this.data.uploading || this.data.merging) return
    const { id } = e.currentTarget.dataset || {}
    if (!id) return
    const filtered = this.data.files.filter((item) => item.id !== id)
    const files = this.layoutFiles(filtered)
    this.setData({ files, draggingId: '' })
  },
  onFileDragStart(e) {
    if (this.data.uploading || this.data.merging) return
    const { id } = e.currentTarget.dataset || {}
    if (!id) return
    this.setData({ draggingId: id })
  },
  onFileDragEnd() {
    if (!this.data.files || !this.data.files.length) {
      this.setData({ draggingId: '' })
      return
    }
    const files = this.layoutFiles([...this.data.files])
    this.setData({ files, draggingId: '' })
  },
  onFilePositionChange(e) {
    if (!e.detail || e.detail.source !== 'touch') return
    const { id } = e.currentTarget.dataset || {}
    if (!id) return
    const { files, itemHeight } = this.data
    if (!files || !files.length) return
    const currentIndex = files.findIndex((item) => item.id === id)
    if (currentIndex === -1) return
    const targetY = typeof e.detail.y === 'number' ? e.detail.y : files[currentIndex].y
    const targetIndex = clamp(Math.round(targetY / itemHeight), 0, files.length - 1)
    if (targetIndex === currentIndex) return
    const reordered = [...files]
    const [moved] = reordered.splice(currentIndex, 1)
    reordered.splice(targetIndex, 0, moved)
    const laidOut = this.layoutFiles(reordered)
    this.setData({ files: laidOut })
  },
  updateFileStatus(index, status, extra = {}) {
    const files = [...this.data.files]
    if (!files[index]) return
    files[index] = {
      ...files[index],
      status,
      statusText: STATUS_TEXT[status] || STATUS_TEXT.pending,
      ...extra
    }
    this.setData({ files })
  },
  async uploadFileToCloud(file, index, batchId, openid) {
    this.updateFileStatus(index, 'uploading')
    const safeName = sanitizeFileName(file.name || `file_${index}.pdf`)
    const cloudPath = `pdf/${openid}/${batchId}/${Date.now()}_${index}_${safeName}`
    const uploadRes = await wx.cloud.uploadFile({
      cloudPath,
      filePath: file.path
    })
    await cloud.registerPdfFile(batchId, {
      fileId: uploadRes.fileID,
      cloudPath,
      fileName: file.name,
      fileSize: file.size,
      order: file.order || index,
      fileType: file.fileType || guessFileType(file.name)
    })
    this.updateFileStatus(index, 'success', { fileId: uploadRes.fileID, cloudPath })
  },
  async onMerge() {
    if (this.data.uploading || this.data.merging) return
    const { files } = this.data
    if (!files.length) {
      wx.showToast({ title: '请先选择文件', icon: 'none' })
      return
    }
    this.setData({ uploading: true, statusMessage: '正在创建任务...' })
    try {
      const mergedName = (this.data.mergedFileName || '').trim()
      if (mergedName !== this.data.mergedFileName) {
        this.setData({ mergedFileName: mergedName })
      }
      const openid = await this.ensureOpenid()
      const batchId = await cloud.createPdfBatch({ filesCount: files.length, title: mergedName })
      if (!batchId) throw new Error('创建任务失败')
      this.setData({ batchId, statusMessage: '正在上传文件...' })
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i]
        try {
          await this.uploadFileToCloud(file, i, batchId, openid)
        } catch (err) {
          console.error('上传文件失败', err)
          this.updateFileStatus(i, 'error')
          throw err
        }
      }
      this.setData({ uploading: false, merging: true, statusMessage: '正在合成 PDF...' })
      const mergeResult = await cloud.mergePdfBatch(batchId, { fileName: mergedName })
      if (!mergeResult || !mergeResult.mergedFileId) {
        throw new Error('合成失败')
      }
      const { fileList } = await wx.cloud.getTempFileURL({
        fileList: [mergeResult.mergedFileId]
      })
      const mergedFileUrl =
        (fileList && fileList[0] && fileList[0].tempFileURL) || ''
      this.setData({
        merging: false,
        mergedFileId: mergeResult.mergedFileId,
        mergedFileUrl,
        statusMessage: '合成完成',
        files: [],
        batchId: '',
        mergedFileName: '',
        draggingId: ''
      })
      await this.loadRecentHistory(true)
      wx.showToast({ title: '合成完成' })
    } catch (err) {
      console.error('PDF 合成失败', err)
      const message = err && err.message ? err.message : '合成失败'
      wx.showToast({ title: message, icon: 'none' })
      this.setData({ uploading: false, merging: false, statusMessage: message })
    }
  },
  async loadRecentHistory(force = false) {
    if (this.data.historyLoading && !force) return
    this.setData({ historyLoading: true })
    try {
      const res = await cloud.listPdfBatches({ limit: 6 })
      const list = (res && res.list) || []
      const recent = list.slice(0, 5).map(normalizeHistoryEntry)
      const historyAvailable = !!(res && res.hasMore) || list.length > 5
      this.setData({ recentHistory: recent, historyAvailable })
    } catch (err) {
      console.error('加载历史合成失败', err)
      if (!force) {
        wx.showToast({ title: '历史记录获取失败', icon: 'none' })
      }
    } finally {
      this.setData({ historyLoading: false })
    }
  },
  async downloadFileByUrl(url) {
    if (!url) return
    wx.showLoading({ title: '正在下载...' })
    try {
      const res = await new Promise((resolve, reject) => {
        wx.downloadFile({
          url,
          success: resolve,
          fail: reject
        })
      })
      if (!res || res.statusCode !== 200) {
        throw new Error('下载失败')
      }
      await new Promise((resolve, reject) => {
        wx.openDocument({
          filePath: res.tempFilePath,
          fileType: 'pdf',
          success: resolve,
          fail: reject
        })
      })
      this.setData({
        mergedFileId: '',
        mergedFileUrl: '',
        statusMessage: '下载完成'
      })
    } catch (err) {
      console.error('文件下载失败', err)
      wx.showToast({ title: '下载失败', icon: 'none' })
    } finally {
      wx.hideLoading()
    }
  },
  async downloadFileById(fileId) {
    if (!fileId) {
      wx.showToast({ title: '文件不存在', icon: 'none' })
      return
    }
    wx.showLoading({ title: '正在下载...' })
    try {
      const { fileList } = await wx.cloud.getTempFileURL({ fileList: [fileId] })
      const tempUrl = fileList && fileList[0] && fileList[0].tempFileURL
      if (!tempUrl) throw new Error('获取链接失败')
      const res = await new Promise((resolve, reject) => {
        wx.downloadFile({
          url: tempUrl,
          success: resolve,
          fail: reject
        })
      })
      if (!res || res.statusCode !== 200) throw new Error('下载失败')
      await new Promise((resolve, reject) => {
        wx.openDocument({
          filePath: res.tempFilePath,
          fileType: 'pdf',
          success: resolve,
          fail: reject
        })
      })
      this.setData({
        mergedFileId: '',
        mergedFileUrl: '',
        statusMessage: '下载完成'
      })
    } catch (err) {
      console.error('历史文件下载失败', err)
      wx.showToast({ title: '下载失败', icon: 'none' })
    } finally {
      wx.hideLoading()
    }
  },
  onDownloadMerged() {
    const { mergedFileUrl, mergedFileId } = this.data
    if (mergedFileUrl) {
      this.downloadFileByUrl(mergedFileUrl)
    } else if (mergedFileId) {
      this.downloadFileById(mergedFileId)
    }
  },
  onDownloadHistory(e) {
    const { fileId } = e.currentTarget.dataset
    this.downloadFileById(fileId)
  },
  onGoHistory() {
    wx.navigateTo({ url: '/pages/pdfMerge/history/index' })
  }
})
