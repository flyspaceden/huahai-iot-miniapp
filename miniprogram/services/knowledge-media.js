// 病害图片：带登录头下载到本机临时文件。同一公司同一文件只下载一次，最多同时 4 个下载。
const FILE_PATTERN = /^[a-z0-9-]{1,64}\.webp$/
const MAX_PARALLEL = 4
function createKnowledgeMedia({ config, session, platform }) {
  const cache = new Map(), waiting = []
  let running = 0
  const settings = () => (typeof config === 'function' ? config() : config) || {}
  function next() {
    while (running < MAX_PARALLEL && waiting.length) {
      const job = waiting.shift()
      running++
      job().finally(() => { running--; next() })
    }
  }
  function fetch(file, scope) {
    return new Promise((resolve, reject) => {
      const base = String(settings().apiBaseUrl || '').replace(/\/$/, '')
      if (!/^https?:\/\/[^/]+/.test(base)) return reject(new Error('服务地址未配置，图片暂不能读取'))
      let header
      try { header = session.authHeaders ? session.authHeaders(scope, 'GET') : { Authorization: 'Bearer ' + scope.token } } catch (error) { return reject(error) }
      const url = base + '/organizations/' + encodeURIComponent(scope.organizationId) + '/knowledge/pathogen-media/' + encodeURIComponent(file)
      try {
        platform.downloadFile({ url, header, timeout: 30000,
          success: response => {
            if (response && response.statusCode === 200 && typeof response.tempFilePath === 'string' && response.tempFilePath) return resolve(response.tempFilePath)
            // 非 200 也会写出临时文件，顺手删掉。
            try { if (response && response.tempFilePath && platform.getFileSystemManager) platform.getFileSystemManager().unlink({ filePath: response.tempFilePath, fail: () => {} }) } catch (_) {}
            reject(new Error('图片读取失败'))
          },
          fail: () => reject(new Error('图片下载失败，请检查网络')) })
      } catch (_) { reject(new Error('图片下载未启动')) }
    })
  }
  function load(file, scope = session.snapshot()) {
    if (typeof file !== 'string' || !FILE_PATTERN.test(file)) return Promise.reject(new Error('图片文件名无效'))
    if (!scope || !scope.userId || !scope.organizationId) return Promise.reject(new Error('请先登录并选择当前公司'))
    const key = scope.organizationId + ':' + file
    if (cache.has(key)) return cache.get(key)
    const promise = new Promise((resolve, reject) => {
      waiting.push(() => fetch(file, scope).then(resolve, reject))
      next()
    })
    cache.set(key, promise)
    // 失败的不缓存，下次打开可重试。
    promise.catch(() => { if (cache.get(key) === promise) cache.delete(key) })
    return promise
  }
  return { load }
}
module.exports = { createKnowledgeMedia }
