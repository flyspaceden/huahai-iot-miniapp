// 锦鲤拍鱼照片页：现场拍 / 相册选入离线队列、没网也能保存、联网补传、超时后查回执不重复登记、
// 20MB 和体长前端拦截、连点只入队一条；同步页鱼照片叫法 + 水产记录不变。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { offline, failure, deferred } = require('./production-page-harness')
const { page } = require('./page-harness')
const { modeOf } = require('../miniprogram/services/admin-auth')

const flush = async () => { for (let i = 0; i < 60; i++) await Promise.resolve() }
const ROOT = path.join(__dirname, '../miniprogram')
const FISH = 'fish-1'
const PHOTOS = '/koi/fish/' + FISH + '/photos'
const BOOT = { organization: { business_type: 'KOI' }, member: { permissions: ['photos.read', 'koi.fish.manage'] }, units: [] }

// 照 production-page-harness.farm，多给平台一个读文件接口（上传要读本机原件）；online(false) 时所有请求都按断网失败。
function farm(handler) {
  const stored = new Map(), requests = []
  let responder = handler, up = true
  const platform = {
    getStorageSync: k => structuredClone(stored.get(k)), setStorageSync: (k, v) => stored.set(k, structuredClone(v)),
    getFileSystemManager: () => ({ readFile: ({ success }) => success({ data: new Uint8Array([1, 2, 3, 4]).buffer }) }),
    request: options => {
      const url = new URL(options.url), route = url.pathname.replace(/^\/api\/iot\/farm\/v1\/organizations\/[^/]+/, '') + url.search
      requests.push({ path: route, method: options.method, body: options.data instanceof ArrayBuffer ? null : structuredClone(options.data) })
      Promise.resolve().then(() => { if (!up) throw offline(); return responder(route, options.method, options.data) })
        .then(data => options.success({ statusCode: 200, data: { data, trace_id: 'page-test' } }))
        .catch(error => error.reason_code === 'NETWORK_ERROR' ? options.fail({ errMsg: error.message }) : options.success({ statusCode: error.status || 503, data: { error: { reason_code: error.reason_code || 'TEST_ERROR', message: error.message } } }))
    },
  }
  const filename = path.join(ROOT, 'services/farm.js'), module = { exports: {} }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module, exports: module.exports, wx: platform, require: name => name === '../config' ? { apiBaseUrl: 'https://page-test.invalid/api/iot/farm/v1' } : require(path.resolve(path.dirname(filename), name)) }, { filename })
  const f = module.exports
  f.session.login({ user: { user_id: 'page-user' }, access_token: 'page-token' })
  f.session.select({}, { organization_id: 'company-a', name: '锦鲤场' })
  f.session.save('bootstrap', BOOT)
  return { f, requests, respond: next => { responder = next }, online: value => { up = value } }
}

// 正常后端：发票据 → 上传 → 完成 → 登记鱼照片。
function server(h, { post } = {}) {
  let assets = 0
  return (route, method) => {
    if (method === 'POST' && route === '/media/upload-tickets') { assets++; return { asset_id: 'asset-' + assets, upload_url: '/api/iot/farm/v1/organizations/company-a/media/asset-' + assets + '/content', upload_method: 'PUT' } }
    if (method === 'PUT') return {}
    if (method === 'POST' && /^\/media\/[^/]+\/complete$/.test(route)) return { upload_state: 'VERIFIED' }
    if (method === 'POST' && route === PHOTOS) return post ? post() : { photo_id: 'ph-1', fish_id: FISH, asset_id: 'asset-1', thumb_asset_id: 'thumb-1' }
    throw failure('RESOURCE_NOT_FOUND', 404)
  }
}

// 本机原件：照 files.capture 的返回（带归属、大小、拍摄时刻）。
function localFile(f, extra = {}) {
  const s = f.session.snapshot()
  return { owner_auth_mode: modeOf(s), owner_user_id: s.userId, owner_organization_id: s.organizationId, name: '现场照片.jpg', size: 4, mime: 'image/jpeg', client_asset_id: 'ca-1', complete_command_id: 'cc-1', local_path: 'wxfile://usr/koi-1.jpg', device_capture_at: null, ...extra }
}

