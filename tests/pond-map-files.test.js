const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createFiles } = require('../miniprogram/services/files')
const { createPhotoCapture } = require('../miniprogram/services/photos')
const source = Buffer.from('original local pond-map bytes')
function fixture() {
  let scope = { userId: 'farmer', organizationId: 'company-a', generation: 1, token: 'synthetic-company-token' }
  const posts = [], puts = [], reads = []
  let choose, failComplete = false
  const session = { snapshot: () => ({ ...scope }) }
  const platform = {
    chooseMedia: options => { choose = options },
    getImageInfo: options => options.success({ type: 'jpeg' }),
    getFileSystemManager: () => ({ saveFile: options => options.success({ savedFilePath: '/local/original.jpg' }), readFile: options => { reads.push(options.filePath); options.success({ data: source }) } }),
    request: options => { puts.push(options); options.success({ statusCode: 200 }) }
  }
  const files = createFiles(platform, { post: async (path, body) => {
    posts.push({ path, body })
    if (path === '/media/upload-tickets') return { asset_id: 'asset', upload_url: '/api/iot/farm/v1/organizations/company-a/media/asset/content', upload_method: 'PUT' }
    if (failComplete) { failComplete = false; throw Object.assign(new Error('response lost'), { retryable: true }) }
    return { asset_id: 'asset' }
  } }, session, () => ({ apiBaseUrl: 'https://farm.example/api/iot/farm/v1' }))
  const file = { owner_user_id: scope.userId, owner_organization_id: scope.organizationId, local_path: '/local/original.jpg', mime: 'image/jpeg', size: source.length, client_asset_id: 'same-asset-command', complete_command_id: 'same-complete-command' }
  return { files, file, posts, puts, reads, get choose() { return choose }, switchCompany: () => { scope = { ...scope, organizationId: 'company-b', generation: 2 } }, loseComplete: () => { failComplete = true } }
}

test('基地图单张选择明确保留原图并保存账号公司归属', async () => {
  const h = fixture(), captured = h.files.capture(['album'], ['image'], 1)
  assert.equal(h.choose.count, 1); assert.deepEqual(h.choose.sizeType, ['original'])
  h.choose.success({ tempFiles: [{ tempFilePath: '/temp/original.jpg', size: source.length }] })
  const [file] = await captured
  assert.equal(file.owner_user_id, 'farmer'); assert.equal(file.owner_organization_id, 'company-a')
  assert.equal(file.local_path, '/local/original.jpg')
})
test('基地图复用专用私有用途，未知完成回执重试保留同一命令与原bytes', async () => {
  const h = fixture(); h.loseComplete()
  await assert.rejects(h.files.upload(h.file, 'pond_map'), /response lost/)
  await h.files.upload(h.file, 'pond_map')
  const tickets = h.posts.filter(x => x.path === '/media/upload-tickets'), completes = h.posts.filter(x => x.path.endsWith('/complete'))
  assert.equal(tickets.length, 2); assert.deepEqual(tickets[0].body, tickets[1].body)
  assert.equal(tickets[0].body.purpose, 'POND_MAP'); assert.equal(tickets[0].body.sha256, crypto.createHash('sha256').update(source).digest('hex'))
  assert.deepEqual(completes[0].body, completes[1].body); assert.equal(completes[0].body.client_command_id, 'same-complete-command')
  assert(h.puts.every(x => x.data === source && x.header.Authorization === 'Bearer synthetic-company-token'))
})
test('原公司文件不能用切换后的公司上传，连本地文件也不读取', async () => {
  const h = fixture(); h.switchCompany()
  await assert.rejects(h.files.upload(h.file, 'pond_map'), error => error.reason_code === 'CONTEXT_CHANGED')
  assert.equal(h.reads.length, 0); assert.equal(h.posts.length, 0); assert.equal(h.puts.length, 0)
})
test('超限、错误类型和实际大小变化均在发出票据前拒绝', async () => {
  for (const change of [{ size: 8 * 1024 * 1024 + 1 }, { mime: 'application/pdf' }, { size: 0 }, { size: source.length + 1 }]) {
    const h = fixture(); await assert.rejects(h.files.upload({ ...h.file, ...change }, 'pond_map'))
    assert.equal(h.posts.length, 0); assert.equal(h.puts.length, 0)
  }
})

