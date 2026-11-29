// 保险专用的文件下载：先换凭据，核对地址恰好是约定的保险下载地址，再带登录头和凭据头下载。
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const files = require(path.resolve(__dirname, '../miniprogram/insurer/files.js'))

const BASE = 'https://iot.example.com/api/iot/farm/v1'
const KEY = 'ab12.' + 'c'.repeat(64)

function fake(grant) {
  const posts = [], downloads = []
  const f = {
    config: { apiBaseUrl: BASE },
    session: { snapshot: () => ({ userId: 'u9', generation: 1, token: 't', insurer: { insurer_id: 'i1' } }), authHeaders: () => ({ Authorization: 'Bearer t' }) },
    api: { post: async (p, data, opts) => { posts.push({ p, data, opts }); return grant } },
  }
  global.wx = { downloadFile: options => { downloads.push(options); options.success({ statusCode: 200, tempFilePath: 'wxfile://tmp/a1' }) } }
  return { f, posts, downloads }
}

test('下载地址不是约定的那个就拒绝', async () => {
  const { f, downloads } = fake({ url: '/api/iot/farm/v1/organizations/x/media/a1/download', headers: { 'X-Farm-Media-Grant': KEY } })
  await assert.rejects(files.download(f, 'u1', 'a1', { active: () => true }), e => e.reason_code === 'MEDIA_ACCESS_INVALID')
  assert.equal(downloads.length, 0)
})

test('带登录头和凭据头下载', async () => {
  const { f, posts, downloads } = fake({ url: '/api/iot/farm/v1/insurer/media/a1/download', headers: { 'X-Farm-Media-Grant': KEY }, expires_at: '2026-11-29T08:02:00+08:00' })
  const file = await files.download(f, 'u1', 'a1', { active: () => true })
  assert.equal(file, 'wxfile://tmp/a1')
  assert.equal(posts[0].p, '/insurer/units/u1/media/a1/access')
  assert.equal(posts[0].opts.company, false)
  assert.equal(downloads[0].url, BASE + '/insurer/media/a1/download')
  assert.equal(downloads[0].header.Authorization, 'Bearer t')
  assert.equal(downloads[0].header['X-Farm-Media-Grant'], KEY)
})

test('页面已离开就不再下载；凭据头格式不对就拒绝', async () => {
  const ok = { url: '/api/iot/farm/v1/insurer/media/a1/download', headers: { 'X-Farm-Media-Grant': KEY } }
  const first = fake(ok)
  let alive = true
  first.f.api.post = async () => { alive = false; return ok }
  await assert.rejects(files.download(first.f, 'u1', 'a1', { active: () => alive }), e => e.reason_code === 'CONTEXT_CHANGED')
  assert.equal(first.downloads.length, 0)
  const second = fake({ ...ok, headers: { 'X-Farm-Media-Grant': 'not-a-grant' } })
  await assert.rejects(files.download(second.f, 'u1', 'a1', { active: () => true }), e => e.reason_code === 'MEDIA_ACCESS_INVALID')
  assert.equal(second.downloads.length, 0)
})
