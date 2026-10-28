// 页面测试只替身文件传输；URL、授权头和会话验证由media-download专项测试执行真实helper。
function downloadStub(f, platform = {}) {
  if (f.files && f.files.download) return
  f.files = { ...(f.files || {}), async download(assetId, options = {}) {
    const scope = options.scope || f.session.snapshot()
    const active = () => (!options.active || options.active()) && scope.generation === f.session.snapshot().generation
    const changed = () => Object.assign(new Error('页面或公司已切换'), { reason_code: 'CONTEXT_CHANGED' })
    if (!active()) throw changed()
    const ticket = await f.api.post('/media/' + encodeURIComponent(assetId) + '/access-url', { purpose: options.purpose || 'VIEW' })
    if (!active()) throw changed()
    const local = await new Promise((resolve, reject) => {
      const call = { url: f.mediaUrl ? f.mediaUrl(ticket.url) : ticket.url, success: value => value.statusCode === 200 && value.tempFilePath ? resolve(value.tempFilePath) : reject(Object.assign(new Error(value.statusCode === 403 ? '当前照片不可访问' : value.statusCode === 401 ? '登录已失效，请重新登录' : '文件下载未完成，请重试'), { status: value.statusCode, reason_code: value.statusCode === 403 ? 'SCOPE_FORBIDDEN' : value.statusCode === 401 ? 'AUTH_REQUIRED' : 'DOWNLOAD_FAILED' })), fail: () => reject(new Error('文件下载失败，请检查网络后重试')) }
      if (platform.downloadFile) platform.downloadFile(call)
      else call.success({ statusCode: 200, tempFilePath: '/wx-tmp/' + assetId })
    })
    if (!active()) throw changed()
    return local
  } }
}
module.exports = { downloadStub }
