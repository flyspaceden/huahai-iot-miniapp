const storage = require('../../services/storage')
const { formatDisplayDay } = require('../../utils/date')

function formatDay(dayKey) {
  return formatDisplayDay ? formatDisplayDay(dayKey) : dayKey
}

function summarizeBatch(batch) {
  if (!batch) return null
  const entry = batch.entryInfo || {}
  const exit = batch.exitInfo || {}
  const speciesId = batch.speciesId || (entry.speciesId) || ''
  const animalUnit = speciesId === 'aquaculture' ? '尾' : '只'
  const entryUnit = speciesId === 'chicken' ? '羽' : animalUnit
  const exitUnit = animalUnit
  const metrics = storage.computeBatchMetrics(batch.id || batch.batchId || '')
  const dailyRecords = storage.getDailyInfosByBatch(batch.id || batch.batchId || '')
  const dailyCount = dailyRecords.length
  const latestDaily = dailyRecords[0] || null
  const status = batch.status || (exit.exitDayKey ? 'completed' : 'active')
  const isDone = status === 'completed' || status === 'inactive'
  const statusLabel = isDone ? '已完成' : (status === 'active' ? '养殖中' : status || '')
  return {
    id: batch.id,
    entryDay: entry.entryDayKey || batch.entryDayKey || '',
    entryDayDisplay: formatDay(entry.entryDayKey || batch.entryDayKey || ''),
    exitDay: exit.exitDayKey || batch.exitDayKey || '',
    exitDayDisplay: exit.exitDayKey || batch.exitDayKey ? formatDay(exit.exitDayKey || batch.exitDayKey) : '—',
    entryQuantity: entry.entryQuantity || '',
    exitQuantity: exit.exitQuantity || '',
    entryBreed: entry.breed || '',
    exitBreed: exit.exitBreed || '',
    feedVendor: entry.feedVendor || '',
    status,
    statusLabel,
    tagClass: isDone ? 'completed' : 'active',
    dailyCount,
    latestDailyRemark: latestDaily && latestDaily.remark ? latestDaily.remark : '',
    latestDay: latestDaily ? latestDaily.dayKey : '',
    displayLatestDay: latestDaily ? formatDay(latestDaily.dayKey) : '',
    exitWeight: exit.exitWeight || '',
    entryTime: entry.entryTime || '',
    exitTime: exit.exitTime || '',
    hasExit: !!exit.exitDayKey,
    currentQuantity: metrics ? metrics.currentQuantity : '--',
    remainingFeed: metrics ? Math.round((metrics.remainingFeed || 0) * 100) / 100 : '--',
    entryUnit,
    exitUnit,
    stockUnit: animalUnit
  }
}

Page({
  data: {
    batches: [],
    contextSummary: ''
  },
  onShow() {
    const context = storage.getActiveContext()
    const batches = storage.getBatches()
      .filter(item => {
        if (!item) return false
        if (!context || !context.unitId) return true
        if (item.unitId && item.unitId === context.unitId) return true
        if (!item.unitId && context.speciesId && item.speciesId === context.speciesId) return true
        return false
      })
      .map(summarizeBatch)
      .filter(Boolean)
      .sort((a, b) => {
        const at = a.exitDay || a.entryDay || ''
        const bt = b.exitDay || b.entryDay || ''
        return at < bt ? 1 : -1
      })
    const contextSummary = (() => {
      if (!context || !context.unitId) return '全部批次'
      const parts = []
      if (context.speciesName) parts.push(context.speciesName)
      if (context.groupName) parts.push(context.groupName)
      if (context.unitName) parts.push(context.unitName)
      if (!parts.length && context.unitId) parts.push(context.unitId)
      return parts.join(' · ')
    })()
    this.setData({ batches, contextSummary })
  },
  goBatchDetail(e) {
    const { id } = e.currentTarget.dataset
    if (!id) return
    wx.navigateTo({ url: `/pages/batch/detail/index?id=${id}` })
  }
})
