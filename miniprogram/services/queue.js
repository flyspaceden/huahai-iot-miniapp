const { modeOf } = require('./admin-auth')
const STATES = { LOCAL_ONLY: '仅保存在本机', WAITING_DEPENDENCY: '等待前序记录或文件', UPLOADING: '正在上传文件', SUBMITTING: '正在登记', SYNCED: '已同步', RETRYABLE_ERROR: '可重试', NEEDS_ATTENTION: '需要核对' }
function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const n = Math.floor(Math.random() * 16); return (c === 'x' ? n : (n & 3) | 8).toString(16) })
}
function createQueue(platform, session, api, uploadFile) {
  let running = null
  const listeners = new Set()
  const preparing = new Set(), preparationKey = (scope, id) => `${modeOf(scope)}:${scope.userId}:${scope.organizationId}:${id}`
  const sameScope = (a, b) => modeOf(a) === modeOf(b) && a.userId === b.userId && a.organizationId === b.organizationId && a.generation === b.generation
  const correctionResource = item => /^\/records\/([^/?#]+)\/corrections(?:\?[^#]*)?$/.exec(item.path)
  function confirmResult(result, item) {
    const correction = correctionResource(item)
    let invalid = !result || typeof result !== 'object' || Array.isArray(result) || !Object.keys(result).length
    if (!invalid && correction) invalid = result.record_id !== correction[1]
      || !Number.isSafeInteger(item.payload.expected_version) || item.payload.expected_version < 1
      || !Number.isSafeInteger(result.revision) || result.revision !== item.payload.expected_version + 1
      || typeof result.revision_id !== 'string' || !result.revision_id.trim()
      || Object.prototype.hasOwnProperty.call(result, 'records')
    if (invalid) throw Object.assign(new Error('保存回执不完整或不匹配，结果尚未确认；原操作已保留，请继续核对'), { reason_code: 'SYNC_RESULT_UNCONFIRMED', retryable: true })
  }
  function confirmPhoto(result) {
    if (!result || ['record_id', 'revision_id', 'photo_id'].some(key => typeof result[key] !== 'string' || !result[key].trim()) || !Number.isSafeInteger(result.revision) || result.revision < 1 || !Number.isSafeInteger(result.assignment_version) || result.assignment_version < 1 || !['UNASSIGNED', 'UNIT_ONLY', 'UNIT_CYCLE'].includes(result.assignment_state)) throw Object.assign(new Error('照片保存回执不完整，结果尚未确认；原件和原操作已保留，请继续核对'), { reason_code: 'PHOTO_RESULT_UNCONFIRMED', retryable: true })
  }
  const registrationKey = scope => session.key('photo-registration:v1', scope)
  const registrationPath = scope => platform.env && platform.env.USER_DATA_PATH ? platform.env.USER_DATA_PATH + '/' + encodeURIComponent(registrationKey(scope)) + '.json' : null
  function stored(scope) { const rows = session.load('queue:v1', [], scope); if (!Array.isArray(rows) || rows.some(row => modeOf(row) !== modeOf(scope))) throw new Error('本机队列属于其他登录身份，原记录保留'); return rows }
  function registrations(scope) {
    const rows = platform.getStorageSync(registrationKey(scope)) || [], path = registrationPath(scope)
    let disk = []
    if (path) {
      let content = '[]'
      try { content = platform.getFileSystemManager().readFileSync(path, 'utf8') }
      catch (error) {
        const errno = error && error.errno, legacyCode = error && error.errCode
        // 官方同步接口只附errno；旧版通用errno仍须由明确缺失文字佐证。
        const nativeCode = Number.isInteger(errno) && errno >= 1300000, code = nativeCode ? errno : legacyCode
        const conflict = nativeCode && legacyCode !== undefined && legacyCode !== errno || errno !== undefined && !Number.isInteger(errno)
        const message = String(error && (error.errMsg || error.message) || '').trim()
        const missing = !conflict && (code === 1300002 || code === undefined && (
          error && error.code === 'ENOENT'
          || /^(?:(?:readFileSync:fail\s+)?ENOENT\b|(?:readFileSync:fail\s+)?no such file(?: or directory)?(?:$|,\s*open\s|\s+(?:["']|(?:wxfile|https?|file):\/\/|\/))|readFileSync:fail\s+(?:(?:wxfile|https?|file):\/\/|\/)\S+ (?:not exist|not found)$)/i.test(message)
        ))
        if (!missing) throw new Error('本机照片恢复记录尚未完整读取，请保留原件后重试')
      }
      try { disk = JSON.parse(content) }
      catch (_) { throw new Error('本机照片恢复记录尚未完整读取，请保留原件后重试') }
    }
    if (![rows, disk].every(Array.isArray) || rows.concat(disk).some(row => !row || modeOf(row) !== modeOf(scope) || row.kind !== 'photo' || row.path !== '/photos' || typeof row.id !== 'string' || row.user_id !== scope.userId || row.organization_id !== scope.organizationId || !row.files || !row.files.length)) throw new Error('本机照片恢复记录归属不完整，请核对原账号和公司')
    return rows.concat(disk.filter(row => !rows.some(item => item.id === row.id)))
  }
  function savedPhoto(row) {
    if (!row.files || !row.files.some(file => file.capture_pending)) return row
    try {
      for (const file of row.files) {
        const stat = platform.getFileSystemManager().statSync(file.local_path)
        if (!stat.isFile() || stat.size !== file.size) throw new Error('incomplete')
      }
      return { ...row, state: 'LOCAL_ONLY', error: '', files: row.files.map(file => { const saved = { ...file }; delete saved.capture_pending; return saved }) }
    } catch (_) {
      return { ...row, state: 'NEEDS_ATTENTION', reason_code: 'LOCAL_PHOTO_COPY_INCOMPLETE', error: '原件尚未完成本机保存，不能补传；请核对原照片。' }
    }
  }
  function list(scope = session.snapshot()) {
    if (!scope.userId || !scope.organizationId) return []
    const items = stored(scope)
    return items.concat(registrations(scope).filter(row => !items.some(item => item.id === row.id))).map(savedPhoto)
  }
  function stagePhotos(plans, scope) {
    if (!plans.length) return
    const previous = registrations(scope), items = stored(scope)
    if (previous.some(row => !items.some(item => item.id === row.id) && !plans.some(plan => plan.commandId === row.id))) throw new Error('请先恢复原批照片，不能覆盖待恢复记录')
    const rows = plans.map(plan => (previous.some(row => row.id === plan.commandId) ? { ...previous.find(row => row.id === plan.commandId), files: [plan.file] } : null) || ({ id: plan.commandId, auth_mode: modeOf(scope), user_id: scope.userId, organization_id: scope.organizationId, kind: 'photo', path: '/photos', payload: { ...plan.payload }, files: [plan.file], dependencies: [], sourceBindings: [], requiredAttachments: false, state: 'LOCAL_ONLY', created_at: new Date().toISOString(), error: '', result: null }))
    if (rows.some(row => row.files.some(file => modeOf({authMode:file.owner_auth_mode}) !== modeOf(scope) || file.owner_user_id !== scope.userId || file.owner_organization_id !== scope.organizationId))) throw new Error('原照片不属于此账号和公司')
    for (const row of rows) preparing.add(preparationKey(scope, row.id))
    // 独立恢复记录先落盘，队列KV写失败也能按原ID恢复整批。
    try { platform.setStorageSync(registrationKey(scope), rows) }
    catch (_) {
      const path = registrationPath(scope)
      if (!path) throw new Error('照片恢复记录未保存，请恢复本机空间后重试')
      try { platform.getFileSystemManager().writeFileSync(path, JSON.stringify(rows), 'utf8') }
      catch (_) { throw new Error('照片恢复记录未保存，请恢复本机空间后重试') }
    }
  }
  function recoverPhotos(scope = session.snapshot()) {
    if (!scope.userId || !scope.organizationId) return []
    const items = stored(scope), recovered = registrations(scope).filter(row => !items.some(item => item.id === row.id))
    if (recovered.length) write(items.concat(recovered.map(savedPhoto)), scope)
    return recovered.map(savedPhoto)
  }
  function subscribe(listener) {
    const {authMode,userId,organizationId,generation}=session.snapshot(),entry={scope:{authMode,userId,organizationId,generation},listener}
    listeners.add(entry);return ()=>listeners.delete(entry)
  }
  function write(items, scope = session.snapshot()) {
    session.save('queue:v1', items, scope)
    const recovery = registrations(scope)
    if (recovery.length && recovery.every(row => items.some(item => item.id === row.id))) {
      // 仅清理已完整写入队列的恢复日志，原件不在此删除。
      try { platform.setStorageSync(registrationKey(scope), null) } catch (_) {}
      const path = registrationPath(scope)
      if (path) { try { platform.getFileSystemManager().unlinkSync(path) } catch (_) {} }
    }
    for(const entry of [...listeners])if(listeners.has(entry)&&sameScope(entry.scope,scope)&&sameScope(session.snapshot(),scope)){
      // 显示监听失败不能改变已保存的命令或阻断同步。
      try{entry.listener()}catch(_){}
    }
  }
  function add({ path, payload, files = [], dependencies = [], sourceBindings = [], kind = 'record', requiredAttachments = false, frozen = null, commandId = uuid(), prepare = false }) {
    const current = session.snapshot(), s = frozen || current
    if (!s.userId || !s.organizationId) throw new Error('首次登录及公司确认需联网完成')
    if (!sameScope(s, current) && (kind !== 'photo' || path !== '/photos' || !files.length || files.some(file => modeOf({authMode:file.owner_auth_mode}) !== modeOf(s) || file.owner_user_id !== s.userId || file.owner_organization_id !== s.organizationId))) throw new Error('账号或公司已切换，不能把原现场资料归入新公司')
    if (files.some(file => modeOf({authMode:file.owner_auth_mode}) !== modeOf(s) || (file.owner_user_id && file.owner_user_id !== s.userId) || (file.owner_organization_id && file.owner_organization_id !== s.organizationId))) throw new Error('文件属于其他账号或公司，不能提交')
    const items = stored(s)
    const item = { id: commandId, auth_mode: modeOf(s), user_id: s.userId, organization_id: s.organizationId, path, payload: { ...payload }, files, dependencies: Array.from(new Set(dependencies.concat(sourceBindings.map(x => x.command_id)))), sourceBindings, kind, requiredAttachments, state: 'LOCAL_ONLY', created_at: new Date().toISOString(), error: '', result: null }
    if (kind !== 'photo' && kind !== 'document' && kind !== 'counting') item.payload.client_command_id = commandId
    if (items.some(x => x.id === commandId)) throw new Error('命令ID已存在，请重试原记录')
    items.push(item)
    if (prepare) preparing.add(preparationKey(s, item.id))
    write(items, s); return item
  }
  // 从队列里删掉一条本地记录（目前只给同步页删除上传失败的鱼视频用，调用方负责删本机文件）。
  function remove(id, scope = session.snapshot()) { const items = list(scope); const index = items.findIndex(x => x.id === id); if (index < 0) throw new Error('当前公司中没有这条本地记录'); items.splice(index, 1); write(items, scope) }
  function update(id, change, scope = session.snapshot()) { const items = list(scope); const item = items.find(x => x.id === id); if (!item) throw new Error('当前公司中没有这条本地记录'); Object.assign(item, change); write(items, scope) }
  function finishPreparation(id, location, scope) {
    try {
      if (location) {
        const item = list(scope).find(row => row.id === id)
        if (!item || item.kind !== 'photo' || item.attempted || item.state !== 'LOCAL_ONLY') throw new Error('原照片已开始同步，位置未覆盖，请核对原记录')
        update(id, { payload: { ...item.payload, ...location } }, scope)
      }
    } finally {
      preparing.delete(preparationKey(scope, id))
    }
  }
  async function synchronize() {
    const scope = session.snapshot()
    if (!scope.userId || !scope.organizationId || session.companyReady && !session.companyReady(scope)) return
    if (running && running.generation === scope.generation) return running.promise
    function active() { if (session.snapshot().generation !== scope.generation) throw Object.assign(new Error('上下文已切换'), { reason_code: 'CONTEXT_CHANGED' }) }
    const promise = (async () => {
      const source = list()
      for (const original of source) {
        active()
        const item = list().find(x => x.id === original.id)
        if (item.state === 'SYNCED' || item.state === 'NEEDS_ATTENTION' || preparing.has(preparationKey(scope, item.id))) continue
        if (item.dependencies.some(id => list().some(x => x.id === id && x.state === 'NEEDS_ATTENTION'))) { update(item.id, {state:'NEEDS_ATTENTION',reason_code:'DEPENDENCY_NEEDS_ATTENTION',error:'前序记录需要核对，已保留本条草稿；请先核对原回执，再重试。'}); continue }
        if (item.dependencies.some(id => !list().some(x => x.id === id && x.state === 'SYNCED'))) { update(item.id, { state: 'WAITING_DEPENDENCY' }); continue }
        try {
          if (!item.attempted && (item.sourceBindings || []).length) {
            const payload = JSON.parse(JSON.stringify(item.payload))
            for (const binding of item.sourceBindings) {
              const upstream = list().find(x => x.id === binding.command_id), receipt = upstream && upstream.result
              const result = binding.kind === 'ISSUE' ? {line: receipt && receipt.line_ids && receipt.line_ids[binding.position], revision: receipt && receipt.revision_id} : binding.kind === 'ALLOCATION' ? {line: receipt && receipt.records && receipt.records[binding.position] && receipt.records[binding.position].record_id, revision: receipt && receipt.records && receipt.records[binding.position] && receipt.records[binding.position].revision_id} : {}
              if (!result.line || !result.revision) throw Object.assign(new Error('前序回执缺少真实来源版本，请核对，未提交下游记录'), {reason_code:'DEPENDENCY_RECEIPT_INVALID'})
              for (const [path, value] of [[binding.line_path,result.line],[binding.revision_path,result.revision]]) { const parts = path.split('.'); let target = payload; for (const key of parts.slice(0,-1)) { if (!target[key] || typeof target[key] !== 'object') throw new Error('离线来源绑定位置无效'); target = target[key] } target[parts[parts.length-1]] = value }
            }
            item.payload = payload; update(item.id, {payload})
          }
          // 服务超时后先查原回执，避免文件重传和重复创建事实。
          let receipt
          if ((['record', 'photo'].includes(item.kind) || correctionResource(item)) && item.attempted) {
            try { receipt = await api.get(`/sync/receipts/${item.id}`); active(); confirmResult(receipt, item); if (item.kind === 'photo') confirmPhoto(receipt) } catch (e) { if (e.status !== 404) throw e }
            active()
          }
          if (item.kind === 'photo' && receipt) { update(item.id, { state: 'SYNCED', result: receipt, error: '' }); continue }
          const assetIds = []
          const deferAttachments = item.kind === 'record' && item.files.length > 0 && !item.requiredAttachments && item.path === '/production/events'
          for (let index = 0; index < (deferAttachments ? 0 : item.files.length); index++) {
            active(); update(item.id, { state: 'UPLOADING' })
            const file = item.files[index]
            const asset = file.asset_id ? file : await uploadFile(file, item.kind)
            active(); assetIds.push(asset.asset_id || asset.id); item.files[index] = { ...file, ...asset }; update(item.id, { files: item.files })
          }
          active(); update(item.id, { state: 'SUBMITTING', attempted: true })
          let payload = { ...item.payload }
          if (item.kind === 'photo') payload = { ...payload, asset_id: assetIds[0], client_command_id: item.id }
          else if (item.kind === 'document') payload = { ...payload, asset_ids: assetIds, client_job_id: item.id }
          else if (item.kind === 'counting') payload = { ...payload, asset_id: assetIds[0], client_job_id: item.id }
          else if (item.kind === 'attachment') payload.append_asset_ids = assetIds
          else if (assetIds.length) payload.attachments = assetIds
          const result = receipt || await api.post(item.path, payload)
          active()
          confirmResult(result, item)
          if (item.kind === 'photo') confirmPhoto(result)
          if (deferAttachments) {
            const pending = list(), saved = pending.find(x => x.id === item.id), attachmentId = uuid()
            Object.assign(saved, { state: 'SYNCED', result, error: '' })
            const attachment = { id: attachmentId, auth_mode: modeOf(scope), user_id: scope.userId, organization_id: scope.organizationId, path: `/records/${result.record_id}/corrections`, payload: { client_command_id: attachmentId, expected_version: result.revision, mode: 'ATTACHMENTS_ONLY', reason: '现场作业可选附件后补' }, files: item.files, dependencies: [item.id], kind: 'attachment', requiredAttachments: true, state: 'LOCAL_ONLY', created_at: new Date().toISOString(), error: '', result: null }
            pending.push(attachment); write(pending); source.push(attachment)
          } else update(item.id, { state: 'SYNCED', result, error: '' })
        } catch (error) {
          if (error.reason_code === 'CONTEXT_CHANGED') return
          active()
          const retry = error.retryable || error.status === 429 || error.status >= 500 || error.reason_code === 'DEPENDENCY_NOT_READY'
          update(item.id, { state: error.reason_code === 'DEPENDENCY_NOT_READY' ? 'WAITING_DEPENDENCY' : retry ? 'RETRYABLE_ERROR' : 'NEEDS_ATTENTION', error: error.message, reason_code: error.reason_code, trace_id: error.trace_id })
          if (error.status === 401 || error.status === 403) break
        }
      }
    })()
    running = { generation: scope.generation, promise }
    try { await promise } finally { if (running && running.promise === promise) running = null }
  }
  return { list, add, update, remove, stagePhotos, recoverPhotos, finishPreparation, subscribe, synchronize, retry(id) { update(id, { state: 'LOCAL_ONLY', error: '' }); return synchronize() }, states: STATES }
}
module.exports = { createQueue, uuid, STATES }
