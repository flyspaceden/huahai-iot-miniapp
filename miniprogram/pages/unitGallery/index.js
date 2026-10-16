const cloud = require('../../services/cloud')
const storage = require('../../services/storage')
const dateUtils = require('../../utils/date')

const formatDisplayDay =
  dateUtils && typeof dateUtils.formatDisplayDay === 'function'
    ? dateUtils.formatDisplayDay
    : dayKey => dayKey || ''

const formatDayKey =
  dateUtils && typeof dateUtils.formatDayKey === 'function'
    ? dateUtils.formatDayKey
    : () => ''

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

Page({
  data: {
    loading: true,
    fetching: false,
    error: '',
    tenantId: '',
    unitId: '',
    unitName: '',
    speciesId: '',
    speciesName: '',
    groupId: '',
    groupName: '',
    days: [],
    photoBuffer: [],
    offset: 0,
    limit: 24,
    hasMore: true,
    filterType: 'all'
  },
  onLoad(options = {}) {
    const unitName = decodeURIComponent(options.unitName || '')
    const speciesName = decodeURIComponent(options.speciesName || '')
    const groupName = decodeURIComponent(options.groupName || '')
    const pageTitle = unitName ? `${unitName} · 图库` : '单元图库'
    wx.setNavigationBarTitle({ title: pageTitle })
    this.setData(
      {
        tenantId: decodeURIComponent(options.tenantId || ''),
        unitId: decodeURIComponent(options.unitId || ''),
        unitName,
        speciesId: decodeURIComponent(options.speciesId || ''),
        speciesName,
        groupId: decodeURIComponent(options.groupId || ''),
        groupName
      },
      () => this.fetchDays(true)
    )
  },
  onPullDownRefresh() {
    this.fetchDays(true).finally(() => wx.stopPullDownRefresh())
  },
  onReachBottom() {
    if (!this.data.hasMore || this.data.fetching) return
    this.fetchDays(false)
  },
  onTypeChange(e) {
    const type = e.currentTarget.dataset.type || 'all'
    if (type === this.data.filterType) return
    this.setData({ filterType: type, hasMore: true, offset: 0 }, () => this.fetchDays(true))
  },
  async fetchDays(reset = false) {
    const { tenantId, unitId, filterType, limit, offset } = this.data
    if (!tenantId || !unitId) {
      this.setData({ loading: false, error: '缺少养殖单元信息' })
      return
    }
    const nextOffset = reset ? 0 : offset
    this.setData({ loading: reset, fetching: true, error: '' })
    try {
      const res = await cloud.listUnitPhotos({
        tenantId,
        unitId,
        offset: nextOffset,
        limit,
        type: filterType === 'all' ? '' : filterType
      })
      const rawList = Array.isArray(res.list) ? res.list : []
      const decorated = await this.decoratePhotos(rawList)
      const allPhotos = reset ? decorated : this.data.photoBuffer.concat(decorated)
      const days = this.buildDayCards(allPhotos)
      this.setData({
        photoBuffer: allPhotos,
        days,
        offset: typeof res.nextOffset === 'number' ? res.nextOffset : nextOffset + decorated.length,
        hasMore: !!res.hasMore
      })
    } catch (err) {
      console.warn('fetch unit photos failed', err)
      const fallbackMap = storage.groupPhotosByDay({ tenantId, unitId })
      const fallbackPhotos = Object.keys(fallbackMap).reduce((acc, key) => acc.concat(fallbackMap[key] || []), [])
      const days = this.buildDayCards(fallbackPhotos)
      this.setData({
        photoBuffer: fallbackPhotos,
        days,
        hasMore: false,
        error: '暂未获取到云端数据，已展示本机缓存'
      })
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
        isPending: !uploaded,
        previewUrl: p.previewUrl || p.tempFilePath || p.cloudPath || '',
        displayTime: safeFormatTime(p.createdAt)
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
        console.warn('listUnitPhotos temp url failed', err)
      }
    }
    return ready
  },
  buildDayCards(photos = []) {
    const grouped = {}
    photos.forEach(photo => {
      const dayKey =
        photo.dayKey ||
        (photo.createdAt ? formatDayKey(new Date(photo.createdAt)) : '--')
      if (!grouped[dayKey]) grouped[dayKey] = []
      grouped[dayKey].push(photo)
    })
    return Object.keys(grouped)
      .sort((a, b) => (a < b ? 1 : -1))
      .map(dayKey => {
        const list = grouped[dayKey].slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
        const pending = list.filter(x => !x.uploaded).length
        const uploaded = list.length - pending
        const samples = list.slice(0, 3).map(photo => ({
          ...photo,
          displayTime: safeFormatTime(photo.createdAt),
          isPending: !photo.uploaded,
          thumb: photo.previewUrl || photo.tempFilePath || photo.cloudPath || ''
        }))
        const leftover = Math.max(list.length - samples.length, 0)
        return {
          dayKey,
          displayDate: formatDisplayDay(dayKey),
          total: list.length,
          pending,
          uploaded,
          samples,
          leftover
        }
      })
  },
  onDayTap(e) {
    const dayKey = e.currentTarget.dataset.day
    if (!dayKey) return
    const { tenantId, unitId, unitName, speciesId, speciesName, groupId, groupName } = this.data
    const params = [
      `day=${encodeURIComponent(dayKey)}`,
      `tenantId=${encodeURIComponent(tenantId)}`,
      `unitId=${encodeURIComponent(unitId)}`,
      `unitName=${encodeURIComponent(unitName)}`,
      `speciesId=${encodeURIComponent(speciesId)}`,
      `speciesName=${encodeURIComponent(speciesName)}`,
      `groupId=${encodeURIComponent(groupId)}`,
      `groupName=${encodeURIComponent(groupName)}`
    ].join('&')
    wx.navigateTo({ url: `/pages/unitGallery/day/index?${params}` })
  }
})
