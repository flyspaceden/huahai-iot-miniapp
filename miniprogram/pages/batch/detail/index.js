const storage = require('../../../services/storage')
const { formatDisplayDay } = require('../../../utils/date')
const cloud = require('../../../services/cloud')

function formatDay(dayKey) {
  if (!dayKey) return '--'
  return typeof formatDisplayDay === 'function' ? formatDisplayDay(dayKey) : dayKey
}

function normalizeCertificateForDisplay(cert) {
  if (!cert || typeof cert !== 'object') return null
  return {
    fileId: cert.fileId || '',
    cloudPath: cert.cloudPath || '',
    previewUrl: cert.previewUrl || '',
    localPath: cert.localPath || '',
    uploadedAt: Number(cert.uploadedAt) || 0
  }
}

function resolveCertificatePreview(cert) {
  if (!cert || typeof cert !== 'object') return ''
  return cert.previewUrl || cert.localPath || ''
}

function formatEntryFeedWeightKg(value) {
  if (value === undefined || value === null || value === '') return ''
  const num = Number(value)
  if (!Number.isFinite(num)) return ''
  const kg = Math.round((num / 1000) * 1000) / 1000
  return `${kg}`
}

function buildSummary(batch) {
  if (!batch) return null
  const entry = batch.entryInfo || {}
  const exit = batch.exitInfo || {}
  const metrics = storage.computeBatchMetrics(batch.id || batch.batchId || '')
  const remainingFeed = Math.round(((metrics && metrics.remainingFeed) || 0) * 100) / 100
  const totalFeedIn = Math.round(((metrics && metrics.totalFeedIn) || 0) * 100) / 100
  const totalFeedOut = Math.round(((metrics && metrics.totalFeedOut) || 0) * 100) / 100
  return {
    id: batch.id,
    status: batch.status || 'active',
    entryDay: formatDay(entry.entryDayKey || batch.entryDayKey || ''),
    entryQuantity: entry.entryQuantity || '--',
    entryBreed: entry.breed || '--',
    feedVendor: entry.feedVendor || '--',
    entryFeedWeight: entry.entryFeedWeight || '--',
    entryFeedWeightKg: formatEntryFeedWeightKg(entry.entryFeedWeight),
    exitDay: exit.exitDayKey ? formatDay(exit.exitDayKey) : '--',
    exitQuantity: exit.exitQuantity || '--',
    exitBreed: exit.exitBreed || '--',
    exitWeight: exit.exitWeight || '--',
    exitQuality: exit.exitQuality || '--',
    currentQuantity: metrics ? metrics.currentQuantity : '--',
    remainingFeed,
    totalFeedIn,
    totalFeedOut,
    totalDeaths: metrics ? metrics.totalDeaths : 0,
    entryCertificate: normalizeCertificateForDisplay(entry.inspectionCert),
    exitCertificate: normalizeCertificateForDisplay(exit.inspectionCert)
  }
}

function buildDailyRecord(item) {
  if (!item) return null
  const totalFeed = item.totalFeed !== undefined ? Math.round((Number(item.totalFeed) || 0) * 100) / 100 : '--'
  return {
    dayKey: item.dayKey,
    displayDay: formatDay(item.dayKey),
    temperature: item.temperature || '--',
    humidity: item.humidity || '--',
    feedGrams: item.feedGrams || '--',
    feedSupplementWeight: item.feedSupplementWeight || 0,
    feedSupplementVendor: item.feedSupplementVendor || '',
    totalFeed,
    deaths: item.deaths || 0,
    status: item.status || '草稿',
    remark: item.remark || '',
    entryInfo: item.entryInfo || null,
    exitInfo: item.exitInfo || null
  }
}

Page({
  data: {
    batchId: '',
    summary: null,
    dailyList: [],
    entryCertPreview: '',
    exitCertPreview: '',
    entryCertLoading: false,
    exitCertLoading: false
  },
  onLoad(options) {
    const batchId = options && options.id ? options.id : ''
    this.setData({ batchId })
    this.refresh()
  },
  onShow() {
    this.refresh()
  },
  refresh() {
    const { batchId } = this.data
    if (!batchId) {
      this.setData({ summary: null, dailyList: [] })
      return
    }
    const batch = storage.getBatchById(batchId)
    const summary = buildSummary(batch)
    const dailyList = storage.getDailyInfosByBatch(batchId)
      .map(buildDailyRecord)
      .filter(Boolean)
      .sort((a, b) => (a.dayKey < b.dayKey ? 1 : -1))
    const entryCert = summary && summary.entryCertificate
    const exitCert = summary && summary.exitCertificate
    this.setData({
      summary,
      dailyList,
      entryCertPreview: resolveCertificatePreview(entryCert),
      exitCertPreview: resolveCertificatePreview(exitCert)
    })
    this.prepareCertificatePreview('entry', entryCert)
    this.prepareCertificatePreview('exit', exitCert)
  },
  async prepareCertificatePreview(type, cert) {
    const previewKey = type === 'entry' ? 'entryCertPreview' : 'exitCertPreview'
    const loadingKey = type === 'entry' ? 'entryCertLoading' : 'exitCertLoading'
    if (!cert) {
      this.setData({ [previewKey]: '' })
      return
    }
    const immediate = resolveCertificatePreview(cert)
    if (immediate && !this.data[previewKey]) {
      this.setData({ [previewKey]: immediate })
    }
    if (!cert.fileId || (this.data[previewKey] && this.data[previewKey] === immediate)) {
      return
    }
    if (this.data[loadingKey]) return
    this.setData({ [loadingKey]: true })
    try {
      const list = await cloud.getTempUrls([cert.fileId])
      const url = list && list[0] && list[0].tempFileURL
      if (url) {
        this.setData({ [previewKey]: url })
      }
    } catch (err) {
      console.warn('加载检疫证失败', err)
    } finally {
      this.setData({ [loadingKey]: false })
    }
  },
  async onPreviewCertificate(e) {
    const { type } = e.currentTarget.dataset
    if (!type) return
    const cert = type === 'entry'
      ? (this.data.summary && this.data.summary.entryCertificate)
      : (this.data.summary && this.data.summary.exitCertificate)
    if (!cert) {
      wx.showToast({ title: '暂无检疫证', icon: 'none' })
      return
    }
    await this.prepareCertificatePreview(type, cert)
    const previewKey = type === 'entry' ? 'entryCertPreview' : 'exitCertPreview'
    const preview = this.data[previewKey]
    if (preview) {
      wx.previewImage({ urls: [preview], current: preview })
    } else {
      wx.showToast({ title: '暂无预览', icon: 'none' })
    }
  },
  goEditDay(e) {
    const { day, batch } = e.currentTarget.dataset
    if (!day) return
    const query = batch ? `day=${day}&batchId=${encodeURIComponent(batch)}` : `day=${day}`
    wx.navigateTo({ url: `/pages/edit/index?${query}` })
  }
})
