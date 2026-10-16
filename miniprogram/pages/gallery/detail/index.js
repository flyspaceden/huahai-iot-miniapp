const storage = require('../../../services/storage')
const uploader = require('../../../services/uploader')
const dateUtils = require('../../../utils/date')

const formatDisplayDay = dateUtils && typeof dateUtils.formatDisplayDay === 'function'
  ? dateUtils.formatDisplayDay
  : (dayKey => dayKey || '')

function safeFormatTime(value) {
  const fn = dateUtils && typeof dateUtils.formatTimeHM === 'function'
    ? dateUtils.formatTimeHM
    : (ts => {
        const d = new Date(ts)
        if (Number.isNaN(d.getTime())) return ''
        const pad = n => (n < 10 ? `0${n}` : `${n}`)
        return `${pad(d.getHours())}:${pad(d.getMinutes())}`
      })
  return fn(value)
}

function formatContextLabel(photo = {}) {
  const parts = []
  if (photo.speciesName) parts.push(photo.speciesName)
  if (photo.groupName) parts.push(photo.groupName)
  if (photo.unitName) parts.push(photo.unitName || photo.unitId)
  const combined = parts.filter(Boolean).join(' · ')
  return combined || '未绑定单元'
}

function buildPhotoInfoText(photo = {}) {
  const lines = []
  if (photo.tenantName) lines.push(`企业：${photo.tenantName}`)
  if (photo.speciesName) lines.push(`物种：${photo.speciesName}`)
  if (photo.groupName) lines.push(`管理组：${photo.groupName}`)
  if (photo.unitName) lines.push(`养殖单元：${photo.unitName}`)
  const timeText = photo.displayTime || safeFormatTime(photo.createdAt) || ''
  if (photo.dayKey || timeText) lines.push(`拍摄时间：${photo.dayKey || ''} ${timeText}`)
  if (photo.locationText) lines.push(`定位：${photo.locationText}`)
  if (photo.type === 'exception') lines.push('类型：异常/死淘')
  if (photo.remark) lines.push(`备注：${photo.remark}`)
  return lines.length ? lines.join('\n') : '暂无更多信息'
}

function formatLocation(location) {
  if (!location) return ''
  const { latitude, longitude } = location
  if (typeof latitude !== 'number' || typeof longitude !== 'number') {
    return ''
  }
  return `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`
}

Page({
  data: {
    dayKey: '',
    dayTitle: '',
    displayDate: '',
    photos: [],
    groupedPhotos: [],
    pendingCount: 0,
    uploadedCount: 0,
    uploading: false,
    progress: { total: 0, success: 0, fail: 0, current: 0 },
    progressPercent: 0,
    contextSummary: ''
  },
  onLoad(options) {
    const dayKey = options && options.day ? options.day : ''
    if (!dayKey) {
      wx.showToast({ title: '未找到日期', icon: 'none' })
      return
    }
    const dayTitle = `${dayKey}图片展示`
    this.setData({ dayKey, dayTitle })
    wx.setNavigationBarTitle({ title: dayTitle })
    this.refresh()
  },
  onShow() {
    if (this.data.dayKey) {
      this.refresh()
    }
  },
  refresh() {
    const { dayKey } = this.data
    if (!dayKey) return
    const listRaw = storage.getPhotosByDay(dayKey)
    const list = listRaw
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((photo, index) => ({
        ...photo,
        index,
        displayTime: safeFormatTime(photo.createdAt) || '--:--',
        locationText: formatLocation(photo.location),
        statusText: photo.uploaded ? '已上传' : '待上传',
        isPending: !photo.uploaded
      }))
    const pendingCount = list.filter(x => x.isPending).length
    const uploadedCount = Math.max(list.length - pendingCount, 0)
    const groupedPhotos = (() => {
      const map = {}
      list.forEach(item => {
        const key = item.unitId || item.contextKey || 'unbound'
        if (!map[key]) {
          map[key] = {
            id: key,
            title: formatContextLabel(item),
            subtitle: item.tenantName || '',
            photos: []
          }
        }
        map[key].photos.push(item)
      })
      return Object.values(map).sort((a, b) => {
        if (a.id === 'unbound') return 1
        if (b.id === 'unbound') return -1
        return (a.title || '') < (b.title || '') ? -1 : 1
      })
    })()
    const contextSummary = '全部照片'
    this.setData({
      photos: list,
      groupedPhotos,
      pendingCount,
      uploadedCount,
      displayDate: formatDisplayDay(dayKey),
      contextSummary
    })
  },
  onPhotoTap(e) {
    const { index } = e.currentTarget.dataset
    const photo = this.data.photos.find(p => p.index === index)
    if (!photo) return
    const urls = this.data.photos.map(p => p.tempFilePath || p.cloudPath || p.filePath).filter(Boolean)
    const currentUrl = photo.tempFilePath || photo.cloudPath || photo.filePath || (urls.length ? urls[0] : '')
    const info = buildPhotoInfoText(photo)
    wx.showModal({
      title: '照片信息',
      content: info,
      confirmText: '预览',
      cancelText: '关闭',
      success: res => {
        if (res.confirm && currentUrl) {
          wx.previewImage({ urls: urls.length ? urls : [currentUrl], current: currentUrl })
        }
      }
    })
  },
  async onUploadPending() {
    const { dayKey, pendingCount } = this.data
    if (!pendingCount) {
      wx.showToast({ title: '暂无待传', icon: 'none' })
      return
    }
    this.setData({ uploading: true, progress: { total: 0, success: 0, fail: 0, current: 0 }, progressPercent: 0 })
    try {
      const res = await uploader.uploadUnsynced({
        dayKey,
        onProgress: p => this._onProgress(p)
      })
      wx.showToast({ title: `完成 ${res.success}/${res.total}` })
    } catch (e) {
      wx.showToast({ title: '上传失败', icon: 'none' })
    } finally {
      this.setData({ uploading: false })
      this.refresh()
    }
  },
  _onProgress(p) {
    const total = typeof p.total === 'number' ? p.total : 0
    const current = typeof p.current === 'number' ? p.current : 0
    const percent = total ? Math.round((current / total) * 100) : 0
    this.setData({
      progress: {
        total,
        success: typeof p.success === 'number' ? p.success : 0,
        fail: typeof p.fail === 'number' ? p.fail : 0,
        current
      },
      progressPercent: percent
    })
  },
  onDelete(e) {
    const { id } = e.currentTarget.dataset
    if (!id) return
    wx.showModal({
      title: '删除照片',
      content: '删除后不可恢复，确认删除？',
      success: res => {
        if (res.confirm) {
          storage.deletePhoto(id)
          wx.showToast({ title: '已删除', icon: 'none' })
          this.refresh()
        }
      }
    })
  },
  onRemarkBlur(e) {
    const { id, index } = e.currentTarget.dataset
    if (!id) return
    const value = e.detail && typeof e.detail.value === 'string' ? e.detail.value : ''
    storage.updatePhoto(id, { remark: value })
    const idx = typeof index === 'number' ? index : Number(index)
    if (Number.isInteger(idx)) {
      this.setData({ [`photos[${idx}].remark`]: value })
    }
    this.refresh()
  },
  noop() {},
  onBack() {
    wx.navigateBack({ delta: 1 })
  }
})
