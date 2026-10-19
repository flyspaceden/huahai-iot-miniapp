const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createFiles } = require('../miniprogram/services/files')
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
