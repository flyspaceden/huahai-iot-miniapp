// AI 拍照识别发起页：选图强制原图、提交上传 + 建任务、没网重试沿用幂等编号、塘看不到、权限与关闭、连点、切换公司。
const test = require('node:test')
const assert = require('node:assert/strict')
const { config, harness, mount, flush, httpError } = require('./kb-recognition-fixtures.cjs')

const tap = (key, value) => ({ currentTarget: { dataset: { [key]: value } } })
const UNITS = [{ unit_id: 'unit-1', name: '1 号塘' }, { unit_id: 'unit-2', name: '2 号塘' }]

// 打开发起页；h.captureReturns(n) 让下一次选图返回 n 张；h.failCreateOnce(err) 让下一次建任务报错
async function open({ species = 'fish', config: cfg = config(), permissions } = {}) {
  let next = 0, failure = null
  const h = harness({ permissions, routes: {
    '/kb-recognition/config': cfg,
    'POST /kb-recognition-jobs': () => { if (failure) { const e = failure; failure = null; throw e } return { job_id: 'job-new', state: 'QUEUED' } },
  } })
  h.f.session.save('bootstrap', { units: UNITS })
  let seq = 0
  h.f.files.capture = async (...args) => {
    h.captures.push(structuredClone(args)) // 页面在 vm 里跑，转成本域对象再比较
    const n = next; next = 0
    return Array.from({ length: n }, () => { seq++; return { local_path: '/local/p' + seq + '.jpg', size: 1000, mime: 'image/jpeg', client_asset_id: 'ca-' + seq, complete_command_id: 'cc-' + seq, owner_user_id: 'u1', owner_organization_id: 'A' } })
  }
  h.captureReturns = n => { next = n }
  h.failCreateOnce = error => { failure = error }
  Object.defineProperty(h, 'redirects', { get: () => h.navigations.filter(x => Array.isArray(x) && x[0] === 'redirectTo').map(x => x[1]) })
  Object.defineProperty(h, 'posts', { get: () => h.calls.filter(x => x[0] === 'POST').map(x => [x[1], x[2]]) })
  const p = mount('recognition/create/index.js', h.f, h.wx)
  p.onLoad({ species })
  p.onShow()
  await flush()
  p.h = h
  return p
}

// 选 2 张、关联第 1 口塘、备注“死了 20 条”
async function filled(options) {
  const p = await open(options)
  p.h.captureReturns(2); await p.choose(tap('source', 'camera'))
  p.unitChange({ detail: { value: '1' } })
  p.inputNote({ detail: { value: '死了 20 条' } })
  return p
}

test('发起页按剩余张数、强制原图选图', async () => {
  const p = await open({ species: 'lychee' }), h = p.h
  assert.equal(p.data.speciesOptions[p.data.speciesIndex].key, 'lychee')
  h.captureReturns(2); await p.choose(tap('source', 'camera'))
  assert.deepEqual(h.captures[0], [['camera'], ['image'], 3, null, { original: true }])
  h.captureReturns(3); await p.choose(tap('source', 'album'))
  assert.deepEqual(h.captures[1].slice(2), [1, null, { original: true }]); assert.equal(p.data.files.length, 3)
})

test('品种不在清单里时选第一个；关闭时显示暂未开放', async () => {
  assert.equal((await open({ species: 'koi' })).data.speciesIndex, 0)
  const off = await open({ config: config({ enabled: false }) }); assert.equal(off.data.disabled, true)
})

test('提交：上传、建任务、跳到结果页；请求体照约定', async () => {
  const p = await filled(), h = p.h
  await p.submit()
  assert.deepEqual(h.uploads.map(u => u[1]), ['kb_recognition', 'kb_recognition'])
  assert.deepEqual(h.posts.at(-1), ['/kb-recognition-jobs', { client_job_id: 'id-1', species_key: 'fish', asset_ids: ['asset-1', 'asset-2'], unit_id: 'unit-1', note: '死了 20 条' }])
  assert.deepEqual(h.redirects, ['/recognition/result/index?id=job-new'])
})

