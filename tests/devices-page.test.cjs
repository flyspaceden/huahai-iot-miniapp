// 设备与报修：清单（异常在前）、一键报修（可选说明与照片）、报修进度、权限与过期响应；我的塘卡片的设备摘要。
// 只用内存替身，不访问 HTTP、数据库或微信。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '../miniprogram')
const devices = require('../miniprogram/services/devices')

function load(route, farm, wxStub = {}) {
  let definition
  const saved = { Page: global.Page, wx: global.wx }
  global.Page = def => { definition = def }
  global.wx = { showToast() {}, navigateTo() {}, stopPullDownRefresh() {}, setNavigationBarTitle() {}, ...wxStub }
  const target = path.join(ROOT, route + '.js')
  const original = Module._load
  Module._load = function (request, parent, ...rest) {
    if (/\/services\/farm$/.test(request)) return farm
    return original.call(this, request, parent, ...rest)
  }
  try { delete require.cache[target]; require(target) } finally { Module._load = original; global.Page = saved.Page }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) }
  page.setData = function (patch) {
    for (const [key, value] of Object.entries(patch)) {
      if (key.includes('.')) { const [a, b] = key.split('.'); this.data[a] = { ...this.data[a], [b]: value } } else this.data[key] = value
    }
  }
  return page
}

function query(values) { return '?' + Object.keys(values).filter(k => values[k] !== '' && values[k] !== undefined && values[k] !== null).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(values[k])).join('&') }

const gateway = (id, extra) => ({ kind: 'GATEWAY', kind_label: '盒子', device_id: id, gateway_id: id, name: '1号盒', unit_id: 'u1', unit_name: '1号塘', installed: true, last_data_at: '2026-11-19T01:00:00Z', data_status: 'OFFLINE', data_status_label: '离线', needs_review: false, open_orders: 0, ...extra })
const sensor = (id, extra) => ({ kind: 'SENSOR', kind_label: '探头', device_id: id, gateway_id: 'g1', name: '溶氧探头', unit_id: 'u1', unit_name: '1号塘', installed: true, last_data_at: '2026-11-19T08:00:00Z', data_status: 'NORMAL', data_status_label: '正常', needs_review: false, open_orders: 0, ...extra })
const order = (id, device, status, extra) => ({ order_id: id, device_kind: 'GATEWAY', device_id: device, unit_id: 'u1', title: '盒子离线', detail: null, status, resolution: null, resolution_label: null, created_at: '2026-11-19T02:00:00Z', closed_at: null, version: 1, ...extra })

function farmStub(handler, permissions = { 'collection.read': true, 'photos.submit': true }) {
  const calls = [], toasts = []
  let n = 0, scope = { userId: 'me', organizationId: 'org1', generation: 1 }
  const respond = async (method, p, data) => { calls.push({ method, path: p, data }); return handler(method, p, data) }
  return {
    calls, toasts, setScope: s => { scope = s },
    session: { snapshot: () => scope, load: (key, fallback) => key === 'bootstrap' ? { units: [{ unit_id: 'u1', name: '1号塘' }] } : fallback, save() {} },
    requireCompany: () => true,
    permissions: () => permissions,
    displayError: e => e.message,
    uuid: () => 'cmd-' + (++n),
    query,
    items: r => (Array.isArray(r) ? r : (r && r.items) || []),
    api: { get: p => respond('GET', p), post: (p, data) => respond('POST', p, data) },
    files: {
      capture: async () => [{ local_path: '/tmp/a.jpg', client_asset_id: 'local-1', device_capture_at: '2026-11-19T09:00:00Z' }],
      upload: async () => ({ asset_id: 'asset-1' }),
    },
    alerts: { collectGrant() {} },
  }
}

