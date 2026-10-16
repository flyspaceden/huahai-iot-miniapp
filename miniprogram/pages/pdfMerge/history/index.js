const storage = require('../../../services/storage')
const cloud = require('../../../services/cloud')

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

Page({
  data: {
    entries: [],
    offset: 0,
    finished: false,
    loading: false,
    openid: ''
  },
  async onLoad() {
    await this.ensureOpenid()
    await this.loadEntries(true)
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
  async loadEntries(reset = false) {
    if (this.data.loading) return
    if (this.data.finished && !reset) return

    this.setData({ loading: true })
    try {
      const limit = 20
      const offset = reset ? 0 : this.data.offset
      const res = await cloud.listPdfBatches({ limit, offset })
      const list = (res && res.list) || []
      const mapped = list.map(normalizeHistoryEntry)
      const entries = reset ? mapped : this.data.entries.concat(mapped)
      const nextOffset = (res && res.nextOffset) || (offset + mapped.length)
      const hasMore = (res && typeof res.hasMore === 'boolean') ? res.hasMore : mapped.length >= limit
      const finished = !hasMore
      this.setData({
        entries,
        offset: nextOffset,
        finished
      })
    } catch (err) {
      console.error('加载历史记录失败', err)
      wx.showToast({ title: '加载失败', icon: 'none' })
    } finally {
      this.setData({ loading: false })
    }
  },
  async onPullDownRefresh() {
    await this.loadEntries(true)
    wx.stopPullDownRefresh()
  },
  async onReachBottom() {
    await this.loadEntries(false)
  },
  async onLoadMore() {
    await this.loadEntries(false)
  },
  async onDownload(e) {
    const { fileId } = e.currentTarget.dataset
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
        wx.downloadFile({ url: tempUrl, success: resolve, fail: reject })
      })
      if (!res || res.statusCode !== 200) throw new Error('下载失败')
      await new Promise((resolve, reject) => {
        wx.openDocument({ filePath: res.tempFilePath, fileType: 'pdf', success: resolve, fail: reject })
      })
    } catch (err) {
      console.error('下载历史文件失败', err)
      wx.showToast({ title: '下载失败', icon: 'none' })
    } finally {
      wx.hideLoading()
    }
  }
})
