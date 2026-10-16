const storage = require('../../services/storage')
const cloudSvc = require('../../services/cloud')
const { formatDayKey } = require('../../utils/date')

const DEFAULT_BASE_FORM = {
  temperature: '',
  humidity: '',
  chickenAge: '',
  feedGrams: '',
  remark: '',
  status: 'draft',
  feedSuggestion: '',
  batchId: ''
}

const DEFAULT_ENTRY_FORM = {
  supplier: '',
  entryTime: '',
  entryQuantity: '',
  breed: '',
  feedVendor: '',
  initialChickenAge: '',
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

function getDetailValue(detail) {
  if (detail === null || detail === undefined) return ''
  if (typeof detail === 'string') return detail
  if (typeof detail === 'number') return `${detail}`
  if (typeof detail === 'object' && Object.prototype.hasOwnProperty.call(detail, 'value')) {
    return detail.value
  }
  return ''
}

Page({
  data: {
    dayKey: '',
    form: { ...DEFAULT_BASE_FORM },
    entryForm: { ...DEFAULT_ENTRY_FORM },
    exitForm: { ...DEFAULT_EXIT_FORM },
    entryCertPreview: '',
    exitCertPreview: '',
    entryCertLoading: false,
    exitCertLoading: false
  },
  onLoad(options) {
    const day = options.day
    const batchIdParam = options.batchId ? decodeURIComponent(options.batchId) : ''
    const info = storage.getDailyInfo(day, batchIdParam) || storage.getDailyInfo(day) || { dayKey: day, batchId: batchIdParam }
    const effectiveBatchId = info.batchId || batchIdParam || ''
    const entryInfo = { ...DEFAULT_ENTRY_FORM, ...(info.entryInfo || {}), entryDayKey: day, batchId: (info.entryInfo && info.entryInfo.batchId) || effectiveBatchId }
    entryInfo.entryFeedWeight = formatEntryFeedWeightForInput(entryInfo.entryFeedWeight)
    entryInfo.inspectionCert = normalizeCertificateForForm(info.entryInfo && info.entryInfo.inspectionCert)
    const exitInfo = { ...DEFAULT_EXIT_FORM, ...(info.exitInfo || {}), exitDayKey: day, batchId: (info.exitInfo && info.exitInfo.batchId) || effectiveBatchId }
    exitInfo.inspectionCert = normalizeCertificateForForm(info.exitInfo && info.exitInfo.inspectionCert)
    this.setData({
      dayKey: day,
      form: { ...DEFAULT_BASE_FORM, ...info, batchId: effectiveBatchId },
      entryForm: entryInfo,
      exitForm: exitInfo,
      entryCertPreview: resolveCertificatePreview(entryInfo.inspectionCert),
      exitCertPreview: resolveCertificatePreview(exitInfo.inspectionCert)
    })
    this.ensureCertificatePreview('entry', entryInfo.inspectionCert)
    this.ensureCertificatePreview('exit', exitInfo.inspectionCert)
  },
  onInput(e) {
    const name = e.currentTarget.dataset.name
    const value = getDetailValue(e.detail)
    this.setData({ form: { ...this.data.form, [name]: value } })
  },
  onEntryInput(e) {
    const name = e.currentTarget.dataset.name
    const value = getDetailValue(e.detail)
    this.setData({ entryForm: { ...this.data.entryForm, [name]: value } })
  },
  onExitInput(e) {
    const name = e.currentTarget.dataset.name
    const value = getDetailValue(e.detail)
    this.setData({ exitForm: { ...this.data.exitForm, [name]: value } })
  },
  getCertificateFromState(type) {
    const formKey = type === 'entry' ? 'entryForm' : 'exitForm'
    const form = this.data[formKey] || {}
    return form.inspectionCert || null
  },
  setCertificateInForm(type, cert) {
    const formKey = type === 'entry' ? 'entryForm' : 'exitForm'
    const previewKey = type === 'entry' ? 'entryCertPreview' : 'exitCertPreview'
    const currentForm = this.data[formKey] || (type === 'entry' ? { ...DEFAULT_ENTRY_FORM } : { ...DEFAULT_EXIT_FORM })
    const nextForm = { ...currentForm, inspectionCert: cert }
    this.setData({
      [formKey]: nextForm,
      [previewKey]: resolveCertificatePreview(cert)
    })
  },
  async ensureCertificatePreview(type, cert) {
    if (!cert || cert.previewUrl || cert.localPath || !cert.fileId) return
    const loadingKey = type === 'entry' ? 'entryCertLoading' : 'exitCertLoading'
    if (this.data[loadingKey]) return
    this.setData({ [loadingKey]: true })
    try {
      const list = await cloudSvc.getTempUrls([cert.fileId])
      const url = list && list[0] && list[0].tempFileURL
      if (url) {
        const updated = { ...cert, previewUrl: url }
        this.setCertificateInForm(type, updated)
      }
    } catch (err) {
      console.warn('ensureCertificatePreview(edit) failed', err)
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
    const safeBatch = (batchId || this.data.form.batchId || this.data.entryForm.batchId || 'batchless').toString().replace(/[^a-zA-Z0-9_-]/g, '') || 'batchless'
    const fallbackDay = dayKey || this.data.dayKey || formatDayKey(new Date())
    const daySegment = fallbackDay.toString().replace(/[^0-9-]/g, '')
    const localPath = cert.localPath
    const extMatch = localPath && localPath.match(/(\.[a-zA-Z0-9]+)$/)
    const ext = extMatch ? extMatch[1] : '.jpg'
    const cloudPath = `certificates/${safeBatch}/${type}-cert-${daySegment}-${Date.now()}${ext}`
    this.setData({ [loadingKey]: true })
    try {
      const fileId = await cloudSvc.uploadToCloud(localPath, cloudPath)
      const updated = { ...cert, fileId, cloudPath, uploadedAt: Date.now(), status: 'uploaded', error: '' }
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
      this.setCertificateInForm(type, cert)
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
          this.setCertificateInForm(type, null)
        }
      }
    })
  },
  async saveDraft() {
    const batchId = this.data.form.batchId || this.data.entryForm.batchId || ''
    if (batchId) {
      await this.uploadCertificateIfNeeded('entry', batchId, { dayKey: this.data.dayKey })
      await this.uploadCertificateIfNeeded('exit', batchId, { dayKey: this.data.dayKey })
    }
    const context = storage.getActiveContext()
    const entryInfoForStorage = normalizeEntryInfoForStorage(this.data.entryForm)
    const exitInfoForStorage = this.data.exitForm && Object.keys(this.data.exitForm).length
      ? normalizeExitInfoForStorage({ ...this.data.exitForm, inspectionCert: this.getCertificateFromState('exit') })
      : null
    storage.setDailyInfo(this.data.dayKey, {
      ...this.data.form,
      status: 'draft',
      entryInfo: entryInfoForStorage,
      exitInfo: exitInfoForStorage,
      tenantId: context ? (context.tenantId || '') : '',
      tenantName: context ? (context.tenantName || '') : ''
    })
    await cloudSvc.upsertDailyInfo(this.data.dayKey, {
      ...this.data.form,
      status: 'draft',
      entryInfo: entryInfoForStorage,
      exitInfo: exitInfoForStorage,
      batchId: this.data.form.batchId || '',
      feedSupplementWeight: Number(this.data.form.feedSupplementWeight) || 0,
      feedSupplementVendor: this.data.form.feedSupplementVendor || '',
      deaths: Number(this.data.form.deaths) || 0,
      totalFeed: Number(this.data.form.totalFeed) || 0,
      tenantId: context ? (context.tenantId || '') : '',
      tenantName: context ? (context.tenantName || '') : ''
    })
    if (batchId) {
      const metrics = storage.computeBatchMetrics(batchId)
      storage.updateBatch(batchId, {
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
      await cloudSvc.upsertBatchRecord({
        id: batchId,
        tenantId: context ? (context.tenantId || '') : '',
        tenantName: context ? (context.tenantName || '') : '',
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
    if (exitInfoForStorage && this.data.exitForm && this.data.exitForm.batchId) {
      await cloudSvc.completeBatchRecord(this.data.exitForm.batchId, { exitInfo: exitInfoForStorage, entryInfo: entryInfoForStorage })
    }
    wx.showToast({ title: '草稿已保存' })
  },
  async submit() {
    const batchId = this.data.form.batchId || this.data.entryForm.batchId || ''
    if (batchId) {
      await this.uploadCertificateIfNeeded('entry', batchId, { dayKey: this.data.dayKey })
      await this.uploadCertificateIfNeeded('exit', batchId, { dayKey: this.data.dayKey })
    }
    const context = storage.getActiveContext()
    const entryInfoForStorage = normalizeEntryInfoForStorage(this.data.entryForm)
    const exitInfoForStorage = this.data.exitForm && Object.keys(this.data.exitForm).length
      ? normalizeExitInfoForStorage({ ...this.data.exitForm, inspectionCert: this.getCertificateFromState('exit') })
      : null
    storage.setDailyInfo(this.data.dayKey, {
      ...this.data.form,
      status: '已提交',
      entryInfo: entryInfoForStorage,
      exitInfo: exitInfoForStorage,
      tenantId: context ? (context.tenantId || '') : '',
      tenantName: context ? (context.tenantName || '') : ''
    })
    await cloudSvc.upsertDailyInfo(this.data.dayKey, {
      ...this.data.form,
      status: '已提交',
      entryInfo: entryInfoForStorage,
      exitInfo: exitInfoForStorage,
      batchId: this.data.form.batchId || '',
      feedSupplementWeight: Number(this.data.form.feedSupplementWeight) || 0,
      feedSupplementVendor: this.data.form.feedSupplementVendor || '',
      deaths: Number(this.data.form.deaths) || 0,
      totalFeed: Number(this.data.form.totalFeed) || 0,
      tenantId: context ? (context.tenantId || '') : '',
      tenantName: context ? (context.tenantName || '') : ''
    })
    if (batchId) {
      const metrics = storage.computeBatchMetrics(batchId)
      storage.updateBatch(batchId, {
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
      await cloudSvc.upsertBatchRecord({
        id: batchId,
        tenantId: context ? (context.tenantId || '') : '',
        tenantName: context ? (context.tenantName || '') : '',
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
    if (exitInfoForStorage && this.data.exitForm && this.data.exitForm.batchId) {
      await cloudSvc.completeBatchRecord(this.data.exitForm.batchId, { exitInfo: exitInfoForStorage, entryInfo: entryInfoForStorage })
    }
    wx.showToast({ title: '已提交/更新' })
  }
})