test('services: board view puts problems first, maps repair progress, summarises each pond', () => {
  const board = { items: [gateway('g1'), sensor('s1'), sensor('s2', { unit_id: 'u2', unit_name: '2号塘', data_status: 'NO_DATA', data_status_label: '从未收到数据', last_data_at: null })] }
  const orders = [order('o-old', 'g1', 'DONE', { created_at: '2026-11-10T00:00:00Z', resolution_label: '修好了' }), order('o1', 'g1', 'IN_PROGRESS'), order('o2', 's1', 'DONE', { resolution_label: '检查没问题' })]
  const all = devices.boardView(board, orders, { now: Date.parse('2026-11-19T10:00:00Z') })
  assert.deepEqual(all.problems.map(d => d.device_id), ['g1', 's2'])
  assert.equal(all.problems[0].orderText, '维修中', '未完成的单优先于更早完成的')
  assert.equal(all.problems[0].canRepair, false, '已有未完成报修单就不再报修')
  assert.equal(all.problems[0].statusTone, 'crit')
  assert.equal(all.problems[1].lastText, '还没有收到数据')
  assert.equal(all.normal[0].orderText, '已完成 · 检查没问题')
  assert.equal(all.normal[0].canRepair, true)
  assert.equal(all.records.length, 3)
  const pond = devices.boardView(board, orders, { unitId: 'u2' })
  assert.deepEqual(pond.problems.map(d => d.device_id), ['s2'])
  assert.deepEqual(pond.records, [])
  const summary = devices.pondSummaries(board, [order('o1', 'g1', 'OPEN')])
  assert.equal(summary.u1.text, '设备 1 台异常 · 1 台已报修')
  assert.equal(summary.u1.tone, '')
  assert.equal(summary.u2.text, '设备 1 台异常 · 去报修')
  assert.equal(summary.u2.tone, 'warn')
  assert.equal(devices.canView({ 'collection.read': true }), true)
  assert.equal(devices.canView({}), false)
  // 请求体：标题必填，照片暂作说明附注（报修接口不收照片字段）
  const device = all.problems[1]
  assert.throws(() => devices.orderPayload(device, { title: '  ' }), /请写一句/)
  assert.deepEqual(devices.orderPayload(device, { title: '没数据', detail: '' }), { device_kind: 'SENSOR', device_id: 's2', title: '没数据', detail: null })
  const withPhoto = devices.orderPayload(device, { title: '没数据', detail: '线断了' }, ['p1'])
  assert.equal(withPhoto.detail, '线断了\n已拍现场照片 1 张（在本塘照片“异常”分类里）')
  assert.equal('photo_ids' in withPhoto, devices.ORDER_PHOTO_FIELD)
})

test('page: one-click repair with note and photo, then the device shows 已报修', async () => {
  let created = null
  const farm = farmStub((method, p, data) => {
    if (p === '/device-board') return { items: [gateway('g1'), sensor('s1')] }
    if (p === '/device-work-orders') {
      if (method === 'POST') { created = order('o9', data.device_id, 'OPEN', { title: data.title, detail: data.detail }); return created }
      return { items: created ? [created] : [] }
    }
    if (p === '/photos') return { photo_id: 'photo-1' }
    return {}
  })
  const page = load('pages/devices/index', farm)
  page.onLoad({ unit_id: 'u1' }); await page.onShow()
  assert.equal(page.data.unitName, '1号塘')
  assert.deepEqual(page.data.problems.map(d => d.device_id), ['g1'])
  page.openRepair({ currentTarget: { dataset: { id: 'g1' } } })
  assert.equal(page.data.form.title, '1号盒 离线')
  page.input({ currentTarget: { dataset: { field: 'detail' } }, detail: { value: '指示灯不亮' } })
  await page.addPhoto({ currentTarget: { dataset: { source: 'camera' } } })
  const photo = farm.calls.find(c => c.path === '/photos')
  assert.equal(photo.data.unit_id, 'u1')
  assert.equal(photo.data.category_code, 'ABNORMAL')
  assert.equal(page.data.photos[0].state, 'done')
  await page.submit()
  const post = farm.calls.find(c => c.method === 'POST' && c.path === '/device-work-orders')
  assert.equal(post.data.device_kind, 'GATEWAY')
  assert.equal(post.data.device_id, 'g1')
  assert.equal(post.data.title, '1号盒 离线')
  assert.match(post.data.detail, /^指示灯不亮\n已拍现场照片 1 张/)
  assert.ok(post.data.client_command_id)
  assert.equal(page.data.sheet, null)
  assert.equal(page.data.problems[0].orderText, '已报修')
  assert.equal(page.data.problems[0].canRepair, false)
  assert.equal(page.data.records[0].statusText, '已报修')
})

test('page: network failure keeps the form and retries with the same command id; 4xx gets a new one', async () => {
  let fail = { status: 0, message: '网络不通' }
  const farm = farmStub((method, p, data) => {
    if (p === '/device-board') return { items: [gateway('g1')] }
    if (p === '/device-work-orders' && method === 'POST') { if (fail) throw Object.assign(new Error(fail.message), { status: fail.status }); return order('o1', 'g1', 'OPEN') }
    if (p === '/device-work-orders') return { items: [] }
    return {}
  })
  const page = load('pages/devices/index', farm)
  page.onLoad({}); await page.onShow()
  page.openRepair({ currentTarget: { dataset: { id: 'g1' } } })
  await page.submit()
  assert.equal(page.data.sheetError, '网络不通')
  assert.ok(page.data.sheet, '失败时表单保留')
  await page.submit()
  const posts = () => farm.calls.filter(c => c.method === 'POST').map(c => c.data.client_command_id)
  assert.equal(posts()[0], posts()[1], '同内容重试沿用命令号')
  fail = { status: 404, message: 'x' }
  await page.submit()
  assert.equal(page.data.sheetError, '设备不存在，或不在你可以查看的塘里，请下拉刷新后再试')
  fail = null
  await page.submit()
  assert.notEqual(posts()[3], posts()[2], '明确被拒后换新号')
  assert.equal(page.data.sheet, null)
})

