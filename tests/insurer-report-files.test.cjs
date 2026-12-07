// 保险公司 AI 分析报告的下载：先换凭据，核对地址恰好是约定的报告下载地址，再带登录头和凭据头下载。
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { download } = require(path.resolve(__dirname, '../miniprogram/insurer/report-files.js'))

const BASE = 'https://iot.example.com/api/iot/farm/v1'
const GRANT = { 'X-Farm-Media-Grant': 'ab12.' + 'c'.repeat(64) }

function fakeF({ access, status = 200, body = null, alive = () => true } = {}) {
  const posts = [], downloads = []
  const f = {
    config: { apiBaseUrl: BASE },
    session: { snapshot: () => ({ userId: 'u9', generation: 1, token: 't', insurer: { insurer_id: 'i1' } }), authHeaders: () => ({ Authorization: 'Bearer t' }) },
    api: { post: async (p, data, opts) => { posts.push({ p, data, opts }); if (access instanceof Error) throw access; return access } },
  }
  global.wx = {
    downloadFile: options => { downloads.push(options); options.success({ statusCode: status, tempFilePath: 'wxfile://tmp/r1' }) },
    getFileSystemManager: () => ({ readFile: o => o.success({ data: JSON.stringify(body) }) }),
  }
  f.posts = posts; f.downloads = downloads; f.alive = alive
  return f
}

test('下载地址不是约定的那一条就拒绝', async () => {
  const f = fakeF({ access: { url: '/api/iot/farm/v1/insurer/media/x/download', headers: GRANT } })
  await assert.rejects(download(f, 'r1'), e => e.reason_code === 'MEDIA_ACCESS_INVALID')
  assert.equal(f.downloads.length, 0)
  // 别的报告的地址也不行
  const other = fakeF({ access: { url: '/api/iot/farm/v1/insurer/ai-reports/r2/download', headers: GRANT } })
  await assert.rejects(download(other, 'r1'), e => e.reason_code === 'MEDIA_ACCESS_INVALID')
})

test('换凭据走身份级接口，带登录头和凭据头下载', async () => {
  const f = fakeF({ access: { url: '/api/iot/farm/v1/insurer/ai-reports/r1/download', headers: GRANT, expires_at: '2026-12-17T06:02:00Z' } })
  assert.equal(await download(f, 'r1', { active: () => true }), 'wxfile://tmp/r1')
  assert.equal(f.posts[0].p, '/insurer/ai-reports/r1/access')
  assert.equal(f.posts[0].opts.company, false)
  assert.equal(f.downloads[0].url, BASE + '/insurer/ai-reports/r1/download')
  assert.equal(f.downloads[0].header.Authorization, 'Bearer t')
  assert.equal(f.downloads[0].header['X-Farm-Media-Grant'], GRANT['X-Farm-Media-Grant'])
})

test('凭据头格式不对、页面已离开都不下载', async () => {
  const bad = fakeF({ access: { url: '/api/iot/farm/v1/insurer/ai-reports/r1/download', headers: { 'X-Farm-Media-Grant': 'nope' } } })
  await assert.rejects(download(bad, 'r1'), e => e.reason_code === 'MEDIA_ACCESS_INVALID')
  assert.equal(bad.downloads.length, 0)
  let alive = true
  const gone = fakeF({ access: { url: '/api/iot/farm/v1/insurer/ai-reports/r1/download', headers: GRANT } })
  const post = gone.api.post
  gone.api.post = async (...args) => { alive = false; return post(...args) }
  await assert.rejects(download(gone, 'r1', { active: () => alive }), e => e.reason_code === 'CONTEXT_CHANGED')
  assert.equal(gone.downloads.length, 0)
})

test('报告已撤下（下载 404）给出看不到的原因', async () => {
  const f = fakeF({ access: { url: '/api/iot/farm/v1/insurer/ai-reports/r1/download', headers: GRANT }, status: 404, body: { error: { reason_code: 'RESOURCE_NOT_FOUND' } } })
  await assert.rejects(download(f, 'r1'), e => e.reason_code === 'RESOURCE_NOT_FOUND' && e.status === 404 && /看不到/.test(e.message))
})
