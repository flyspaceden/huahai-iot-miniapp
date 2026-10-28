const test = require('node:test')
const assert = require('node:assert/strict')
const { farm } = require('./production-page-harness')
const grant = 'ab'.repeat(80) + '.' + 'cd'.repeat(32)
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
function fixture() {
  const h = farm(path => {
    const asset = /^\/media\/([^/]+)\/access-url$/.exec(path)
    assert(asset)
    return { url: '/api/iot/farm/v1/organizations/company-a/media/' + asset[1] + '/download', headers: { 'X-Farm-Media-Grant': grant } }
  })
  const pending = [], errors = [], state = { errorCode: 'MEDIA_ACCESS_INVALID' }
  h.platform.downloadFile = options => pending.push(options)
  h.platform.getFileSystemManager = () => ({ readFile: options => options.success({ data: JSON.stringify({ error: { reason_code: state.errorCode } }) }) })
  const page = { data: { photos: [] }, sequence: 1, hidden: false, setData(value) { Object.assign(this.data, value) }, photoError(error) { errors.push(error); this.sequence++; this.setData({ photos: [], photoGroups: [] }) } }
  const rows = Array.from({ length: 12 }, (_, index) => ({ photo_id: 'photo-' + index, asset_id: 'asset-' + index, note: '无需等待图片的现场文字 ' + index }))
  function append(list = rows) { const ready = h.f.photoItems({ items: list }, page, h.f.session.snapshot(), page.sequence); page.data.photos.push(...ready); return ready }
  return { ...h, state, page, rows, pending, errors, append }
}

test('相册文字立即可见，缩略图跨分页也最多四张并行，发送时才申领grant', async () => {
  const h = fixture(), ready = h.append(h.rows.slice(0, 6))
  h.append(h.rows.slice(6))
  assert.equal(ready.length, 6); assert.equal(h.page.data.photos.length, 12)
  assert(h.page.data.photos.every(row => row.note && row.thumbnail_url === ''))
  await flush()
  assert.equal(h.pending.length, 4); assert.equal(h.requests.length, 4)
  h.pending[0].success({ statusCode: 200, tempFilePath: '/wx-tmp/first.png' }); await flush()
  assert.equal(h.page.data.photos[0].thumbnail_url, '/wx-tmp/first.png')
  assert.equal(h.pending.length, 5); assert.equal(h.requests.length, 5)
  h.page.hidden = true
  for (const download of h.pending.slice(1)) download.success({ statusCode: 200, tempFilePath: '/wx-tmp/late.png' })
  await flush(); assert.equal(h.requests.length, 5)
})

for (const change of ['hidden', 'filter', 'company']) test(change + '后不申领队列中的旧grant，已下载的旧图也不填入页面', async () => {
  const h = fixture(); h.append(); await flush(); assert.equal(h.pending.length, 4)
  if (change === 'hidden') h.page.hidden = true
  else if (change === 'filter') h.page.sequence++
  else h.f.session.select({ access_token: 'company-b' }, { organization_id: 'company-b' })
  const before = JSON.stringify(h.page.data)
  for (const download of h.pending) download.success({ statusCode: 200, tempFilePath: '/wx-tmp/old-company.png' })
  await flush(); assert.equal(h.requests.length, 4); assert.equal(JSON.stringify(h.page.data), before)
})

test('已撤销及没有原件的照片不下载，不把服务端远程thumbnail直接送入image', async () => {
  const h = fixture()
  const ready = h.append([{ photo_id: 'void', asset_id: 'old', assignment_state: 'RETRACTED', thumbnail_url: 'https://external.invalid/credential' }, { photo_id: 'empty' }])
  await flush(); assert.equal(h.requests.length, 0); assert(ready.every(row => row.thumbnail_url === ''))
})

test('仅短期grant错误保留照片信息和身份，真实资源撤权才清当前相册', async () => {
  const h = fixture(); h.append(h.rows.slice(0, 1)); await flush()
  h.pending[0].success({ statusCode: 403, tempFilePath: '/wx-tmp/error.json' }); await flush()
  assert.equal(h.errors.length, 0); assert.equal(h.page.data.photos.length, 1)
  assert.match(h.page.data.photos[0].preview_error, /文件访问授权无效/)
  assert.equal(h.f.session.snapshot().userId, 'page-user')
  h.state.errorCode = 'SCOPE_FORBIDDEN'; h.append(h.rows.slice(1, 2)); await flush()
  h.pending[1].success({ statusCode: 403, tempFilePath: '/wx-tmp/error.json' }); await flush()
  assert.equal(h.errors.length, 1); assert.equal(h.page.data.photos.length, 0)
})
