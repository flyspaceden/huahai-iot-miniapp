// 锦鲤拍鱼视频页：入队项文件顺序 [视频, 封面]、payload 带 media_kind/duration_s；连点只入队一条；
// 待传视频超 100MB 不入队；同步页视频项叫“鱼视频”、鱼照片项仍叫“鱼照片”。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { offline } = require('./production-page-harness')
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

const MB = 1024 * 1024
// 本机文件：照 files.save 的返回（带归属、大小）。
function localFile(f, extra = {}) {
  const s = f.session.snapshot()
  return { owner_auth_mode: modeOf(s), owner_user_id: s.userId, owner_organization_id: s.organizationId, name: '鱼的视频.mp4', size: 5 * MB, mime: 'video/mp4', client_asset_id: 'cv-1', complete_command_id: 'cc-v1', local_path: 'wxfile://usr/koi-1.mp4', device_capture_at: null, ...extra }
}
function captured(f, { device = false, videoSize = 5 * MB, coverSize = 40000 } = {}) {
  const at = device ? '2026-11-20T02:03:04.000Z' : null
  return {
    video: localFile(f, { size: videoSize, device_capture_at: at }),
    cover: localFile(f, { name: '视频封面.jpg', mime: 'image/jpeg', size: coverSize, client_asset_id: 'cc-cover', complete_command_id: 'cc-c1', local_path: 'wxfile://usr/koi-1.jpg', device_capture_at: at }),
    duration: 18, device_capture_at: at,
  }
}

function load(h, opts = {}) {
  const toasts = [], captures = []
  h.f.files.captureVideo = async (sourceType) => { captures.push(sourceType); return captured(h.f, { device: sourceType[0] === 'camera', ...opts }) }
  const filename = path.join(ROOT, 'koi/fish/video/index.js')
  let def
  const platform = { setNavigationBarTitle() {}, showToast: x => toasts.push(x.title), navigateBack: () => {}, redirectTo: () => {}, getNetworkType: ({ success }) => success({ networkType: 'none' }) }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx: platform, console, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = def
  p.data = structuredClone(p.data)
  p.setData = (values, cb) => { Object.assign(p.data, values); if (cb) cb() }
  p.onLoad({ fish_id: FISH, code: 'K-012' }); p.onShow()
  return { p, toasts, captures }
}
const queued = h => h.f.queue.list().filter(item => item.path === PHOTOS)

test('现场拍：入队一条，files 顺序 [视频, 封面]，payload 带 media_kind 和 duration_s', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const { p, captures, toasts } = load(h)
  await p.takeVideo()
  assert.equal(JSON.stringify(captures[0]), '["camera"]')
  assert.equal(p.data.source, 'DEVICE'); assert.equal(p.data.durationLabel, '0:18')
  p.save(); await flush()
  const items = queued(h)
  assert.equal(items.length, 1)
  const item = items[0]
  assert.equal(item.kind, 'record'); assert.equal(item.requiredAttachments, true)
  assert.deepEqual(item.files.map(x => x.mime), ['video/mp4', 'image/jpeg'])
  assert.deepEqual({ ...item.payload }, { taken_at: '2026-11-20T02:03:04.000Z', time_source: 'DEVICE', media_kind: 'VIDEO', duration_s: 18, client_command_id: item.id })
  assert.deepEqual(toasts, ['已保存，联网后自动上传'])
})

test('连点两次保存只入队一条', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const { p } = load(h)
  await p.pickAlbum()
  assert.equal(p.data.source, 'USER_REPORTED')
  p.save(); p.save(); await flush()
  assert.equal(queued(h).length, 1)
})

test('待传视频已 95MB 再加 8MB：提示 100MB、不入队', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  for (const size of [19 * MB, 19 * MB, 19 * MB, 19 * MB, 19 * MB]) {
    h.f.queue.add({ path: PHOTOS, payload: { taken_at: '2026-11-20T02:03:04.000Z', time_source: 'DEVICE', media_kind: 'VIDEO', duration_s: 10 }, files: [localFile(h.f, { size })], kind: 'record', requiredAttachments: true })
  }
  const { p } = load(h, { videoSize: 8 * MB - 40000 })
  await p.takeVideo()
  p.save(); await flush()
  assert.equal(p.data.error, '手机里待上传的视频已超过 100MB，请先联网上传再拍')
  assert.equal(queued(h).length, 5)
  assert.equal(p.data.saving, false)
})

// 同步页：从 wxml 取出标题表达式求值。
const syncWxml = fs.readFileSync(path.join(ROOT, 'pages/sync/index.wxml'), 'utf8')
const titleExpr = /<view class="sync-record-title">\{\{([\s\S]*?)\}\}<\/view>/.exec(syncWxml)[1]
const evalTitle = (expr, item, data) => new Function('item', 'eventNames', 'inventoryNames', 'return ' + expr)(item, data.eventNames || {}, data.inventoryNames || {})

test('同步页：视频项标题“鱼视频”，鱼照片项仍是“鱼照片”', async () => {
  const h = farm(() => { throw offline() }); h.online(false)
  const video = h.f.queue.add({ path: PHOTOS, payload: { taken_at: '2026-11-20T02:03:04.000Z', time_source: 'DEVICE', media_kind: 'VIDEO', duration_s: 18 }, files: [localFile(h.f)], kind: 'record', requiredAttachments: true })
  const photo = h.f.queue.add({ path: PHOTOS, payload: { taken_at: '2026-11-20T02:03:04.000Z', time_source: 'DEVICE', length_cm: null }, files: [localFile(h.f, { mime: 'image/jpeg' })], kind: 'record', requiredAttachments: true })
  const p = page('sync', h.f, {}); const raw = p.setData; p.setData = (v, cb) => { raw(v); if (cb) cb() }
  p.onLoad({}); p.reload()
  const videoView = p.data.list.items.find(x => x.id === video.id), photoView = p.data.list.items.find(x => x.id === photo.id)
  assert.equal(evalTitle(titleExpr, videoView, p.data), '鱼视频')
  assert.equal(evalTitle(titleExpr, photoView, p.data), '鱼照片')
})
