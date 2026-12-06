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

// 微信认不出格式（unknown，多是网页存下的 WebP）或 HEIC 的照片：先画布原尺寸重画导出 JPEG；
// 画布不行（读不了、太大、带旋转方向）再用 compressImage，转出 JPEG 或 PNG 都收；都不行给出能照着做的提示。
// infos: 路径 → getImageInfo 结果（字符串只给类型，尺寸按 771x342）；canvas: 不给 = 手机没有画布接口
function formatFixture({ types, compress = 'ok', compressOut = '/tmp/converted.jpg', canvas, photos = 1, fileInfo = 'ok', outSize = 5300000 }) {
  const scope = { userId: 'farmer', organizationId: 'company-a', generation: 1, token: 'synthetic-company-token' }
  const calls = { compress: [], exported: [], drawn: [], saved: [], sized: [], canvases: [], running: 0, peak: 0 }
  const busy = () => { calls.running++; calls.peak = Math.max(calls.peak, calls.running) }
  const info = src => { const v = types[src]; return typeof v === 'string' ? { type: v, width: 771, height: 342, orientation: 'up' } : v }
  const platform = {
    chooseMedia: options => options.success({ tempFiles: Array.from({ length: photos }, () => ({ tempFilePath: '/tmp/album.heic', size: 2000000 })) }),
    getImageInfo: options => { const v = info(options.src); return v ? options.success(v) : options.fail({ errMsg: 'getImageInfo:fail' }) },
    compressImage: options => {
      calls.compress.push(options); busy()
      setTimeout(() => { calls.running--; if (compress === 'fail') return options.fail({ errMsg: 'compressImage:fail' }); options.success({ tempFilePath: compressOut }) }, 5)
    },
    getFileSystemManager: () => ({
      getFileInfo: options => { calls.sized.push(options.filePath); fileInfo === 'fail' ? options.fail({ errMsg: 'getFileInfo:fail' }) : options.success({ size: outSize }) },
      saveFile: options => { calls.saved.push(options.tempFilePath); options.success({ savedFilePath: '/local/saved-' + calls.saved.length + '.jpg' }) },
    }),
  }
  if (canvas) {
    platform.createOffscreenCanvas = () => {
      const c = {
        width: 1, height: 1,
        createImage() { const img = {}; busy(); setTimeout(() => { if (canvas === 'load-fail') { calls.running--; return img.onerror({ errMsg: 'image load fail' }) } const v = info(img.src); img.width = v.width; img.height = v.height; img.onload() }, 1); return img },
        getContext: () => ({ drawImage: (...args) => calls.drawn.push(args) }),
      }
      calls.canvases.push(c)
      return c
    }
    platform.canvasToTempFilePath = options => {
      calls.exported.push({ ...options, width: options.canvas.width, height: options.canvas.height })
      setTimeout(() => { calls.running--; canvas === 'export-fail' ? options.fail({ errMsg: 'canvasToTempFilePath:fail' }) : options.success({ tempFilePath: '/tmp/canvas.jpg' }) }, 5)
    }
  }
  const files = createFiles(platform, { post: async () => ({}) }, { snapshot: () => ({ ...scope }) }, () => ({ apiBaseUrl: 'https://farm.example/api/iot/farm/v1' }))
  return { files, calls }
}
const pick = h => h.files.capture(['album'], ['image'], 3, null, { original: true })