test('page: no permission reads nothing; 403 explains; stale reads after hide are dropped', async () => {
  const none = farmStub(() => ({}), {})
  const denied = load('pages/devices/index', none)
  denied.onLoad({}); await denied.onShow()
  assert.equal(none.calls.length, 0)
  assert.match(denied.data.error, /没有设备查看权限/)

  const forbidden = farmStub(() => { throw Object.assign(new Error('forbidden'), { status: 403 }) })
  const page = load('pages/devices/index', forbidden)
  page.onLoad({}); await page.onShow()
  assert.match(page.data.error, /没有设备查看或报修权限/)

  let release
  const slow = farmStub(p => (p === 'GET' ? null : null))
  slow.api.get = p => p === '/device-board' ? new Promise(r => { release = r }) : Promise.resolve({ items: [] })
  const hidden = load('pages/devices/index', slow)
  hidden.onLoad({}); const shown = hidden.onShow()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  hidden.onHide()
  release({ items: [gateway('g1')] }); await shown
  assert.deepEqual(hidden.data.problems, [], '离开后迟到的清单不写入')
  // 换公司后迟到的清单也不写入
  const other = farmStub(() => ({}))
  other.api.get = p => p === '/device-board' ? new Promise(r => { release = r }) : Promise.resolve({ items: [] })
  const switched = load('pages/devices/index', other)
  switched.onLoad({}); const loading = switched.onShow()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  other.setScope({ userId: 'me', organizationId: 'org2', generation: 2 })
  release({ items: [gateway('g1')] }); await loading
  assert.deepEqual(switched.data.problems, [])
})

test('ponds card shows a device summary that opens the pond device page; hidden without permission', async () => {
  const pondBoard = { items: [{ unit_id: 'u1', name: '1号塘', responsible: true, today: {}, cycle: { cycle_id: 'c1', species: '草鱼', days: 3, stock: null } }] }
  const make = permissions => {
    const navigations = [], paths = []
    const farm = {
      tab() {}, requireCompany: () => true, permissions: () => permissions, displayError: e => e.message,
      items: r => (r && r.items) || [],
      session: { load: (k, d) => d, save() {} },
      queue: { add() {}, synchronize: async () => {}, list: () => [], subscribe: () => () => {} },
      query,
      api: { get: async p => { paths.push(p); return p === '/device-board' ? { items: [gateway('g1')] } : p.startsWith('/device-work-orders') ? { items: [] } : pondBoard } },
    }
    return { farm, navigations, paths, page: load('pages/ponds/index', farm, { navigateTo: o => navigations.push(o.url) }) }
  }
  const allowed = make({ 'collection.read': true })
  await allowed.page.onShow()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  assert.equal(allowed.page.data.devicesReady, true)
  assert.equal(allowed.page.data.devices.u1.text, '设备 1 台异常 · 去报修')
  assert(allowed.paths.includes('/device-work-orders?status=ACTIVE'))
  allowed.page.openDevices({ currentTarget: { dataset: { unit: 'u1' } } })
  assert.deepEqual(allowed.navigations, ['/pages/devices/index?unit_id=u1'])
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/ponds/index.wxml'), 'utf8')
  assert.match(wxml, /devices\[item\.unit_id\]/)

  const hidden = make({ 'production.feed': true })
  await hidden.page.onShow()
  assert.equal(hidden.page.data.devicesReady, false)
  assert(!hidden.paths.includes('/device-board'), '没有设备查看权限不读设备清单')
})

test('devices page is registered and uses shared design pieces', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  assert(app.pages.includes('pages/devices/index'))
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/devices/index.wxml'), 'utf8')
  for (const tag of wxml.match(/<button\b[^>]*>/g)) assert.match(tag, /class="(btn btn-(primary|ghost)|ui-action)\b/, tag)
  assert.match(wxml, /class="ui-loading"/)
  assert.match(wxml, /<hh-empty /)
  const css = fs.readFileSync(path.join(ROOT, 'pages/devices/index.wxss'), 'utf8')
  assert.doesNotMatch(css, /#[0-9A-Fa-f]{3,6}\b/, '颜色只用令牌')
})
