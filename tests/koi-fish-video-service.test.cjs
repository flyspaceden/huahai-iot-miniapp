// 鱼的视频：选取、压缩、保存，以及待上传视频大小统计。
const test = require('node:test')
const assert = require('node:assert/strict')
const fish = require('../miniprogram/services/koi-fish.js')
const { createFiles } = require('../miniprogram/services/files.js')

// 假 platform：chooseMedia 回一段视频；compressVideo 按 compress 参数成功或失败；文件大小按路径查表。
function fixture({ duration = 18, originalSize = 12000000, compress = true }) {
  const scope = { userId: 'u1', organizationId: 'koi-co', generation: 1, token: 't' }
  const session = { snapshot: () => ({ ...scope }) }
  const sizes = { '/tmp/raw.mp4': originalSize, '/tmp/small.mp4': 5000000, '/tmp/cover.jpg': 40000 }
  const saved = []
  const platform = {
    chooseMedia: o => o.success({ tempFiles: [{ tempFilePath: '/tmp/raw.mp4', thumbTempFilePath: '/tmp/cover.jpg', size: originalSize, duration, fileType: 'video' }] }),
    compressVideo: o => compress ? o.success({ tempFilePath: '/tmp/small.mp4', size: 4883 }) : o.fail({ errMsg: 'compressVideo:fail not supported' }),
    getFileSystemManager: () => ({
      getFileInfo: o => o.success({ size: sizes[o.filePath] }),
      saveFile: o => { saved.push(o.tempFilePath); o.success({ savedFilePath: '/keep' + o.tempFilePath }) },
    }),
  }
  return { files: createFiles(platform, {}, session, () => ({})), saved }
}

test('durationText', () => {
  assert.equal(fish.durationText(18), '0:18')
  assert.equal(fish.durationText(30), '0:30')
})

test('压缩成功时保存压缩后的视频和封面', async () => {
  const h = fixture({})
  const r = await h.files.captureVideo(['camera'])
  assert.deepEqual(h.saved, ['/tmp/small.mp4', '/tmp/cover.jpg'])
  assert.equal(r.video.mime, 'video/mp4'); assert.equal(r.video.size, 5000000); assert.equal(r.video.local_path, '/keep/tmp/small.mp4')
  assert.equal(r.cover.mime, 'image/jpeg'); assert.equal(r.cover.size, 40000)
  assert.equal(r.duration, 18)
  assert.equal(r.video.owner_organization_id, 'koi-co')
})

test('压缩失败且原视频 12MB：用原视频', async () => {
  const h = fixture({ compress: false, originalSize: 12000000 })
  const r = await h.files.captureVideo(['album'])
  assert.deepEqual(h.saved, ['/tmp/raw.mp4', '/tmp/cover.jpg'])
  assert.equal(r.video.size, 12000000)
})

test('压缩失败且原视频 25MB：提示超过 20MB', async () => {
  const h = fixture({ compress: false, originalSize: 25000000 })
  await assert.rejects(h.files.captureVideo(['album']), /视频超过 20MB，请换一段/)
  assert.deepEqual(h.saved, [])
})

test('时长 45 秒：提示超过 30 秒', async () => {
  const h = fixture({ duration: 45 })
  await assert.rejects(h.files.captureVideo(['album']), /视频超过 30 秒，请剪短后再选/)
})

test('pendingVideoBytes 只数未同步的视频项', () => {
  const video = (state, size) => ({ kind: 'record', path: fish.photoPath('f1'), payload: { media_kind: 'VIDEO' }, files: [{ size }, { size: 1000 }], state })
  const items = [
    video('LOCAL_ONLY', 9000000),
    video('RETRYABLE_ERROR', 5000000),
    video('SYNCED', 7000000),
    { kind: 'record', path: fish.photoPath('f1'), payload: {}, files: [{ size: 3000000 }], state: 'LOCAL_ONLY' },
  ]
  assert.equal(fish.isVideoItem(items[0]), true)
  assert.equal(fish.isVideoItem(items[3]), false)
  assert.equal(fish.pendingVideoBytes(items), 9001000 + 5001000)
})