function saving(settle) {
  const session = { snapshot: () => ({ userId: 'farmer', organizationId: 'company-a', generation: 1 }) }, calls = []
  const platform = { chooseMedia: options => options.success({ tempFiles: [{ tempFilePath: '/private/temp/source.png', size: 3 }] }), getImageInfo: options => options.success({ type: 'png' }), getFileSystemManager: () => ({ saveFile: settle }), request: options => calls.push(options) }
  const files = createFiles(platform, { post: async (...args) => { calls.push(args) } }, session, () => ({ apiBaseUrl: 'https://farm.example/api/iot/farm/v1' }))
  return { files, platform, session, calls }
}
test('明确平台quota或存储容量错误才归为空间不足，原错误只留本地异常属性', async () => {
  for (const error of [{ errMsg: 'saveFile:fail the maximum size of the file storage limit is exceeded' }, { errMsg: 'saveFile:fail quota exceeded' }, { message: 'ENOSPC: no space left on device /private/temp/source.png' }, { errMsg: 'saveFile:fail maximum size of file storage exceeded' }, { errMsg: 'saveFile:fail storage limit reached' }]) {
    const h = saving(options => options.fail(error))
    await assert.rejects(h.files.save('/private/temp/source.png'), failure => {
      assert.equal(failure.reason_code, 'LOCAL_STORAGE_FULL'); assert.match(failure.message, /^本机空间不足/); assert.doesNotMatch(failure.message, /private|ENOSPC|quota|storage/i)
      assert.equal(failure.platform_message, error.errMsg || error.message); assert(!Object.keys(failure).includes('platform_message')); assert.doesNotMatch(JSON.stringify(failure), /private|source\.png/); return true
    }); assert.equal(h.calls.length, 0)
  }
})
test('权限、文件不存在及未知保存错误不误报容量，不把原始路径显示或发送', async () => {
  for (const error of [{ errMsg: 'saveFile:fail permission denied /private/temp/source.png' }, { errMsg: 'saveFile:fail no such file or directory /private/temp/source.png' }, { message: 'EACCES: permission denied /private/temp/source.png' }, { errMsg: 'saveFile:fail file not found' }, { errMsg: 'saveFile:fail unknown error' }, { errMsg: 'saveFile:fail quota check failed' }, { errMsg: 'saveFile:fail storage limit parameter invalid' }, { errMsg: 'saveFile:fail permission denied /path/quota.json' }, { errMsg: 'saveFile:fail file size limit exceeded' }, { errMsg: 'saveFile:fail no space allowed in filename' }, {}, null, undefined]) {
    const h = saving(options => options.fail(error))
    await assert.rejects(h.files.save('/private/temp/source.png'), failure => {
      assert.equal(failure.reason_code, 'LOCAL_FILE_SAVE_FAILED'); assert.equal(failure.message, '文件尚未保存在本机，请重试'); assert.doesNotMatch(failure.message, /空间不足|清理|private|permission|not found/i); return true
    }); assert.equal(h.calls.length, 0)
  }
})
test('成功回调缺失或空保存路径仍为保存失败，不能生成可上传文件', async () => {
  for (const result of [undefined, null, {}, { savedFilePath: '' }, { savedFilePath: '   ' }, { savedFilePath: null }, { savedFilePath: 1 }]) {
    const h = saving(options => options.success(result))
    await assert.rejects(h.files.save('/private/temp/source.png'), failure => failure.reason_code === 'LOCAL_FILE_SAVE_FAILED' && failure.message === '文件尚未保存在本机，请重试'); assert.equal(h.calls.length, 0)
  }
})
test('照片持久保存失败不排新照片命令，也不发上传请求', async () => {
  const h = saving(options => options.fail({ errMsg: 'saveFile:fail permission denied /private/temp/source.png' })); let queued = 0
  const capture = createPhotoCapture(h.platform, h.session, h.files, { add() { queued++ } })
  await assert.rejects(capture({ source: 'album' }), failure => failure.reason_code === 'LOCAL_FILE_SAVE_FAILED'); assert.equal(queued, 0); assert.equal(h.calls.length, 0)
})
test('文件系统同步抛出错误也返回稳定保存失败，不泄露平台路径', async () => {
  const h = saving(() => { throw new Error('EACCES: permission denied /private/temp/source.png') })
  await assert.rejects(h.files.save('/private/temp/source.png'), failure => failure.reason_code === 'LOCAL_FILE_SAVE_FAILED' && failure.message === '文件尚未保存在本机，请重试'); assert.equal(h.calls.length, 0)
})
