const { uuid } = require('./queue')
const { displayError } = require('./labels')
function createPhotoCapture(platform, session, files, queue) {
  // shortcut: KV登记未确认的固定命令仅本进程保留；跨重启恢复需另行设计持久暂存。
  const interrupted = new Map()
  return async function capturePhotos({ source = 'camera', category = 'NORMAL', note = '' } = {}) {
    const frozen = session.snapshot()
    const key = frozen.userId + ':' + frozen.organizationId
    if (interrupted.has(key)) throw interrupted.get(key)
    const sameScope = () => { const now = session.snapshot(); return now.generation === frozen.generation && now.userId === frozen.userId && now.organizationId === frozen.organizationId }
    const changed = () => Object.assign(new Error('账号或公司已切换，照片未归入新公司，请回原账号和原公司核对'), { reason_code: 'CONTEXT_CHANGED' })
    let saved, captureError = null, failedCount = 0
    try { saved = await files.capture([source]) } catch (error) {
      if (!sameScope()) throw changed()
      if (!error || !Array.isArray(error.savedFiles)) throw error
      saved = error.savedFiles; captureError = error; failedCount = error.failedCount
    }
    if (!sameScope()) throw changed()
    if (!Array.isArray(saved) || saved.some(file => !file || typeof file.local_path !== 'string' || !file.local_path.trim())) throw Object.assign(new Error('本机原件路径未确认，尚未开始登记'), { reason_code: 'LOCAL_FILE_SAVE_FAILED' })
    if (saved.some(file => file.owner_user_id && file.owner_user_id !== frozen.userId || file.owner_organization_id && file.owner_organization_id !== frozen.organizationId)) throw changed()
    const captureAt = source === 'camera' ? new Date().toISOString() : null
    const plans = saved.map(file => ({ commandId: uuid(), file, payload: { capture_kind: source === 'camera' ? 'CAMERA' : 'ALBUM', capture_at: captureAt, time_source: captureAt ? 'DEVICE' : 'UNKNOWN', category_code: category, note } })), items = []
    function registrationFailure(stage, index) {
      const remaining = plans.length - index - 1
      const message = stage === '定位' ? items.length + '张照片已加入待同步；定位信息登记结果待核对。' : items.length + '张照片已加入待同步；1张登记结果待核对' + (remaining ? '；' + remaining + '张尚未登记' : '') + '。'
      const error = Object.assign(new Error(message + (failedCount ? failedCount + '张未能保存。' : '') + '原件未删除，请先核对同步记录；本机登记未确认前，当前公司暂停新增照片。'), { reason_code: 'LOCAL_PHOTO_REGISTRATION_UNCERTAIN', queued_photo_count: items.length, failed_photo_count: failedCount, refresh_local_photos: true })
      Object.defineProperties(error, { fixed_command_ids: { value: plans.map(plan => plan.commandId) }, registrationPlans: { value: plans } })
      interrupted.set(key, error)
      return error
    }
    // 先把持久原件登记到冻结公司的本机队列，定位等待期间换账号也不会遗失这批照片。
    for (let index = 0; index < plans.length; index++) {
      if (!sameScope()) throw changed()
      const plan = plans[index]
      try { items.push(queue.add({ frozen, commandId: plan.commandId, kind: 'photo', path: '/photos', files: [plan.file], payload: plan.payload })) } catch (_) { if (!sameScope()) throw changed(); throw registrationFailure('照片', index) }
    }
    let location = null
    if (source === 'camera' && items.length) {
      try {
        const p = await new Promise((resolve, reject) => platform.getLocation({ type: 'gcj02', success: resolve, fail: reject }))
        location = { latitude: p.latitude, longitude: p.longitude, accuracy_m: Number(p.accuracy).toFixed(3), coordinate_system: 'GCJ02' }
      } catch (_) { /* 定位失败不丢现场原图；归档等待可用信息。 */ }
    }
    if (!sameScope()) throw changed()
    if (location) for (let index = 0; index < items.length; index++) {
      try { const current = queue.list().find(row => row.id === items[index].id); if (current && !current.attempted && current.state === 'LOCAL_ONLY') queue.update(items[index].id, { payload: { ...current.payload, ...location } }) } catch (_) { if (!sameScope()) throw changed(); throw registrationFailure('定位', index) }
    }
    if (captureError) throw Object.assign(new Error(items.length + '张已加入待同步；' + failedCount + '张未能保存。未保存项原因：' + displayError(captureError)), { reason_code: captureError.reason_code, queued_photo_count: items.length, failed_photo_count: failedCount, refresh_local_photos: true })
    return items
  }
}
module.exports = { createPhotoCapture }
