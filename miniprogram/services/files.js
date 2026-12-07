const { uuid } = require('./queue')
const { sha256 } = require('./sha256')
const { displayError } = require('./labels')
const { modeOf } = require('./admin-auth')
const { MAX_VIDEO_SECONDS, MAX_VIDEO_BYTES } = require('./koi-fish')
function createFiles(platform, api, session, getConfig) {
  function context(scope, active) {
    const current = session.snapshot()
    if (current.generation !== scope.generation || modeOf(current) !== modeOf(scope) || current.userId !== scope.userId || current.organizationId !== scope.organizationId || current.token !== scope.token || !active()) throw Object.assign(new Error('账号、公司或页面已切换，文件结果已丢弃'), { reason_code: 'CONTEXT_CHANGED' })
  }
  async function download(assetId, { purpose = 'VIEW', scope = session.snapshot(), active = () => true } = {}) {
    context(scope, active)
    if (!scope.userId || !scope.organizationId || !(session.isAuthenticated ? session.isAuthenticated(scope) : scope.token) || typeof assetId !== 'string' || !assetId) throw Object.assign(new Error('请先登录并选择当前公司后重新打开文件'), { reason_code: 'AUTH_REQUIRED' })
    const grant = await api.post('/media/' + encodeURIComponent(assetId) + '/access-url', { purpose })
    context(scope, active)
    const config = getConfig(), base = String(config.apiBaseUrl || '').replace(/\/$/, '')
    const origin = /^https?:\/\/[^/]+/.exec(base)
    const expected = base + '/organizations/' + encodeURIComponent(scope.organizationId) + '/media/' + encodeURIComponent(assetId) + '/download'
    const safeBase = /^https:\/\//.test(base) || config.localTest === true && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(base + '/')
    const url = grant && typeof grant.url === 'string' && grant.url.startsWith('/') && origin ? origin[0] + grant.url : grant && grant.url
    const key = grant && grant.headers && grant.headers['X-Farm-Media-Grant']
    if (!origin || !safeBase || url !== expected || typeof key !== 'string' || /[\r\n\u2028\u2029]/.test(key) || !/^[0-9a-f]{2,4096}\.[0-9a-f]{64}$/.test(key)) throw Object.assign(new Error('文件访问授权不完整或不属于当前公司，已停止下载'), { reason_code: 'MEDIA_ACCESS_INVALID' })
    return new Promise((resolve, reject) => {
      function current() { try { context(scope, active); return true } catch (error) { reject(error); return false } }
      const options = { url, timeout: 60000, header: { ...(session.authHeaders ? session.authHeaders(scope, 'GET') : { Authorization: `Bearer ${scope.token}` }), 'X-Farm-Media-Grant': key }, success: async response => {
        if (!current()) return
        if (response.statusCode === 200 && typeof response.tempFilePath === 'string' && response.tempFilePath.trim()) return resolve(response.tempFilePath)
        let code = ''
        if (response.tempFilePath) {
          try {
            const raw = await new Promise((done, fail) => platform.getFileSystemManager().readFile({ filePath: response.tempFilePath, encoding: 'utf8', success: value => done(value.data), fail }))
            if (typeof raw === 'string' && raw.length <= 8192) { const body = JSON.parse(raw); if (body && body.error && /^[A-Z][A-Z0-9_]{2,63}$/.test(body.error.reason_code || '')) code = body.error.reason_code }
          } catch (_) {}
        }
        if (!current()) return
        const messages = { MEDIA_ACCESS_INVALID: '文件访问授权无效，请重新读取', MEDIA_ACCESS_EXPIRED: '文件访问授权已过期，请重新读取', MEDIA_LINK_RETIRED: '文件访问方式已更新，请重新打开' }
        if (response.statusCode === 200) return reject(new Error('文件下载未完成，请重新读取'))
        try { reject(api.downloadError({ statusCode: response.statusCode, data: { error: { reason_code: code || 'REQUEST_FAILED', message: messages[code] } } }, scope)) } catch (_) { reject(Object.assign(new Error('登录状态暂时无法保存，请重新打开小程序'), { reason_code: 'AUTH_STATE_UNAVAILABLE', status: response.statusCode })) }
      }, fail: () => { if (current()) reject(Object.assign(new Error('文件下载失败，请检查网络后重试'), { reason_code: 'NETWORK_ERROR', retryable: true })) } }
      try { platform.downloadFile(options) } catch (_) { if (current()) reject(new Error('文件下载未启动，请稍后重试')) }
    })
  }
  function saveFailure(error) {
    const message = [error && error.errMsg, error && error.message].filter(value => typeof value === 'string').join('\n')
    const full = /\bENOSPC\b|\bno\s+space(?:\s+left|\s+on\s+(?:the\s+)?device|$)|\b(?:quota|storage\s+limit|maximum\s+size\s+of\s+(?:the\s+)?file\s+storage(?:\s+limit)?)\s+(?:(?:is|has\s+been)\s+)?(?:exceeded|reached|full)\b|\b(?:exceeded|reached)\s+(?:the\s+)?(?:quota|storage\s+limit|maximum\s+size\s+of\s+(?:the\s+)?file\s+storage(?:\s+limit)?)\b/i.test(message)
    const failure = Object.assign(new Error(full ? '本机空间不足，文件尚未保存，请清理空间后重试' : '文件尚未保存在本机，请重试'), { reason_code: full ? 'LOCAL_STORAGE_FULL' : 'LOCAL_FILE_SAVE_FAILED' })
    Object.defineProperty(failure, 'platform_message', { value: message })
    return failure
  }
  function save(path, name, size, mime, frozen = session.snapshot(), intent = null) {
    return new Promise((resolve, reject) => {
      const fail = error => reject(saveFailure(error))
      const file = { owner_auth_mode: modeOf(frozen), owner_user_id: frozen.userId, owner_organization_id: frozen.organizationId, name: name || '现场照片.jpg', size, mime: mime || 'image/jpeg', client_asset_id: uuid(), complete_command_id: uuid() }
      try {
        if (intent) {
          if (!platform.env || !platform.env.USER_DATA_PATH) throw new Error('照片持久保存路径不可用')
          file.local_path = platform.env.USER_DATA_PATH + '/farm-photo-' + file.client_asset_id + (file.mime === 'image/png' ? '.png' : '.jpg')
          file.capture_pending = true; file.device_capture_at = intent.captureAt
          intent.prepare(file)
        }
        platform.getFileSystemManager().saveFile({ tempFilePath: path, ...(intent ? { filePath: file.local_path } : {}), success: r => {
          if (!r || typeof r.savedFilePath !== 'string' || !r.savedFilePath.trim() || intent && r.savedFilePath !== file.local_path) { fail(r); return }
          file.local_path = r.savedFilePath; delete file.capture_pending
          let registrationError = null
          if (intent) { try { intent.saved(file) } catch (error) { registrationError = error } }
          if (session.snapshot().generation !== frozen.generation || registrationError) {
            const error = Object.assign(new Error(registrationError ? '原件已保存，登记结果待核对，请查看待同步记录' : '账号或公司已切换，原件保留在原账号和原公司'), { reason_code: registrationError ? 'LOCAL_PHOTO_REGISTRATION_UNCERTAIN' : 'CONTEXT_CHANGED' })
            Object.defineProperties(error, { savedFiles: { value: [file] }, failedCount: { value: 0 } }); reject(error); return
          }
          resolve(file)
        }, fail })
      } catch (error) { fail(error) }
    })
  }
  function imageInfo(src) { return new Promise((resolve, reject) => platform.getImageInfo({ src, success: info => resolve(info || {}), fail: reject })) }
  const MAX_CANVAS_PIXELS = 4096 * 4096, MAX_PNG_BYTES = 20000000, CONVERT_TIMEOUT_MS = 30000
  // 手机接口万一不回调：超时按失败处理，免得选图一直卡在“选择中”
  function within(ms, label, start) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(label + '超时')), ms)
      start(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
    })
  }
  // 画布按原尺寸重画、导出 JPEG。2026-12-06 真机诊断：微信认不出格式（unknown）的图片，画布能读、能导出标准 JPEG。
  async function viaCanvas(src) {
    const canvas = platform.createOffscreenCanvas({ type: '2d', width: 1, height: 1 })
    const img = canvas.createImage()
    try {
      await within(15000, '画布读图', (resolve, reject) => { img.onload = () => resolve(); img.onerror = error => reject(error || new Error('画布读图失败')); img.src = src })
      if (!(img.width > 0 && img.height > 0) || img.width * img.height > MAX_CANVAS_PIXELS) throw new Error('图片尺寸不适合画布转换')
      canvas.width = img.width; canvas.height = img.height
      canvas.getContext('2d').drawImage(img, 0, 0, img.width, img.height)
      const out = await within(CONVERT_TIMEOUT_MS, '画布导出', (resolve, reject) => platform.canvasToTempFilePath({ canvas, fileType: 'jpg', quality: 0.95, success: resolve, fail: reject }))
      return out && out.tempFilePath
    } finally {
      // 逐张处理也要及时放掉画布和解码后的图片占的内存
      img.onload = null; img.onerror = null
      try { img.src = '' } catch (_) {}
      canvas.width = 0; canvas.height = 0
    }
  }
  // 微信自带压缩：不给宽高 = 不缩小；真机上对认不出格式的图片会转出 PNG。
  function viaCompress(src) { return within(CONVERT_TIMEOUT_MS, '照片转换', (resolve, reject) => platform.compressImage({ src, quality: 95, success: r => resolve(r && r.tempFilePath), fail: reject })) }
  async function converted(path, allowPng) {
    if (!path) throw new Error('没有拿到转换结果')
    const type = (await imageInfo(path)).type, png = type === 'png'
    if (!['jpeg', 'jpg'].includes(type) && !(allowPng && png)) throw new Error('转换结果格式是 ' + type)
    const size = await new Promise((resolve, reject) => platform.getFileSystemManager().getFileInfo({ filePath: path, success: r => resolve(r && r.size), fail: reject }))
    if (!Number.isSafeInteger(size) || size <= 0) throw new Error('读不到转换后的文件大小')
    // PNG 不压缩，原尺寸大照片转出来可能几十 MB：超过 20MB 不收（各处上传上限都不超过 20MB）
    if (png && size > MAX_PNG_BYTES) throw new Error('转出的 PNG 超过 20MB')
    return { path, size, png }
  }
  // 只收 JPEG / PNG。其他格式（HEIC、微信认不出的 WebP 等）在手机上按原尺寸转：
  // 先画布导出 JPEG；带旋转方向（画布不一定按方向摆正）、太大或画布不行时，再用微信自带压缩（JPEG / PNG 都收）。都不行才报错，不保存。
  async function jpegOrPng(file) {
    const original = await imageInfo(file.tempFilePath)
    if (['jpeg', 'jpg', 'png'].includes(original.type)) return { path: file.tempFilePath, size: file.size, png: original.type === 'png' }
    const canvasFits = typeof platform.createOffscreenCanvas === 'function' && typeof platform.canvasToTempFilePath === 'function'
      && (!original.orientation || original.orientation === 'up') && !(original.width * original.height > MAX_CANVAS_PIXELS)
    const attempts = (canvasFits ? [async () => converted(await viaCanvas(file.tempFilePath), false)] : []).concat(async () => converted(await viaCompress(file.tempFilePath), true))
    const reasons = []
    for (const attempt of attempts) {
      try { return await attempt() } catch (error) { reasons.push(String(error && (error.errMsg || error.message) || error && error.type || '失败')) }
    }
    const failure = new Error('这张照片的格式手机没能转成 JPG，请换一张，或在手机相机设置里把照片格式改成 JPG（兼容性优先）后重拍')
    Object.defineProperty(failure, 'platform_message', { value: 'type=' + original.type + ' ' + reasons.join(' | ') })
    throw failure
  }
  // options.original === true：多张也强制原图（识别照片用）；单张一律原图。
  async function capture(sourceType = ['camera', 'album'], mediaType = ['image'], count = 9, intent = null, options = {}) {
    const s = session.snapshot()
    if (!s.userId || !s.organizationId) throw new Error('请先登录并选择当前公司')
    if (!Number.isInteger(count) || count < 1 || count > 9) throw new Error('请选择1至9张图片')
    const result = await new Promise((resolve, reject) => platform.chooseMedia({ count, mediaType, sourceType, ...(count === 1 || options && options.original === true ? { sizeType: ['original'] } : {}), success: result => resolve({ ...result, deviceCaptureAt: sourceType.length === 1 && sourceType[0] === 'camera' ? new Date().toISOString() : null }), fail: reject }))
    // 一张一张处理：HEIC 转 JPEG 要整张解码，最多 9 张原图同时转容易把手机内存撑爆。某张失败不影响其他张。
    const settled = []
    for (const file of result.tempFiles) {
      try { const image = await jpegOrPng(file); settled.push({ file: await save(image.path, image.png?'现场照片.png':'现场照片.jpg', image.size, image.png?'image/png':'image/jpeg', s, intent ? { ...intent, captureAt: result.deviceCaptureAt } : null) }) } catch (error) { settled.push({ error }) }
    }
    const saved = settled.flatMap(row => row.file ? [row.file] : row.error && row.error.savedFiles || []).map(file => ({ ...file, device_capture_at: result.deviceCaptureAt })), failed = settled.filter(row => row.error && !(row.error.savedFiles || []).length)
    const changed = session.snapshot().generation !== s.generation
    if (changed || failed.length) {
      const first = failed[0] && failed[0].error, error = Object.assign(new Error(changed ? '账号或公司已切换，原件保留在原账号和原公司' : displayError(first, '文件尚未保存，请重试')), { reason_code: changed ? 'CONTEXT_CHANGED' : first && first.reason_code || 'LOCAL_FILE_SAVE_FAILED' })
      Object.defineProperties(error, { savedFiles: { value: saved }, failedCount: { value: failed.length } })
      if (first && first.platform_message) Object.defineProperty(error, 'platform_message', { value: first.platform_message })
      throw error
    }
    return saved
  }
  // 鱼的视频：选一段 30 秒内的视频 → 尽量压缩 → 不超过 20MB → 视频和封面分别存到本机。
  async function captureVideo(sourceType = ['camera', 'album']) {
    const s = session.snapshot()
    if (!s.userId || !s.organizationId) throw new Error('请先登录并选择当前公司')
    const fs = platform.getFileSystemManager()
    const sizeOf = filePath => new Promise((resolve, reject) => fs.getFileInfo({ filePath, success: r => resolve(r.size), fail: reject }))
    const picked = await new Promise((resolve, reject) => platform.chooseMedia({ count: 1, mediaType: ['video'], sourceType, maxDuration: MAX_VIDEO_SECONDS, camera: 'back', success: resolve, fail: reject }))
    const deviceCaptureAt = sourceType.length === 1 && sourceType[0] === 'camera' ? new Date().toISOString() : null
    const raw = picked && picked.tempFiles && picked.tempFiles[0]
    if (!raw || !raw.tempFilePath) throw new Error('没有拿到视频，请重选')
    const duration = Number(raw.duration)
    // 时长读不到（缺失、非数字或几乎为 0）时不保存，免得登记一段时长为 0 的视频。
    if (!Number.isFinite(duration) || duration < 0.1) throw new Error('读取不到视频时长，请重选')
    // 留 0.5 秒误差：相机录满 30 秒时报的时长可能略多一点。
    if (duration > MAX_VIDEO_SECONDS + 0.5) throw new Error('视频超过 30 秒，请剪短后再选')
    let path = raw.tempFilePath, size = raw.size
    try {
      // 压缩失败（含开发者工具不支持 compressVideo）时用原视频。
      const small = await new Promise((resolve, reject) => platform.compressVideo({ src: raw.tempFilePath, quality: 'medium', success: resolve, fail: reject }))
      if (small && small.tempFilePath) { path = small.tempFilePath; size = await sizeOf(small.tempFilePath) }
    } catch (_) { path = raw.tempFilePath; size = raw.size }
    if (!Number.isSafeInteger(size) || size <= 0) size = await sizeOf(path)
    if (size > MAX_VIDEO_BYTES) throw new Error('视频超过 20MB，请换一段')
    if (!raw.thumbTempFilePath) throw new Error('没有拿到视频封面，请重选')
    const coverSize = await sizeOf(raw.thumbTempFilePath)
    // 封面格式和照片一样按 getImageInfo 判断：只收 JPEG / PNG。
    const coverInfo = await new Promise(resolve => platform.getImageInfo({ src: raw.thumbTempFilePath, success: resolve, fail: () => resolve(null) }))
    const coverType = coverInfo && coverInfo.type
    if (!['jpeg', 'jpg', 'png'].includes(coverType)) throw new Error('视频封面格式不支持，请重选')
    const coverPng = coverType === 'png'
    if (session.snapshot().generation !== s.generation) throw Object.assign(new Error('账号或公司已切换，请重新选择视频'), { reason_code: 'CONTEXT_CHANGED' })
    // 和 capture 一样按开始时的账号和公司保存；中途切换时把已存下的文件挂在错误上交给页面处理。
    const savedFiles = []
    try {
      const video = await save(path, '鱼的视频.mp4', size, 'video/mp4', s); savedFiles.push(video)
      const cover = await save(raw.thumbTempFilePath, coverPng ? '视频封面.png' : '视频封面.jpg', coverSize, coverPng ? 'image/png' : 'image/jpeg', s); savedFiles.push(cover)
      if (session.snapshot().generation !== s.generation) throw Object.assign(new Error('账号或公司已切换，原件保留在原账号和原公司'), { reason_code: 'CONTEXT_CHANGED' })
      return { video: { ...video, device_capture_at: deviceCaptureAt }, cover: { ...cover, device_capture_at: deviceCaptureAt }, duration, device_capture_at: deviceCaptureAt }
    } catch (error) {
      const kept = savedFiles.concat(error && error.savedFiles || [])
      const failure = Object.assign(new Error(displayError(error, '文件尚未保存，请重试')), { reason_code: error && error.reason_code || 'LOCAL_FILE_SAVE_FAILED' })
      Object.defineProperty(failure, 'savedFiles', { value: kept })
      throw failure
    }
  }
  async function upload(file, kind, options = {}) {
    const scope = session.snapshot()
    function active() { const current = session.snapshot(); if (current.generation !== scope.generation || kind === 'lab_report' && (current.userId !== scope.userId || current.organizationId !== scope.organizationId || current.token !== scope.token || typeof options.active === 'function' && !options.active())) throw Object.assign(new Error(kind === 'lab_report' ? '账号或公司已切换' : '公司已切换'), { reason_code: 'CONTEXT_CHANGED' }) }
    if (session.companyReady && !session.companyReady(scope)) throw Object.assign(new Error('公司权限尚未在线核对，请重新选择公司'), { reason_code: 'AUTH_REQUIRED' })
    if ((file.owner_user_id && file.owner_user_id !== scope.userId) || (file.owner_organization_id && file.owner_organization_id !== scope.organizationId)) throw Object.assign(new Error('文件属于其他账号或公司，原件仍保留'), { reason_code: 'CONTEXT_CHANGED' })
    const pondMap = kind === 'pond_map', ruleImport = kind === 'alert_rule_import', labReport = kind === 'lab_report', kbRecognition = kind === 'kb_recognition'
    if (modeOf({ authMode: file.owner_auth_mode }) !== modeOf(scope)) throw Object.assign(new Error('文件属于其他登录身份，原件仍保留在原账号'), { reason_code: 'CONTEXT_CHANGED' })
    if ((pondMap || ruleImport || labReport || kbRecognition) && (!scope.userId || !scope.organizationId || file.owner_user_id !== scope.userId || file.owner_organization_id !== scope.organizationId)) throw Object.assign(new Error(labReport ? '请在原账号和原公司上传这份检测资料' : ruleImport ? '请在原账号和原公司上传这份预警资料' : kbRecognition ? '请在原账号和原公司上传这张识别照片' : '请在原账号和原公司上传这张基地图'), { reason_code: 'CONTEXT_CHANGED' })
    if (pondMap && (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 8 * 1024 * 1024 || !['image/jpeg', 'image/png'].includes(file.mime))) throw new Error('基地图仅支持8MB以内的JPEG或PNG图片')
    // 识别照片：原图，1～20000000 字节，只收 JPEG / PNG
    if (kbRecognition && (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 20_000_000 || !['image/jpeg', 'image/png'].includes(file.mime))) throw new Error('识别照片仅支持20MB以内的JPEG或PNG原图')
    if (ruleImport && (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 20_000_000 || file.mime !== 'application/pdf')) throw new Error('预警资料仅支持20MB以内的PDF')
    if (labReport && (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 20_000_000 || !['application/pdf', 'image/jpeg', 'image/png'].includes(file.mime))) throw new Error('检测资料仅支持20MB以内的PDF、JPEG或PNG原件')
    const data = await new Promise((resolve, reject) => platform.getFileSystemManager().readFile({ filePath: file.local_path, success: r => resolve(r.data), fail: () => reject(new Error('本地原文件不可用，请核对本机资料')) }))
    active()
    if ((pondMap || ruleImport || labReport || kbRecognition) && (!data || data.byteLength !== file.size)) throw new Error(labReport ? '本机检测原件大小已变化，请重新选择' : ruleImport ? '本机PDF大小已变化，请重新选择原文件' : kbRecognition ? '本机识别照片大小已变化，请重新选择原图' : '本机基地图大小已变化，请重新选择原图')
    const digest = sha256(data)
    const fingerprint = { owner_auth_mode: modeOf(scope), owner_user_id: scope.userId, owner_organization_id: scope.organizationId, client_asset_id: file.client_asset_id, complete_command_id: file.complete_command_id, content_type: file.mime, byte_size: file.size, sha256: digest }
    if (labReport && options.fingerprint && Object.keys(fingerprint).some(key => (key === 'owner_auth_mode' ? modeOf({ authMode: options.fingerprint[key] }) : options.fingerprint[key]) !== fingerprint[key])) throw new Error('本机检测原件或原上传身份已变化，已停止继续；原请求仍保留')
    if (labReport && options.recoverOnly !== true && typeof options.onStart === 'function') { options.onStart(fingerprint); active() }
    let completion = null
    if (labReport && (options.recoverOnly === true || options.resume === true)) {
      try { completion = await api.get('/sync/receipts/' + encodeURIComponent(file.complete_command_id)); active() }
      catch (error) { active(); if (error.status !== 404 || options.resume === true && error.reason_code !== 'RESOURCE_NOT_FOUND') throw error }
      if (completion && (completion.upload_state !== 'VERIFIED' || completion.sha256 !== digest || completion.byte_size !== file.size)) throw new Error('检测原件完成回执不匹配，原上传仍保留，请联系负责人核对')
    }
    const ticket = await api.post('/media/upload-tickets', { client_asset_id: file.client_asset_id, purpose: labReport ? 'LAB_REPORT' : kbRecognition ? 'KB_RECOGNITION' : ruleImport ? 'ALERT_RULE_IMPORT' : pondMap ? 'POND_MAP' : kind === 'photo' ? 'PHOTO' : kind === 'counting' ? 'ATTACHMENT' : 'DOCUMENT', content_type: file.mime, byte_size: file.size, sha256: digest })
    active()
    if (modeOf(scope) === 'IAM_COOKIE' && (!ticket || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ticket.asset_id || ''))) throw new Error('文件票据未返回合法资源编号，已停止上传')
    if (labReport) {
      if (!ticket || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ticket.asset_id || '') || ticket.client_asset_id !== file.client_asset_id || ticket.uploaded_by !== scope.userId || ticket.organization_id !== scope.organizationId || ticket.content_type !== file.mime || ticket.byte_size !== file.size || ticket.sha256 !== digest) throw new Error('检测原件票据未确认归属及原始字节，请继续核对原上传')
      if (completion && completion.asset_id !== ticket.asset_id) throw new Error('检测原件票据与原完成回执不一致，请核对原上传')
      if (ticket.upload_state === 'VERIFIED') return { asset_id: ticket.asset_id }
      if (options.recoverOnly === true && options.resume !== true) throw new Error('原上传结果尚未确认，原件仍在本机；请稍后核对，不会重复上传')
      if (options.resume === true && options.recoverOnly === true && !options.fingerprint) throw new Error('原上传缺少已冻结的文件校验值，不能确认原字节；请保留原件交负责人核对')
      if (!['PENDING', 'UPLOADED'].includes(ticket.upload_state)) throw new Error('检测原件上传状态尚未确认，请继续原请求')
    }
    const uploadUrl = ticket.upload_url && ticket.upload_url.startsWith('/') ? getConfig().apiBaseUrl.match(/^https?:\/\/[^/]+/)[0] + ticket.upload_url : ticket.upload_url
    if (!uploadUrl) throw new Error('上传服务未返回私有文件凭证')
    const config = getConfig()
    const expectedOrigin = config.apiBaseUrl.match(/^https?:\/\/[^/]+/)[0]
    const uploadOrigin = uploadUrl.match(/^https?:\/\/[^/]+/)
    if (!uploadOrigin || uploadOrigin[0] !== expectedOrigin) throw new Error('上传票据不属于当前服务，已停止以保护登录会话')
    if (modeOf(scope) === 'IAM_COOKIE' && uploadUrl !== String(config.apiBaseUrl).replace(/\/$/, '') + '/organizations/' + encodeURIComponent(scope.organizationId) + '/media/' + encodeURIComponent(ticket.asset_id) + '/content') throw new Error('上传凭证不属于当前文件，已停止以保护管理员会话')
    if (labReport && (uploadUrl !== String(config.apiBaseUrl).replace(/\/$/, '') + '/organizations/' + encodeURIComponent(scope.organizationId) + '/media/' + encodeURIComponent(ticket.asset_id) + '/content' || (ticket.upload_method || 'PUT') !== 'PUT')) throw new Error('检测原件上传凭证不属于当前文件，已停止上传')
    if (!/^https:\/\//.test(uploadUrl) && !(config.localTest && /^http:\/\/(127\.0\.0\.1|localhost):/.test(uploadUrl))) throw new Error('文件上传地址不安全')
    const extraHeaders = {}
    for (const [name, value] of Object.entries(ticket.headers || {})) {
      if (/^(authorization|cookie|x-csrf-token|origin|referer|host|content-type)$/i.test(name)) continue
      if (!/^[A-Za-z0-9-]+$/.test(name) || typeof value !== 'string' || /[\r\n\u2028\u2029]/.test(value)) throw new Error('文件票据请求头无效')
      extraHeaders[name] = value
    }
    const transportHeaders = method => ({ ...extraHeaders, ...(session.authHeaders ? session.authHeaders(scope, method) : { Authorization: `Bearer ${scope.token}` }) })
    function transferError(response) { if (api.downloadError) return api.downloadError(response, scope); return Object.assign(new Error('文件上传失败，原文件仍在本机'), { status: response.statusCode }) }
    if (ticket.upload_state !== 'VERIFIED' && (ticket.upload_method || 'PUT') === 'PUT') {
      active()
      await new Promise((resolve, reject) => platform.request({ url: uploadUrl, method: 'PUT', data, header: { 'Content-Type': file.mime, ...transportHeaders('PUT') }, success: r => { try { active(); r.statusCode >= 200 && r.statusCode < 300 ? resolve(r) : reject(transferError(r)) } catch (error) { reject(error) } }, fail: () => reject(Object.assign(new Error('文件上传中断，联网后重试'), { retryable: true })) }))
    } else if (ticket.upload_state !== 'VERIFIED') {
      await new Promise((resolve, reject) => platform.uploadFile({ url: uploadUrl, filePath: file.local_path, name: ticket.field_name || 'file', formData: ticket.form_data || {}, header: transportHeaders('POST'), success: r => { try { active(); r.statusCode >= 200 && r.statusCode < 300 ? resolve(r) : reject(transferError(r)) } catch (error) { reject(error) } }, fail: reject }))
    }
    active()
    const assetId = ticket.asset_id
    if (labReport) {
      let completed
      try { completed = await api.post(`/media/${assetId}/complete`, { client_command_id: file.complete_command_id, sha256: digest }) }
      catch (error) { active(); if ((options.recoverOnly !== true || options.resume === true) && error.status === 422 && error.reason_code === 'VALIDATION_FAILED') Object.defineProperty(error, 'labUploadRejected', { value: { asset_id: assetId, sha256: digest, byte_size: file.size, content_type: file.mime, client_asset_id: file.client_asset_id, complete_command_id: file.complete_command_id } }); throw error }
      active()
      if (!completed || completed.asset_id !== assetId || completed.upload_state !== 'VERIFIED' || completed.sha256 !== digest || completed.byte_size !== file.size) throw new Error('检测原件完成回执尚未确认，请继续原请求')
    } else await api.post(`/media/${assetId}/complete`, { client_command_id: file.complete_command_id, sha256: digest })
    active(); return { asset_id: assetId }
  }
  return { save, capture, captureVideo, upload, download }
}
module.exports = { createFiles }