// gate：传一个 deferred，capture 等它 resolve 才返回（模拟相机/相册打开期间页面 onHide）。
function load(h, { file, gate, network = 'wifi', backFails = false } = {}) {
  const toasts = [], backs = [], captures = [], redirects = []
  h.f.files.capture = async (...args) => { captures.push(args); if (gate) await gate.promise; return [file || localFile(h.f, { device_capture_at: args[0][0] === 'camera' ? '2026-11-20T02:03:04.000Z' : null })] }
  const filename = path.join(ROOT, 'koi/fish/photo/index.js')
  let def
  const platform = { setNavigationBarTitle() {}, showToast: x => toasts.push(x.title), navigateBack: x => { backs.push(x); if (backFails) x.fail({ errMsg: 'navigateBack:fail' }) }, redirectTo: x => redirects.push(x.url), getNetworkType: ({ success }) => success({ networkType: network }) }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx: platform, console, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = def
  p.data = structuredClone(p.data)
  p.setData = (values, cb) => { Object.assign(p.data, values); if (cb) cb() }
  p.onLoad({ fish_id: FISH, code: 'K-012' }); p.onShow()
  return { p, toasts, backs, captures, redirects, platform }
}
const queued = h => h.f.queue.list().filter(item => item.path === PHOTOS)

test('现场拍：入队一条鱼照片，时间用手机拍摄时刻，体长 48', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const { p, captures, toasts, backs } = load(h)
  assert.equal(p.data.guide.length, 5)
  await p.takePhoto()
  assert.equal(JSON.stringify(captures[0]), JSON.stringify([['camera'], ['image'], 1]))
  assert.equal(p.data.source, 'DEVICE')
  p.lengthInput({ detail: { value: '48' } })
  p.save(); await flush()
  const items = queued(h)
  assert.equal(items.length, 1)
  const item = items[0]
  assert.equal(item.kind, 'record'); assert.equal(item.requiredAttachments, true); assert.equal(item.files.length, 1)
  assert.deepEqual({ ...item.payload }, { taken_at: '2026-11-20T02:03:04.000Z', time_source: 'DEVICE', length_cm: 48, client_command_id: item.id })
  assert.equal(toasts.length, 1); assert.equal(backs.length, 1)
})

test('相册选：USER_REPORTED，taken_at 是选择器的值；选未来时间不能保存', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const { p, captures } = load(h)
  await p.pickAlbum()
  assert.equal(JSON.stringify(captures[0]), JSON.stringify([['album'], ['image'], 1]))
  assert.equal(p.data.source, 'USER_REPORTED')
  const future = new Date(Date.now() + 3 * 86400000).toISOString()
  p.timeChange({ detail: { value: future } })
  assert.match(p.data.error, /不能晚于/)
  p.save(); await flush()
  assert.equal(queued(h).length, 0)
  p.timeChange({ detail: { value: '2025-06-01T08:00:00.000Z' } })
  assert.equal(p.data.error, '')
  p.save(); await flush()
  const items = queued(h)
  assert.equal(items.length, 1)
  assert.equal(items[0].payload.time_source, 'USER_REPORTED')
  assert.equal(items[0].payload.taken_at, '2025-06-01T08:00:00.000Z')
  assert.equal(items[0].payload.length_cm, null)
})

