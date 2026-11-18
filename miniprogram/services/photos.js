const { modeOf } = require('./admin-auth')
const { uuid } = require('./queue')
const { displayError } = require('./labels')
function createPhotoCapture(platform, session, files, queue) {
  const interrupted = new Map()
  return async function capturePhotos({ source = 'camera', category = 'NORMAL', note = '', unitId = '' } = {}) {
    const frozen = session.snapshot()
    const key = modeOf(frozen) + ':' + frozen.userId + ':' + frozen.organizationId
    const recoveredNotice = count => Object.assign(new Error('已恢复' + count + '条拍照记录，请到待同步核对；本次未新增照片。'), { reason_code: 'LOCAL_PHOTOS_RECOVERED', queued_photo_count: count, refresh_local_photos: true })
    try {
      if (interrupted.has(key)) {
        const original = interrupted.get(key)
        try {
          queue.stagePhotos(original.registrationPlans, frozen)
          queue.recoverPhotos(frozen)
          for (const id of original.fixed_command_ids) queue.finishPreparation(id, null, frozen)
          interrupted.delete(key)
        } catch (_) { throw original }
        throw recoveredNotice(original.fixed_command_ids.length)
      }
      const recovered = queue.recoverPhotos(frozen)
      if (recovered.length) throw recoveredNotice(recovered.length)
    } catch (error) {
      if (typeof platform.showModal === 'function') {
        try { platform.showModal({ title: '照片记录需核对', content: displayError(error, '本机照片恢复记录暂不可读，请保留原件后重试'), showCancel: false }) } catch (_) {}
      }
      throw error
    }
    const sameScope = () => { const now = session.snapshot(); return now.generation === frozen.generation && modeOf(now) === modeOf(frozen) && now.userId === frozen.userId && now.organizationId === frozen.organizationId }
    const changed = () => Object.assign(new Error('账号或公司已切换，照片未归入新公司，请回原账号和原公司核对'), { reason_code: 'CONTEXT_CHANGED' })
    const plans = []
    const planFor = file => {
      let plan = plans.find(row => row.file.client_asset_id === file.client_asset_id)
      if (!plan) {
        const captureAt = source === 'camera' ? file.device_capture_at || null : null
        plan = { commandId: uuid(), file, payload: { capture_kind: source === 'camera' ? 'CAMERA' : 'ALBUM', capture_at: captureAt, time_source: captureAt ? 'DEVICE' : 'UNKNOWN', category_code: category, note, ...(unitId ? { unit_id: unitId } : {}) } }
        plans.push(plan)
      } else plan.file = file
      return plan
    }
    const persistIntent = file => { planFor(file); queue.stagePhotos(plans, frozen) }
    let saved, captureError = null, failedCount = 0
    try { saved = await files.capture([source], ['image'], 9, { prepare: persistIntent, saved: persistIntent }) } catch (error) {
      if (!error || !Array.isArray(error.savedFiles)) {
        if (/^chooseMedia:fail\b.*(?:auth deny|auth denied|permission denied)/i.test(String(error && (error.errMsg || error.message) || ''))) throw new Error(source === 'camera' ? '未获得相机访问权限，请在微信设置中允许后重试' : '未获得相册访问权限，请在微信设置中允许后重试')
        throw error
      }
      saved = error.savedFiles; captureError = error; failedCount = error.failedCount
    }
    if (!Array.isArray(saved) || saved.some(file => !file || typeof file.local_path !== 'string' || !file.local_path.trim())) throw Object.assign(new Error('本机原件路径未确认，尚未开始登记'), { reason_code: 'LOCAL_FILE_SAVE_FAILED' })
    if (saved.some(file => modeOf({authMode:file.owner_auth_mode}) !== modeOf(frozen) || file.owner_user_id && file.owner_user_id !== frozen.userId || file.owner_organization_id && file.owner_organization_id !== frozen.organizationId)) throw changed()
    const readyPlans = saved.map(planFor), items = []
    function registrationFailure(stage, index) {
      for (const plan of plans) queue.finishPreparation(plan.commandId, null, frozen)
      const remaining = plans.length - index - 1
      const message = stage === '恢复记录' ? plans.length + '张原件已保存；登记记录尚未保存在本机，请恢复存储后重试，暂勿关闭小程序。' : stage === '定位' ? items.length + '张照片已加入待同步；定位信息登记结果待核对。' : items.length + '张照片已加入待同步；1张登记结果待核对' + (remaining ? '；' + remaining + '张尚未登记' : '') + '。'
      const error = Object.assign(new Error(message + (failedCount ? failedCount + '张未能保存。' : '') + '原件未删除，请先核对同步记录；本机登记未确认前，当前公司暂停新增照片。'), { reason_code: 'LOCAL_PHOTO_REGISTRATION_UNCERTAIN', queued_photo_count: items.length, failed_photo_count: failedCount, refresh_local_photos: true })
      Object.defineProperties(error, { fixed_command_ids: { value: plans.map(plan => plan.commandId) }, registrationPlans: { value: plans } })
      interrupted.set(key, error)
      return error
    }
    try { if (plans.length) queue.stagePhotos(plans, frozen) } catch (_) { throw registrationFailure('恢复记录', 0) }
    // 先把持久原件登记到冻结公司的本机队列，定位等待期间换账号也不会遗失这批照片。
    for (let index = 0; index < readyPlans.length; index++) {
      const plan = readyPlans[index]
      try { items.push(queue.add({ frozen, commandId: plan.commandId, kind: 'photo', path: '/photos', files: [plan.file], payload: plan.payload, prepare: source === 'camera' })) } catch (_) { throw registrationFailure('照片', index) }
    }
    let location = null
    if (source === 'camera' && items.length && sameScope()) {
      try {
        const p = await new Promise((resolve, reject) => platform.getLocation({ type: 'gcj02', success: resolve, fail: reject }))
        location = { latitude: p.latitude, longitude: p.longitude, accuracy_m: Number(p.accuracy).toFixed(3), coordinate_system: 'GCJ02' }
      } catch (_) { /* 定位失败不丢现场原图；归档等待可用信息。 */ }
    }
    for (let index = 0; index < items.length; index++) {
      try { queue.finishPreparation(items[index].id, location && sameScope() ? location : null, frozen) } catch (_) { throw registrationFailure('定位', index) }
    }
    for (const plan of plans) queue.finishPreparation(plan.commandId, null, frozen)
    if (!sameScope()) throw changed()
    if (captureError) throw Object.assign(new Error(items.length + '张已加入待同步；' + failedCount + '张未能保存。未保存项原因：' + displayError(captureError)), { reason_code: captureError.reason_code, queued_photo_count: items.length, failed_photo_count: failedCount, refresh_local_photos: true })
    return items
  }
}
module.exports = { createPhotoCapture }
