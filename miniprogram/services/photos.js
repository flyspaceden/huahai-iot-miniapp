function createPhotoCapture(platform, session, files, queue) {
  return async function capturePhotos({ source = 'camera', category = 'NORMAL', note = '' } = {}) {
    const frozen = session.snapshot()
    const saved = await files.capture([source])
    const captureAt = source === 'camera' ? new Date().toISOString() : null
    // 先把持久原件登记到冻结公司的本机队列，定位等待期间换账号也不会遗失这批照片。
    const items = saved.map(file => queue.add({ frozen, kind: 'photo', path: '/photos', files: [file], payload: { capture_kind: source === 'camera' ? 'CAMERA' : 'ALBUM', capture_at: captureAt, time_source: captureAt ? 'DEVICE' : 'UNKNOWN', category_code: category, note } }))
    let location = null
    if (source === 'camera') {
      try {
        const p = await new Promise((resolve, reject) => platform.getLocation({ type: 'gcj02', success: resolve, fail: reject }))
        location = { latitude: p.latitude, longitude: p.longitude, accuracy_m: Number(p.accuracy).toFixed(3), coordinate_system: 'GCJ02' }
      } catch (_) { /* 定位失败不丢现场原图；归档等待可用信息。 */ }
    }
    if (session.snapshot().generation !== frozen.generation) throw Object.assign(new Error('照片已保存在原账号和原公司，切回后可继续同步'), { reason_code: 'CONTEXT_CHANGED' })
    if (location) for (const item of items) { const current = queue.list().find(row => row.id === item.id); if (current && !current.attempted && current.state === 'LOCAL_ONLY') queue.update(item.id, { payload: { ...current.payload, ...location } }) }
    return items
  }
}
module.exports = { createPhotoCapture }