test('没网：仍能入队并返回，不抛错；联网后补传依次 票据→上传→完成→登记，项变 SYNCED', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const { p, toasts, backs } = load(h)
  await p.takePhoto()
  p.save(); await flush()
  const [item] = queued(h)
  assert.ok(['LOCAL_ONLY', 'RETRYABLE_ERROR'].includes(item.state), item.state)
  assert.equal(p.data.error, ''); assert.equal(backs.length, 1); assert.equal(toasts.length, 1)

  h.online(true); h.respond(server(h)); h.requests.length = 0
  await h.f.queue.synchronize()
  const steps = h.requests.map(r => r.method + ' ' + r.path)
  assert.deepEqual(steps, ['POST /media/upload-tickets', 'PUT /media/asset-1/content', 'POST /media/asset-1/complete', 'POST ' + PHOTOS])
  assert.equal(h.requests[0].body.purpose, 'DOCUMENT')
  assert.equal(JSON.stringify(h.requests[3].body), JSON.stringify({ taken_at: '2026-11-20T02:03:04.000Z', time_source: 'DEVICE', length_cm: null, client_command_id: item.id, attachments: ['asset-1'] }))
  assert.equal(queued(h)[0].state, 'SYNCED')
})

test('第一次登记超时，再同步先查回执：回执存在就不再登记、不再上传', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const { p } = load(h)
  await p.takePhoto(); p.save(); await flush()
  const [item] = queued(h)
  h.online(true); h.respond(server(h, { post: () => { throw failure('UPSTREAM_TIMEOUT', 504) } }))
  await h.f.queue.synchronize()
  assert.equal(queued(h)[0].state, 'RETRYABLE_ERROR')
  assert.equal(h.requests.filter(r => r.method === 'POST' && r.path === PHOTOS).length, 1)

  const receipt = { photo_id: 'ph-1', fish_id: FISH, asset_id: 'asset-1', thumb_asset_id: 'thumb-1' }
  h.requests.length = 0
  h.respond((route, method) => { if (method === 'GET' && route === '/sync/receipts/' + item.id) return receipt; throw new Error('不应再发 ' + method + ' ' + route) })
  await h.f.queue.retry(item.id)
  assert.deepEqual(h.requests.map(r => r.method + ' ' + r.path), ['GET /sync/receipts/' + item.id])
  const done = queued(h)[0]
  assert.equal(done.state, 'SYNCED'); assert.equal(done.result.photo_id, 'ph-1')
})

test('21MB 照片提示且不入队；体长 0、151、48.25 被拦', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const big = load(h, { file: localFile(h.f, { size: 21000000 }) })
  await big.p.pickAlbum(); big.p.save(); await flush()
  assert.equal(big.p.data.error, '照片超过 20MB，请换一张')
  assert.equal(queued(h).length, 0)

  const { p } = load(h)
  await p.takePhoto()
  for (const bad of ['0', '151', '48.25']) {
    p.lengthInput({ detail: { value: bad } }); p.save(); await flush()
    assert.match(p.data.error, /体长/, bad)
  }
  assert.equal(queued(h).length, 0)
  p.lengthInput({ detail: { value: '150' } }); p.save(); await flush()
  assert.equal(queued(h).length, 1)
})

test('连点两次保存只入队一条', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const { p } = load(h)
  await p.takePhoto()
  p.save(); p.save(); await flush()
  assert.equal(queued(h).length, 1)
  assert.equal(p.data.saving, true)
})

// 同步页：从 wxml 取出标题表达式求值；去掉鱼照片前缀就是原来的表达式。
const syncWxml = fs.readFileSync(path.join(ROOT, 'pages/sync/index.wxml'), 'utf8')
const titleExpr = /<view class="sync-record-title">\{\{([\s\S]*?)\}\}<\/view>/.exec(syncWxml)[1]
const PREFIX = "item.koiFishPhoto?'鱼照片':"
const evalTitle = (expr, item, data) => new Function('item', 'eventNames', 'inventoryNames', 'return ' + expr)(item, data.eventNames || {}, data.inventoryNames || {})

