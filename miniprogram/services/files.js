const { uuid } = require('./queue')
const { sha256 } = require('./sha256')
function createFiles(platform, api, session, getConfig) {
  function saveFailure(error) {
    const message = [error && error.errMsg, error && error.message].filter(value => typeof value === 'string').join('\n')
    const full = /\bENOSPC\b|\bno\s+space(?:\s+left|\s+on\s+(?:the\s+)?device|$)|\b(?:quota|storage\s+limit|maximum\s+size\s+of\s+(?:the\s+)?file\s+storage(?:\s+limit)?)\s+(?:(?:is|has\s+been)\s+)?(?:exceeded|reached|full)\b|\b(?:exceeded|reached)\s+(?:the\s+)?(?:quota|storage\s+limit|maximum\s+size\s+of\s+(?:the\s+)?file\s+storage(?:\s+limit)?)\b/i.test(message)
    const failure = Object.assign(new Error(full ? '本机空间不足，文件尚未保存，请清理空间后重试' : '文件尚未保存在本机，请重试'), { reason_code: full ? 'LOCAL_STORAGE_FULL' : 'LOCAL_FILE_SAVE_FAILED' })
    Object.defineProperty(failure, 'platform_message', { value: message })
    return failure
  }
  function save(path, name, size, mime, frozen = session.snapshot()) {
    return new Promise((resolve, reject) => {
      const fail = error => reject(saveFailure(error))
      try { platform.getFileSystemManager().saveFile({ tempFilePath: path, success: r => { if (session.snapshot().generation !== frozen.generation) { reject(Object.assign(new Error('账号或公司已切换，文件未归入新公司'), { reason_code: 'CONTEXT_CHANGED' })); return } if (!r || typeof r.savedFilePath !== 'string' || !r.savedFilePath.trim()) { fail(r); return } resolve({ owner_user_id: frozen.userId, owner_organization_id: frozen.organizationId, local_path: r.savedFilePath, name: name || '现场照片.jpg', size, mime: mime || 'image/jpeg', client_asset_id: uuid(), complete_command_id: uuid() }) }, fail }) } catch (error) { fail(error) }
    })
  }
  async function capture(sourceType = ['camera', 'album'], mediaType = ['image'], count = 9) {
    const s = session.snapshot()
    if (!s.userId || !s.organizationId) throw new Error('请先登录并选择当前公司')
    if (!Number.isInteger(count) || count < 1 || count > 9) throw new Error('请选择1至9张图片')
    const result = await new Promise((resolve, reject) => platform.chooseMedia({ count, mediaType, sourceType, ...(count === 1 ? { sizeType: ['original'] } : {}), success: resolve, fail: reject }))
    if (session.snapshot().generation !== s.generation) throw new Error('公司已切换，请在当前公司重新选择照片')
    const saved = await Promise.all(result.tempFiles.map(async file => { const info = await new Promise((resolve, reject) => platform.getImageInfo({ src: file.tempFilePath, success: resolve, fail: reject })); if (!['jpeg','jpg','png'].includes(info.type)) throw new Error('仅支持JPEG或PNG原图'); return save(file.tempFilePath, info.type==='png'?'现场照片.png':'现场照片.jpg', file.size, info.type==='png'?'image/png':'image/jpeg', s) }))
    if (session.snapshot().generation !== s.generation) throw new Error('账号或公司已切换，已保留原文件，请在当前上下文重新拍照')
    return saved
  }
  async function upload(file, kind) {
    const scope = session.snapshot()
    function active() { if (session.snapshot().generation !== scope.generation) throw Object.assign(new Error('公司已切换'), { reason_code: 'CONTEXT_CHANGED' }) }
    const pondMap = kind === 'pond_map', ruleImport = kind === 'alert_rule_import'
    if ((pondMap || ruleImport) && (!scope.userId || !scope.organizationId || file.owner_user_id !== scope.userId || file.owner_organization_id !== scope.organizationId)) throw Object.assign(new Error(ruleImport ? '请在原账号和原公司上传这份预警资料' : '请在原账号和原公司上传这张基地图'), { reason_code: 'CONTEXT_CHANGED' })
    if (pondMap && (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 8 * 1024 * 1024 || !['image/jpeg', 'image/png'].includes(file.mime))) throw new Error('基地图仅支持8MB以内的JPEG或PNG图片')
    if (ruleImport && (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 20_000_000 || file.mime !== 'application/pdf')) throw new Error('预警资料仅支持20MB以内的PDF')
    const data = await new Promise((resolve, reject) => platform.getFileSystemManager().readFile({ filePath: file.local_path, success: r => resolve(r.data), fail: () => reject(new Error('本地原文件不可用，请核对本机资料')) }))
    active()
    if ((pondMap || ruleImport) && (!data || data.byteLength !== file.size)) throw new Error(ruleImport ? '本机PDF大小已变化，请重新选择原文件' : '本机基地图大小已变化，请重新选择原图')
    const digest = sha256(data)
    const ticket = await api.post('/media/upload-tickets', { client_asset_id: file.client_asset_id, purpose: ruleImport ? 'ALERT_RULE_IMPORT' : pondMap ? 'POND_MAP' : kind === 'photo' ? 'PHOTO' : kind === 'counting' ? 'ATTACHMENT' : 'DOCUMENT', content_type: file.mime, byte_size: file.size, sha256: digest })
    active()
    const uploadUrl = ticket.upload_url && ticket.upload_url.startsWith('/') ? getConfig().apiBaseUrl.match(/^https?:\/\/[^/]+/)[0] + ticket.upload_url : ticket.upload_url
    if (!uploadUrl) throw new Error('上传服务未返回私有文件凭证')
    const config = getConfig()
    const expectedOrigin = config.apiBaseUrl.match(/^https?:\/\/[^/]+/)[0]
    const uploadOrigin = uploadUrl.match(/^https?:\/\/[^/]+/)
    if (!uploadOrigin || uploadOrigin[0] !== expectedOrigin) throw new Error('上传票据不属于当前服务，已停止以保护登录会话')
    if (!/^https:\/\//.test(uploadUrl) && !(config.localTest && /^http:\/\/(127\.0\.0\.1|localhost):/.test(uploadUrl))) throw new Error('文件上传地址不安全')
    if ((ticket.upload_method || 'PUT') === 'PUT') {
      active()
      await new Promise((resolve, reject) => platform.request({ url: uploadUrl, method: 'PUT', data, header: { 'Content-Type': file.mime, Authorization: `Bearer ${scope.token}`, ...(ticket.headers || {}) }, success: r => r.statusCode >= 200 && r.statusCode < 300 ? resolve(r) : reject(Object.assign(new Error('文件上传失败，原文件仍在本机'), { status: r.statusCode })), fail: () => reject(Object.assign(new Error('文件上传中断，联网后重试'), { retryable: true })) }))
    } else {
      await new Promise((resolve, reject) => platform.uploadFile({ url: uploadUrl, filePath: file.local_path, name: ticket.field_name || 'file', formData: ticket.form_data || {}, header: ticket.headers || {}, success: r => r.statusCode >= 200 && r.statusCode < 300 ? resolve(r) : reject(new Error('文件上传失败')), fail: reject }))
    }
    active()
    const assetId = ticket.asset_id
    await api.post(`/media/${assetId}/complete`, { client_command_id: file.complete_command_id, sha256: digest })
    active(); return { asset_id: assetId }
  }
  return { save, capture, upload }
}
module.exports = { createFiles }
