const storage = require('../../services/storage')
const uploader = require('../../services/uploader')
const dateUtils = require('../../utils/date')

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

Page({
  data: {
    days: [],
    uploading: false,
    uploadingScope: '',
    progress: { total: 0, success: 0, fail: 0, current: 0 },
    lastResult: null,
    progressPercent: 0,
    unsyncedCount: 0,
    totalLocal: 0,
    uploadedCount: 0,
    activeContext: null,
    contextSummary: ''
  },
  onShow() { 
    this.refresh()
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1 })
    }
  },
  refresh() {
    const context = storage.getActiveContext()
    // 展示全部照片，不按上下文过滤
    const map = storage.groupPhotosByDay(null)
    const dayKeys = Object.keys(map)
    const days = dayKeys
      .sort((a, b) => (a < b ? 1 : -1))
      .map(dayKey => {
        const list = map[dayKey]
          .slice()
          .sort((a, b) => b.createdAt - a.createdAt)
        const pending = list.filter(x => !x.uploaded).length
        const samples = list.slice(0, 3).map(photo => ({
          ...photo,
          displayTime: safeFormatTime(photo.createdAt),
          isPending: !photo.uploaded
        }))
        const leftover = Math.max(list.length - samples.length, 0)
        return {
          dayKey,
          displayDate: formatDisplayDay(dayKey),
          total: list.length,
          pending,
          uploaded: list.length - pending,
          samples,
          leftover
        }
      })
    const scopedPhotos = dayKeys.reduce((acc, key) => acc.concat(map[key] || []), [])
    const totalLocal = scopedPhotos.length
    const unsyncedCount = scopedPhotos.filter(p => !p.uploaded).length
    const uploadedCount = totalLocal - unsyncedCount
    const contextSummary = (() => {
      const base = '全部照片'
      if (!context || !context.unitId) return base
      const parts = []
      if (context.speciesName) parts.push(context.speciesName)
      if (context.groupName) parts.push(context.groupName)
      if (context.unitName) parts.push(context.unitName)
      if (!parts.length && context.unitId) parts.push(context.unitId)
      const scoped = parts.join(' · ')
      return scoped ? `${base}（当前上下文：${scoped}）` : base
    })()
    this.setData({ days, totalLocal, unsyncedCount, uploadedCount, activeContext: context, contextSummary })
  },
  onPreview(e) {
    const src = e.currentTarget.dataset.src
    wx.previewImage({ urls: [src], current: src })
  },
  async onUploadAll() {
    this.setData({
      uploading: true,
      uploadingScope: 'all',
      progress: { total: 0, success: 0, fail: 0, current: 0 },
      progressPercent: 0
    })
    try {
      const res = await uploader.uploadUnsynced({ onProgress: p => this._onProgress(p) })
      this.setData({ uploading: false, uploadingScope: '', lastResult: res })
      wx.showToast({ title: `完成 ${res.success}/${res.total}` })
      this.refresh()
    } catch (e) {
      this.setData({ uploading: false, uploadingScope: '' })
      wx.showToast({ title: '上传失败', icon: 'none' })
    }
  },
  async onUploadDay(e) {
    const dayKey = e.currentTarget.dataset.day
    this.setData({
      uploading: true,
      uploadingScope: dayKey,
      progress: { total: 0, success: 0, fail: 0, current: 0 },
      progressPercent: 0
    })
    try {
      const res = await uploader.uploadUnsynced({ dayKey, onProgress: p => this._onProgress(p) })
      this.setData({ uploading: false, uploadingScope: '', lastResult: res })
      wx.showToast({ title: `完成 ${res.success}/${res.total}` })
      this.refresh()
    } catch (e) {
      this.setData({ uploading: false, uploadingScope: '' })
      wx.showToast({ title: '上传失败', icon: 'none' })
    }
  },
  _onProgress(p){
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
  onViewDay(e) {
    const { day } = e.currentTarget.dataset
    if (!day) return
    wx.navigateTo({ url: `/pages/gallery/detail/index?day=${day}` })
  },
  noop() {}
})