test('同步页：鱼照片项标题“鱼照片”、可重试；水产作业记录标题和按钮不变', async () => {
  assert.ok(titleExpr.startsWith(PREFIX))
  const baseline = titleExpr.slice(PREFIX.length)
  const h = farm(() => { throw offline() }); h.online(false)
  h.f.session.save('bootstrap', { ...BOOT, member: { permissions: ['photos.read', 'koi.fish.manage', 'production.read'] } })
  const fish = h.f.queue.add({ path: PHOTOS, payload: { taken_at: '2026-11-20T02:03:04.000Z', time_source: 'DEVICE', length_cm: null }, files: [localFile(h.f)], kind: 'record', requiredAttachments: true })
  const event = h.f.queue.add({ path: '/production/events', payload: { event_type: 'FEED', feeds: [{ quantity_kg: '3' }] }, kind: 'record' })
  h.f.queue.update(fish.id, { state: 'RETRYABLE_ERROR', error: '网络中断' })
  h.f.queue.update(event.id, { state: 'RETRYABLE_ERROR', error: '网络中断' })
  const p = page('sync', h.f, {}); const raw = p.setData; p.setData = (v, cb) => { raw(v); if (cb) cb() }
  p.onLoad({}); p.reload()
  const fishView = p.data.list.items.find(x => x.id === fish.id), eventView = p.data.list.items.find(x => x.id === event.id)
  assert.equal(fishView.koiFishPhoto, true)
  assert.equal(evalTitle(titleExpr, fishView, p.data), '鱼照片')
  assert.equal(evalTitle(baseline, fishView, p.data), '业务记录')
  assert.equal(fishView.retryLabel, '重试同步')
  assert.equal(eventView.koiFishPhoto, false)
  assert.equal(evalTitle(titleExpr, eventView, p.data), evalTitle(baseline, eventView, p.data))
  assert.notEqual(evalTitle(titleExpr, eventView, p.data), '鱼照片')
  assert.equal(eventView.retryLabel, '重试同步')
  assert.equal(eventView.quantityLabel, '实际投喂 3 公斤')
  // 重试按钮按状态放行，不按路径判权限：鱼照片项点重试会真的去补传（这里仍没网，所以又回到可重试）。
  h.requests.length = 0
  await p.retry({ currentTarget: { dataset: { id: fish.id } } })
  assert.ok(h.requests.some(r => r.path === '/media/upload-tickets'))
  assert.equal(h.f.queue.list().find(x => x.id === fish.id).state, 'RETRYABLE_ERROR')
})

// 微信打开相机/相册时页面先 onHide、回来再 onShow：选图结果不能被丢掉。
for (const [name, action, source] of [['拍照', 'takePhoto', 'DEVICE'], ['从相册选', 'pickAlbum', 'USER_REPORTED']]) {
  test(name + '期间页面隐藏又显示：照片仍然出现在预览里', async () => {
    const h = farm(() => { throw offline() }); h.online(false)
    const gate = deferred()
    const { p } = load(h, { gate })
    const pending = p[action]()
    p.onHide()
    gate.resolve()
    p.onShow()
    await pending
    assert.equal(p.data.preview, 'wxfile://usr/koi-1.jpg')
    assert.equal(p.data.source, source)
    assert.equal(p.data.error, '')
  })
}

test('页面卸载后才回来的照片丢弃', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const gate = deferred()
  const { p } = load(h, { gate })
  const pending = p.takePhoto()
  p.onUnload(); gate.resolve(); await pending
  assert.equal(p.data.preview, '')
})

test('提示文案：离线“已保存，联网后自动上传”，在线“已保存，正在上传”', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const off = load(h, { network: 'none' })
  await off.p.takePhoto(); off.p.save(); await flush()
  assert.deepEqual(off.toasts, ['已保存，联网后自动上传'])
  const on = load(h, { network: 'wifi' })
  await on.p.takePhoto(); on.p.save(); await flush()
  assert.deepEqual(on.toasts, ['已保存，正在上传'])
})

test('读不到照片大小时提示重新选，不说超过 20MB', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const { p } = load(h, { file: localFile(h.f, { size: undefined }) })
  await p.pickAlbum(); p.save(); await flush()
  assert.equal(p.data.error, '读取不到照片大小，请重新选')
  assert.equal(queued(h).length, 0)
})

test('返回上一页失败时改去鱼详情页', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const { p, redirects } = load(h, { backFails: true })
  await p.takePhoto(); p.save(); await flush()
  assert.deepEqual(redirects, ['/koi/fish/detail/index?fish_id=' + FISH])
})
