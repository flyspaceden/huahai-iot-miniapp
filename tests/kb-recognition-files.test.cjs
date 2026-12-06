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

// 相册里的 HEIC / WebP 等照片：手机上按原尺寸转成 JPEG 再保存；转不了给出能照着做的提示。
function formatFixture({ types, compress = 'ok', photos = 1, fileInfo = 'ok' }) {
  const scope = { userId: 'farmer', organizationId: 'company-a', generation: 1, token: 'synthetic-company-token' }
  const calls = { compress: [], saved: [], sized: [], running: 0, peak: 0 }
  const platform = {
    chooseMedia: options => options.success({ tempFiles: Array.from({ length: photos }, () => ({ tempFilePath: '/tmp/album.heic', size: 2000000 })) }),
    getImageInfo: options => { const type = types[options.src]; return type ? options.success({ type }) : options.fail({ errMsg: 'getImageInfo:fail' }) },
    compressImage: options => {
      calls.compress.push(options); calls.running++; calls.peak = Math.max(calls.peak, calls.running)
      setTimeout(() => { calls.running--; if (compress === 'fail') return options.fail({ errMsg: 'compressImage:fail' }); options.success({ tempFilePath: '/tmp/converted.jpg' }) }, 5)
    },
    getFileSystemManager: () => ({
      getFileInfo: options => { calls.sized.push(options.filePath); fileInfo === 'fail' ? options.fail({ errMsg: 'getFileInfo:fail' }) : options.success({ size: 5300000 }) },
      saveFile: options => { calls.saved.push(options.tempFilePath); options.success({ savedFilePath: '/local/saved-' + calls.saved.length + '.jpg' }) },
    }),
  }
  const files = createFiles(platform, { post: async () => ({}) }, { snapshot: () => ({ ...scope }) }, () => ({ apiBaseUrl: 'https://farm.example/api/iot/farm/v1' }))
  return { files, calls }
}

test('相册 HEIC 照片按原尺寸转成 JPEG 保存，大小按转换后的文件', async () => {
  const h = formatFixture({ types: { '/tmp/album.heic': 'heic', '/tmp/converted.jpg': 'jpeg' } })
  const saved = await h.files.capture(['album'], ['image'], 3, null, { original: true })
  assert.equal(h.calls.compress.length, 1)
  assert.equal(h.calls.compress[0].src, '/tmp/album.heic')
  assert.ok(h.calls.compress[0].quality >= 90)
  assert.equal('compressedWidth' in h.calls.compress[0], false); assert.equal('compressHeight' in h.calls.compress[0], false)
  assert.deepEqual(h.calls.saved, ['/tmp/converted.jpg']); assert.deepEqual(h.calls.sized, ['/tmp/converted.jpg'])
  assert.equal(saved.length, 1); assert.equal(saved[0].mime, 'image/jpeg'); assert.equal(saved[0].size, 5300000); assert.equal(saved[0].name, '现场照片.jpg')
})
test('JPEG 照片不转换，原样保存', async () => {
  const h = formatFixture({ types: { '/tmp/album.heic': 'jpeg' } })
  const saved = await h.files.capture(['album'], ['image'], 3, null, { original: true })
  assert.equal(h.calls.compress.length, 0); assert.deepEqual(h.calls.saved, ['/tmp/album.heic']); assert.equal(saved[0].size, 2000000)
})
test('转换失败或转出来还不是 JPEG：不保存，提示改相机格式或换一张', async () => {
  for (const options of [{ types: { '/tmp/album.heic': 'heic' }, compress: 'fail' }, { types: { '/tmp/album.heic': 'heic', '/tmp/converted.jpg': 'webp' } }, { types: { '/tmp/album.heic': 'heic', '/tmp/converted.jpg': 'jpeg' }, fileInfo: 'fail' }]) {
    const h = formatFixture(options)
    await assert.rejects(h.files.capture(['album'], ['image'], 3, null, { original: true }), error => /JPG/.test(error.message) && /换一张/.test(error.message))
    assert.equal(h.calls.saved.length, 0)
  }
})
test('多张 HEIC 一张一张转，不同时转', async () => {
  const h = formatFixture({ types: { '/tmp/album.heic': 'heic', '/tmp/converted.jpg': 'jpeg' }, photos: 3 })
  const saved = await h.files.capture(['album'], ['image'], 3, null, { original: true })
  assert.equal(saved.length, 3); assert.equal(h.calls.compress.length, 3); assert.equal(h.calls.peak, 1)
})