test('认不出格式的照片：画布按原尺寸重画导出 JPEG，大小按导出的文件', async () => {
  const h = formatFixture({ types: { '/tmp/album.heic': 'unknown', '/tmp/canvas.jpg': 'jpeg' }, canvas: 'ok' })
  const saved = await pick(h)
  assert.equal(h.calls.compress.length, 0); assert.equal(h.calls.exported.length, 1)
  const out = h.calls.exported[0]
  assert.equal(out.fileType, 'jpg'); assert.ok(out.quality >= 0.9); assert.equal(out.width, 771); assert.equal(out.height, 342)
  assert.deepEqual(h.calls.drawn[0].slice(1), [0, 0, 771, 342])
  assert.deepEqual(h.calls.saved, ['/tmp/canvas.jpg']); assert.deepEqual(h.calls.sized, ['/tmp/canvas.jpg'])
  assert.equal(saved[0].mime, 'image/jpeg'); assert.equal(saved[0].size, 5300000); assert.equal(saved[0].name, '现场照片.jpg')
  assert.equal(h.calls.canvases[0].width, 0); assert.equal(h.calls.canvases[0].height, 0)
})
test('画布读不了：改用 compressImage，转出 PNG 也收', async () => {
  const h = formatFixture({ types: { '/tmp/album.heic': 'unknown', '/tmp/converted.png': 'png' }, canvas: 'load-fail', compressOut: '/tmp/converted.png' })
  const saved = await pick(h)
  assert.equal(h.calls.compress.length, 1); assert.deepEqual(h.calls.saved, ['/tmp/converted.png'])
  assert.equal(saved[0].mime, 'image/png'); assert.equal(saved[0].name, '现场照片.png')
})
test('带旋转方向或太大的照片不走画布，直接 compressImage', async () => {
  for (const original of [{ type: 'heic', width: 4000, height: 3000, orientation: 'right' }, { type: 'heic', width: 8000, height: 6000, orientation: 'up' }]) {
    const h = formatFixture({ types: { '/tmp/album.heic': original, '/tmp/converted.jpg': 'jpeg' }, canvas: 'ok' })
    const saved = await pick(h)
    assert.equal(h.calls.exported.length, 0); assert.equal(h.calls.compress.length, 1); assert.equal(saved[0].mime, 'image/jpeg')
  }
})
test('没有画布接口的手机：compressImage 按原尺寸转 JPEG', async () => {
  const h = formatFixture({ types: { '/tmp/album.heic': 'heic', '/tmp/converted.jpg': 'jpeg' } })
  const saved = await pick(h)
  assert.equal(h.calls.compress.length, 1); assert.equal(h.calls.compress[0].src, '/tmp/album.heic'); assert.ok(h.calls.compress[0].quality >= 90)
  assert.equal('compressedWidth' in h.calls.compress[0], false); assert.equal('compressHeight' in h.calls.compress[0], false)
  assert.deepEqual(h.calls.saved, ['/tmp/converted.jpg']); assert.deepEqual(h.calls.sized, ['/tmp/converted.jpg'])
  assert.equal(saved[0].mime, 'image/jpeg'); assert.equal(saved[0].size, 5300000)
})
test('JPEG 照片不转换，原样保存', async () => {
  const h = formatFixture({ types: { '/tmp/album.heic': 'jpeg' }, canvas: 'ok' })
  const saved = await pick(h)
  assert.equal(h.calls.compress.length, 0); assert.equal(h.calls.exported.length, 0); assert.deepEqual(h.calls.saved, ['/tmp/album.heic']); assert.equal(saved[0].size, 2000000)
})
test('画布和 compressImage 都不行：不保存，提示换一张或改相机格式', async () => {
  for (const options of [
    { types: { '/tmp/album.heic': 'unknown' }, canvas: 'export-fail', compress: 'fail' },
    { types: { '/tmp/album.heic': 'unknown', '/tmp/converted.jpg': 'webp' }, canvas: 'load-fail' },
    { types: { '/tmp/album.heic': 'heic', '/tmp/converted.jpg': 'jpeg' }, fileInfo: 'fail' },
    { types: { '/tmp/album.heic': 'unknown', '/tmp/converted.png': 'png' }, compressOut: '/tmp/converted.png', outSize: 20000001 },
  ]) {
    const h = formatFixture(options)
    await assert.rejects(pick(h), error => /JPG/.test(error.message) && /换一张/.test(error.message))
    assert.equal(h.calls.saved.length, 0)
  }
})
test('多张一张一张转，不同时转', async () => {
  for (const canvas of ['ok', undefined]) {
    const h = formatFixture({ types: { '/tmp/album.heic': 'unknown', '/tmp/canvas.jpg': 'jpeg', '/tmp/converted.jpg': 'jpeg' }, canvas, photos: 3 })
    const saved = await pick(h)
    assert.equal(saved.length, 3); assert.equal(h.calls.peak, 1)
  }
})
