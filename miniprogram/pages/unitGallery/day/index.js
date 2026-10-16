const cloud = require('../../../services/cloud')
const storage = require('../../../services/storage')
const uploader = require('../../../services/uploader')
const dateUtils = require('../../../utils/date')

const formatDisplayDay =
  dateUtils && typeof dateUtils.formatDisplayDay === 'function'
    ? dateUtils.formatDisplayDay
    : dayKey => dayKey || ''

function safeFormatTime(value) {
  const fn =
    dateUtils && typeof dateUtils.formatTimeHM === 'function'
      ? dateUtils.formatTimeHM
      : ts => {
          const d = new Date(ts)
          if (Number.isNaN(d.getTime())) return ''
          const pad = n => (n < 10 ? `0${n}` : `${n}`)
          return `${pad(d.getHours())}:${pad(d.getMinutes())}`
        }
  return fn(value)
}

function formatLocation(location) {
  if (!location) return ''
  const { latitude, longitude } = location
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return ''
  return `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`
}

Page({
  data: {
    dayKey: '',
    displayDate: '',
    tenantId: '',
    unitId: '',
    unitName: '',
    speciesId: '',
    speciesName: '',
    groupId: '',
    groupName: '',
    photos: [],
    filteredPhotos: [],
    filterType: 'all',
    loading: true,
    fetching: false,
    hasMore: true,
    offset: 0,
    limit: 30,
    error: '',
    uploading: false,
    progress: { total: 0, success: 0, fail: 0, current: 0 },
    progressPercent: 0,
    pendingCount: 0,
    uploadedCount: 0
  },
  onLoad(options = {}) {
    const dayKey = options.day || ''
    const unitName = decodeURIComponent(options.unitName || '')
    const speciesName = decodeURIComponent(options.speciesName || '')
    const groupName = decodeURIComponent(options.groupName || '')
    const displayDate = formatDisplayDay(dayKey)
    wx.setNavigationBarTitle({ title: displayDate ? `${displayDate} · 照片` : '日期照片' })
    this.setData(
      {
        dayKey,
        displayDate,
        tenantId: decodeURIComponent(options.tenantId || ''),
        unitId: decodeURIComponent(options.unitId || ''),
        unitName,
        speciesId: decodeURIComponent(options.speciesId || ''),
        speciesName,
        groupId: decodeURIComponent(options.groupId || ''),
        groupName
      },
      () => this.fetchPhotos(true)
    )
  },
  onPullDownRefresh() {
    this.fetchPhotos(true).finally(() => wx.stopPullDownRefresh())
  },
  onReachBottom() {
    if (!this.data.hasMore || this.data.fetching) return
    this.fetchPhotos(false)
  },
  onFilterChange(e) {
    const type = e.currentTarget.dataset.type || 'all'
    if (type === this.data.filterType) return
    this.setData({ filterType: type }, () => this.applyFilter())
  },
  async fetchPhotos(reset = false) {
    const { tenantId, unitId, dayKey, filterType, limit, offset } = this.data
    if (!tenantId || !unitId || !dayKey) {
      this.setData({ loading: false, error: '缺少养殖单元或日期信息' })
      return
    }
    const nextOffset = reset ? 0 : offset
    this.setData({ loading: reset, fetching: true, error: '' })
    try {
      const res = await cloud.listUnitPhotos({
        tenantId,
        unitId,
        dayKey,
        offset: nextOffset,
        limit,
        type: filterType === 'all' ? '' : filterType
      })
      const rawList = Array.isArray(res.list) ? res.list : []
      const decorated = await this.decoratePhotos(rawList)
      const allPhotos = reset ? decorated : this.data.photos.concat(decorated)
      const hasMore = !!res.hasMore
      const next = typeof res.nextOffset === 'number' ? res.nextOffset : nextOffset + decorated.length
      this.setData(
        {
          photos: allPhotos,
          hasMore,
          offset: next
        },
        () => this.applyFilter()
      )
    } catch (err) {
      console.warn('fetch unit day photos failed', err)
      const fallback = storage.getPhotosByDay(dayKey).filter(p => !unitId || p.unitId === unitId)
      const decorated = fallback.map(p => {
        const uploaded =
          p.uploaded !== undefined
            ? !!p.uploaded
            : (p.status && p.status === 'uploaded') || !!p.fileId || !!p.cloudPath
        return {
          ...p,
          uploaded,
          previewUrl: p.previewUrl || p.tempFilePath || p.cloudPath || '',
          displayTime: safeFormatTime(p.createdAt),
          isPending: !uploaded,
          locationText: formatLocation(p.location)
        }
      })
      this.setData(
        {
          photos: decorated,
          hasMore: false,
          error: '暂未获取到云端数据，已展示本机缓存'
        },
        () => this.applyFilter()
      )
    } finally {
      this.setData({ loading: false, fetching: false })
    }
  },
  async decoratePhotos(list = []) {
    const ready = (list || []).map(p => {
      const uploaded =
        p.uploaded !== undefined
          ? !!p.uploaded
          : (p.status && p.status === 'uploaded') || !!p.fileId || !!p.cloudPath
      return {
        ...p,
        uploaded,
        previewUrl: p.previewUrl || p.tempFilePath || p.cloudPath || '',
        displayTime: safeFormatTime(p.createdAt),
        isPending: !uploaded,
        locationText: formatLocation(p.location)
      }
    })
    const needTemp = ready.filter(p => !p.previewUrl && (p.fileId || p.cloudFileId))
    if (needTemp.length) {
      try {
        const fileIds = needTemp.map(p => p.fileId || p.cloudFileId).filter(Boolean)
        const tempUrls = await cloud.getTempUrls(fileIds)
        const map = {}
        tempUrls.forEach(item => {
          if (item && item.fileID) {
            map[item.fileID] = item.tempFileURL || ''
          }
        })
        ready.forEach(p => {
          const key = p.fileId || p.cloudFileId
          if (!p.previewUrl && key && map[key]) {
            p.previewUrl = map[key]
          }
        })
      } catch (err) {
        console.warn('decoratePhotos temp url failed', err)
      }
    }
    return ready
  },
  applyFilter() {
    const { filterType, photos } = this.data
    const filtered =
      filterType === 'all'
        ? photos
        : photos.filter(p => (filterType === 'uploaded' ? p.uploaded : filterType === 'pending' ? !p.uploaded : p.type === filterType))
    const pendingCount = photos.filter(p => !p.uploaded).length
    const uploadedCount = Math.max(photos.length - pendingCount, 0)
    this.setData({ filteredPhotos: filtered, pendingCount, uploadedCount })
  },
  onPhotoTap(e) {
    const { index } = e.currentTarget.dataset
    const photo = this.data.filteredPhotos[index]
    if (!photo) return
    const urls = this.data.filteredPhotos.map(p => p.previewUrl || p.tempFilePath || p.cloudPath).filter(Boolean)
    const current = photo.previewUrl || photo.tempFilePath || photo.cloudPath || (urls.length ? urls[0] : '')
    const infoLines = []
    if (photo.displayTime) infoLines.push(`时间：${photo.displayTime}`)
    if (photo.remark) infoLines.push(`备注：${photo.remark}`)
    if (photo.locationText) infoLines.push(`定位：${photo.locationText}`)
    if (photo.type === 'exception') infoLines.push('类型：异常/死淘')
    const content = infoLines.join('\n') || '暂无更多信息'
    wx.showModal({
      title: '照片信息',
      content,
      confirmText: '预览',
      cancelText: '关闭',
      success: res => {
        if (res.confirm && current) {
          wx.previewImage({ urls: urls.length ? urls : [current], current })
        }
      }
    })
  },
  async onUploadPending() {
    const { dayKey, unitId, pendingCount } = this.data
    if (!pendingCount) {
      wx.showToast({ title: '暂无待传', icon: 'none' })
      return
    }
    this.setData({
      uploading: true,
      progress: { total: 0, success: 0, fail: 0, current: 0 },
      progressPercent: 0
    })
    try {
      const res = await uploader.uploadUnsynced({
        dayKey,
        unitId,
        onProgress: p => this._onProgress(p)
      })
      wx.showToast({ title: `完成 ${res.success}/${res.total}` })
    } catch (err) {
      wx.showToast({ title: '上传失败', icon: 'none' })
    } finally {
      this.setData({ uploading: false })
      this.fetchPhotos(true)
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
  }
})