test('没网时照片留在页面，再点不重传已上传的照片、沿用同一个 client_job_id', async () => {
  const p = await filled(), h = p.h
  h.failCreateOnce(Object.assign(new Error('x'), { reason_code: 'NETWORK_ERROR' })); await p.submit()
  assert.equal(p.data.error, '网络不通，照片还在页面上，联网后再试'); assert.equal(p.data.files.length, 2)
  await p.submit()
  assert.equal(h.uploads.length, 2); assert.equal(h.posts.at(-1)[1].client_job_id, h.posts.at(-2)[1].client_job_id)
})

test('所选塘看不到了：提示并清空所选塘，照片保留', async () => {
  const p = await filled(), h = p.h
  h.failCreateOnce(httpError(404, 'KB_RECOGNITION_UNIT_NOT_FOUND')); await p.submit()
  assert.equal(p.data.error, '这个塘现在看不到了，请重新选择'); assert.equal(p.data.unitIndex, 0); assert.equal(p.data.files.length, 2)
  assert.deepEqual(h.redirects, [])
})

test('内容不一致（409）后再提交换一个新的 client_job_id', async () => {
  const p = await filled(), h = p.h
  h.failCreateOnce(httpError(409, 'COMMAND_PAYLOAD_CONFLICT')); await p.submit()
  assert.equal(p.data.error, '这次提交和上一次内容不一致，请重试')
  await p.submit()
  assert.notEqual(h.posts.at(-1)[1].client_job_id, h.posts.at(-2)[1].client_job_id)
})

test('config.caps.create=false 时不显示选图和开始识别', async () => {
  const q = await open({ config: config({ caps: { create: false, review: true } }) }); assert.equal(q.data.denied, true)
})

test('连点只提交一次；备注超过 200 字不提交', async () => {
  const p = await filled(), h = p.h
  await Promise.all([p.submit(), p.submit()]); assert.equal(h.posts.filter(x => x[0] === '/kb-recognition-jobs').length, 1)
  const q = await filled()
  q.inputNote({ detail: { value: 'a'.repeat(201) } }); await q.submit(); assert.equal(q.data.error, '备注不能超过 200 字')
  assert.equal(q.h.uploads.length, 0)
})

test('切换公司后迟到的结果不跳转', async () => {
  const p = await filled(), h = p.h
  let release
  h.f.files.upload = (file, kind) => { h.uploads.push([file, kind]); return new Promise(resolve => { release = () => resolve({ asset_id: 'asset-late' }) }) }
  const pending = p.submit(); await flush()
  h.current.generation += 1
  release(); await pending; await flush()
  assert.deepEqual(h.redirects, [])
  assert.equal(p.data.files[0].asset_id, undefined)
  assert.equal(h.posts.filter(x => x[0] === '/kb-recognition-jobs').length, 0)
})

test('配置读取失败：点重试、回到页面都会重新读', async () => {
  let fail = 2
  const p = await open({ config: () => { if (fail-- > 0) throw Object.assign(new Error('x'), { reason_code: 'NETWORK_ERROR' }); return config() } })
  assert.equal(p.data.loadFailed, true); assert.ok(p.data.error)
  await p.reload(); assert.equal(p.data.loadFailed, true)
  p.onShow(); await flush()
  assert.equal(p.data.loadFailed, false); assert.equal(p.data.error, ''); assert.ok(p.data.speciesOptions.length)
})

test('清单里有锦鲤时默认选锦鲤，不管入口带的是哪个品种', async () => {
  const species = [{ key: 'fish', name: '鱼类' }, { key: 'koi', name: '锦鲤' }]
  assert.equal((await open({ species: 'fish', config: config({ species }) })).data.speciesIndex, 1)
})

test('清单只有一项：不显示品种卡片，直接用这一项提交；多项照旧显示', async () => {
  const p = await filled({ species: 'fish', config: config({ species: [{ key: 'koi', name: '锦鲤' }] }) })
  assert.equal(p.data.showSpecies, false)
  await p.submit()
  assert.equal(p.h.posts.at(-1)[1].species_key, 'koi')
  assert.equal((await open()).data.showSpecies, true)
  const wxml = require('node:fs').readFileSync(require('node:path').join(__dirname, '../miniprogram/recognition/create/index.wxml'), 'utf8')
  assert.match(wxml, /<view wx:if="\{\{showSpecies\}\}" class="rec-card">\s*<view class="rc-title">品种<\/view>/)
})
