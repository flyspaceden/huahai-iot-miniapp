const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createFiles } = require('../miniprogram/services/files')
const source = Buffer.from('original local recognition photo bytes')
// 搭法照 tests/pond-map-files.test.js 的 fixture()
function fixture() {
  const scope = { userId: 'farmer', organizationId: 'company-a', generation: 1, token: 'synthetic-company-token' }
  const posts = [], puts = []
  let choose
  const session = { snapshot: () => ({ ...scope }) }
  const platform = {
    chooseMedia: options => { choose = options },
    getImageInfo: options => options.success({ type: 'jpeg' }),
    getFileSystemManager: () => ({ saveFile: options => options.success({ savedFilePath: '/local/original.jpg' }), readFile: options => options.success({ data: source }) }),
    request: options => { puts.push(options); options.success({ statusCode: 200 }) }
  }
  const files = createFiles(platform, { post: async (path, body) => {
    posts.push({ path, body })
    if (path === '/media/upload-tickets') return { asset_id: 'asset', upload_url: '/api/iot/farm/v1/organizations/company-a/media/asset/content', upload_method: 'PUT' }
    return { asset_id: 'asset' }
  } }, session, () => ({ apiBaseUrl: 'https://farm.example/api/iot/farm/v1' }))
  const file = { owner_user_id: scope.userId, owner_organization_id: scope.organizationId, local_path: '/local/original.jpg', mime: 'image/jpeg', size: source.length, client_asset_id: 'kb-asset-command', complete_command_id: 'kb-complete-command' }
  return { files, file, posts, puts, get choose() { return choose } }
}

test('多张强制原图', async () => {
  const h = fixture(); h.files.capture(['album'], ['image'], 3, null, { original: true })
  assert.equal(h.choose.count, 3); assert.deepEqual(h.choose.sizeType, ['original'])
})
test('其他功能多选不受影响', async () => {
  const h = fixture(); h.files.capture(['album'], ['image'], 3)
  assert.equal('sizeType' in h.choose, false)
})
test('识别照片上传用 KB_RECOGNITION 三步上传', async () => {
  const h = fixture(); const result = await h.files.upload(h.file, 'kb_recognition')
  assert.deepEqual(result, { asset_id: 'asset' })
  assert.equal(h.posts[0].path, '/media/upload-tickets'); assert.equal(h.posts[0].body.purpose, 'KB_RECOGNITION')
  assert.equal(h.posts[0].body.sha256, crypto.createHash('sha256').update(source).digest('hex'))
  assert.equal(h.puts.length, 1); assert.equal(h.posts[1].path, '/media/asset/complete')
})
test('超过 20MB、不是 JPEG/PNG、别的公司的文件都不上传', async () => {
  for (const bad of [{ size: 20000001 }, { mime: 'image/webp' }, { owner_organization_id: 'company-b' }]) {
    const h = fixture(); await assert.rejects(h.files.upload({ ...h.file, ...bad }, 'kb_recognition')); assert.equal(h.posts.length, 0)
  }
})
