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
      const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.')
      let node = this.data
      for (const part of parts.slice(0, -1)) node = node[part] = Array.isArray(node[part]) ? node[part].slice() : { ...node[part] }
      node[parts[parts.length - 1]] = value
    }
  }
  return page
}

function query(values) { return '?' + Object.keys(values).filter(k => values[k] !== '' && values[k] !== undefined && values[k] !== null).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(values[k])).join('&') }

const gateway = (id, extra) => ({ kind: 'GATEWAY', kind_label: '盒子', device_id: id, gateway_id: id, name: '1号盒', unit_id: 'u1', unit_name: '1号塘', installed: true, last_data_at: '2026-11-19T01:00:00Z', data_status: 'OFFLINE', data_status_label: '离线', needs_review: false, open_orders: 0, can_report: true, ...extra })
const sensor = (id, extra) => ({ kind: 'SENSOR', kind_label: '探头', device_id: id, gateway_id: 'g1', name: '溶氧探头', unit_id: 'u1', unit_name: '1号塘', installed: true, last_data_at: '2026-11-19T08:00:00Z', data_status: 'NORMAL', data_status_label: '正常', needs_review: false, open_orders: 0, can_report: true, ...extra })
const order = (id, device, status, extra) => ({ order_id: id, device_kind: 'GATEWAY', device_id: device, unit_id: 'u1', title: '盒子离线', detail: null, status, resolution: null, resolution_label: null, created_at: '2026-11-19T02:00:00Z', closed_at: null, version: 1, ...extra })

function farmStub(handler, permissions = { 'collection.read': true, 'photos.submit': true }) {
  const calls = [], toasts = []
  let n = 0, scope = { userId: 'me', organizationId: 'org1', generation: 1 }
  const respond = async (method, p, data) => { calls.push({ method, path: p, data }); return handler(method, p, data) }
  return {
    calls, toasts, setScope: s => { scope = s },
    session: { snapshot: () => scope, load: (key, fallback) => key === 'bootstrap' ? { units: [{ unit_id: 'u1', name: '1号塘' }] } : fallback, save() {} },
    requireCompany: () => true,
    isKoi: () => false, words: () => ({ unit: '塘' }), // 与 farm.js 一致：默认水产公司叫法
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
  const pond = devices.boardView(board, orders, { unitId: 'u2' })
  assert.deepEqual(pond.problems.map(d => d.device_id), ['s2'])
  assert.equal(pond.names.g1, '1号盒（1号塘）')
  const summary = devices.pondSummaries(board, [order('o1', 'g1', 'OPEN')])
  assert.equal(summary.u1.text, '设备 1 台异常 · 1 台已报修')
  assert.equal(summary.u1.tone, '')
  assert.equal(summary.u2.text, '设备 1 台异常 · 去报修')
  assert.equal(summary.u2.tone, 'warn')
  assert.equal(devices.canView({ 'collection.read': true }), true)
  assert.equal(devices.canView({ 'iot.telemetry.read': true }), true, '塘成员凭读数权限即可看本塘设备')
  assert.equal(devices.canView({ 'production.feed': true }), false)
  // can_report=false 的设备不给报修按钮，也不进卡片摘要
  const locked = devices.boardView({ items: [gateway('g7', { can_report: false })] }, [])
  assert.equal(locked.problems[0].canRepair, false)
  assert.deepEqual(devices.pondSummaries({ items: [gateway('g7', { can_report: false })] }, []), {})
  // 后端 open_orders>0 但报修单列表没带回来：仍显示已报修、不重复报修
  const opened = devices.boardView({ items: [gateway('g8', { open_orders: 1 })] }, [])
  assert.equal(opened.problems[0].orderText, '已报修')
  assert.equal(opened.problems[0].canRepair, false)
  // 请求体：标题必填，照片走 photo_ids，不再写进说明
  const device = all.problems[1]
  assert.throws(() => devices.orderPayload(device, { title: '  ' }), /请写一句/)
  assert.deepEqual(devices.orderPayload(device, { title: '没数据', detail: '' }), { device_kind: 'SENSOR', device_id: 's2', title: '没数据', detail: null })
  const withPhoto = devices.orderPayload(device, { title: '没数据', detail: '线断了' }, ['p1'])
  assert.deepEqual(withPhoto, { device_kind: 'SENSOR', device_id: 's2', title: '没数据', detail: '线断了', photo_ids: ['p1'] })
  assert.throws(() => devices.orderPayload(device, { title: 'x' }, ['1', '2', '3', '4', '5', '6', '7']), /最多 6 张/)
  // 后端错误码 → 可读说明
  const f = { displayError: e => e.message }
  assert.equal(devices.errorText(f, { status: 403, reason_code: 'SCOPE_FORBIDDEN' }), '只能给自己可见的塘里的设备报修')
  assert.equal(devices.errorText(f, { status: 404, reason_code: 'DEVICE_NOT_FOUND' }), '设备不存在或已不在本公司，请下拉刷新后再看')
  assert.equal(devices.errorText(f, { status: 409, reason_code: 'DEVICE_NOT_INSTALLED' }), '设备还没有装到塘里，请联系设备负责人报修')
  assert.equal(devices.errorText(f, { status: 422, reason_code: 'PHOTO_INVALID' }), '照片没有归到设备所在的塘，请移除照片后重拍，或不带照片报修')
  assert.equal(devices.errorText(f, { status: 500, message: '服务忙' }), '服务忙')
})

test('page: one-click repair with note and photo, then the device shows 已报修', async () => {
  let created = null
  const farm = farmStub((method, p, data) => {
    if (p === '/device-board?unit_id=u1') return { items: [gateway('g1'), sensor('s1')], scope: 'PONDS' }
    if (p.startsWith('/device-work-orders')) {
      if (method === 'POST') { created = order('o9', data.device_id, 'OPEN', { title: data.title, detail: data.detail, photo_ids: data.photo_ids }); return created }
      return { items: created ? [created] : [], total: created ? 1 : 0 }
    }
    if (p === '/photos') return { photo_id: 'photo-1' }
    return {}
  })
  const page = load('pages/devices/index', farm)
  page.onLoad({ unit_id: 'u1' }); await page.onShow()
  assert.equal(page.data.unitName, '1号塘')
  assert.deepEqual(page.data.lists.problems.items.map(d => d.device_id), ['g1'])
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
  assert.equal(post.data.detail, '指示灯不亮')
  assert.deepEqual(post.data.photo_ids, ['photo-1'])
  assert.ok(post.data.client_command_id)
  assert.equal(page.data.sheet, null)
  assert.equal(page.data.lists.problems.items[0].orderText, '已报修')
  assert.equal(page.data.lists.problems.items[0].canRepair, false)
  await page.switchTab({ detail: { type: 'pick', values: { tab: 'records' } } })
  assert.equal(farm.calls.at(-1).path, '/device-work-orders?limit=10&offset=0&unit_id=u1')
  const [record] = page.data.lists.records.items
  assert.equal(record.statusText, '已报修')
  assert.equal(record.deviceText, '1号盒（1号塘）')
  assert.equal(record.photoText, '附现场照片 1 张')
})

test('page: opens on 正常 when nothing needs handling; a refresh keeps the unsent form, the tab, the filter and the depth', async () => {
  const items = Array.from({ length: 30 }, (_, i) => sensor('s' + i, { unit_name: (i + 1) + '号塘', unit_id: 'u' + i })).concat(gateway('g1', { data_status: 'NORMAL' }))
  const farm = farmStub((method, p) => p === '/device-board' ? { items } : { items: [], total: 0 })
  const page = load('pages/devices/index', farm)
  page.onLoad({}); await page.onShow()
  assert.equal(page.data.tab, 'normal')
  assert.deepEqual(page.data.tabs.tabs[0].options.map(o => o.count), [0, 31, undefined])
  page.changeList({ currentTarget: { dataset: { list: 'normal' } }, detail: { type: 'pick', values: { kind: 'SENSOR' } } })
  page.onReachBottom()
  page.openRepair({ currentTarget: { dataset: { id: 's3' } } })
  page.input({ currentTarget: { dataset: { field: 'detail' } }, detail: { value: '线断了' } })
  await page.addPhoto({ currentTarget: { dataset: { source: 'camera' } } })
  page.onHide(); await page.onShow()
  assert.equal(page.data.tab, 'normal')
  assert.equal(page.data.lists.normal.items.length, 30)
  assert.equal(page.data.form.detail, '线断了')
  assert.equal(page.data.photos.length, 1)
})

test('page: network failure keeps the form and retries with the same command id; 4xx gets a new one', async () => {
  let fail = { status: 0, message: '网络不通' }
  const farm = farmStub((method, p, data) => {
    if (p === '/device-board') return { items: [gateway('g1')] }
    if (p === '/device-work-orders' && method === 'POST') { if (fail) throw Object.assign(new Error(fail.message), { status: fail.status, reason_code: fail.reason_code }); return order('o1', 'g1', 'OPEN') }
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
  fail = { status: 409, message: 'x', reason_code: 'DEVICE_NOT_INSTALLED' }
  await page.submit()
  assert.equal(page.data.sheetError, '设备还没有装到塘里，请联系设备负责人报修')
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
  assert.match(page.data.lists.problems.foot.text, /没有设备查看或报修权限/)

  let release
  const slow = farmStub(p => (p === 'GET' ? null : null))
  slow.api.get = p => p === '/device-board' ? new Promise(r => { release = r }) : Promise.resolve({ items: [] })
  const hidden = load('pages/devices/index', slow)
  hidden.onLoad({}); const shown = hidden.onShow()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  hidden.onHide()
  release({ items: [gateway('g1')] }); await shown
  assert.deepEqual(hidden.data.lists.problems.items, [], '离开后迟到的清单不写入')
  // 换公司后迟到的清单也不写入
  const other = farmStub(() => ({}))
  other.api.get = p => p === '/device-board' ? new Promise(r => { release = r }) : Promise.resolve({ items: [] })
  const switched = load('pages/devices/index', other)
  switched.onLoad({}); const loading = switched.onShow()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  other.setScope({ userId: 'me', organizationId: 'org2', generation: 2 })
  release({ items: [gateway('g1')] }); await loading
  assert.deepEqual(switched.data.lists.problems.items, [])
})

test('ponds card shows a device summary that opens the pond device page; hidden without permission', async () => {
  const pondBoard = { items: [{ unit_id: 'u1', name: '1号塘', responsible: true, today: {}, cycle: { cycle_id: 'c1', species: '草鱼', days: 3, stock: null } }] }
  const make = permissions => {
    const navigations = [], paths = []
    const farm = {
      tab() {}, requireCompany: () => true, permissions: () => permissions, displayError: e => e.message,
      items: r => (r && r.items) || [],
      session: { snapshot: () => ({ userId: 'me', organizationId: 'org1', generation: 1 }), load: (k, d) => d, save() {} },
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

  const member = make({ 'iot.telemetry.read': true })
  await member.page.onShow()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  assert.equal(member.page.data.devicesReady, true, '塘成员（只有读数权限）也有入口')

  const hidden = make({ 'production.feed': true })
  await hidden.page.onShow()
  assert.equal(hidden.page.data.devicesReady, false)
  assert(!hidden.paths.includes('/device-board'), '没有设备查看权限不读设备清单')
})

test('devices page is registered and uses shared design pieces', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  assert(app.pages.includes('pages/devices/index'))
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/devices/index.wxml'), 'utf8')
  for (const tag of wxml.match(/<button\b[^>]*>/g)) assert.match(tag, /class="(btn (\{\{[^}]*\}\}|btn-(primary|ghost))|ui-action)/, tag)
  assert.match(wxml, /<list-foot /, '读取中、没读出来、没有内容都由列表末尾说')
  const css = fs.readFileSync(path.join(ROOT, 'pages/devices/index.wxss'), 'utf8')
  assert.doesNotMatch(css, /#[0-9A-Fa-f]{3,6}\b/, '颜色只用令牌')
})

test('api: repair SCOPE_FORBIDDEN keeps company authorization; every other 403 still blocks it', async () => {
  const { createApi } = require('../miniprogram/services/api')
  let blocked = 0, reply
  const scope = { userId: 'me', organizationId: 'org1', generation: 1, token: 't' }
  const session = { snapshot: () => scope, logout() {}, blockAuthorization() { blocked++ } }
  const platform = { request: o => o.success(reply) }
  const api = createApi(platform, () => ({ apiBaseUrl: 'https://farm.example/api/iot/farm/v1' }), session)
  const forbid = reason => ({ statusCode: 403, data: { error: { reason_code: reason, message: '只能给自己可见的塘里的设备报修' } } })
  const call = async (p, reason, post) => { reply = forbid(reason); return (post ? api.post(p, {}) : api.get(p)).catch(e => e) }

  let error = await call('/device-work-orders', 'SCOPE_FORBIDDEN', true)
  assert.equal(error.reason_code, 'SCOPE_FORBIDDEN')
  assert.equal(error.status, 403)
  await call('/device-board?unit_id=u1', 'SCOPE_FORBIDDEN')
  await call('/device-work-orders?status=ACTIVE', 'SCOPE_FORBIDDEN')
  assert.equal(blocked, 0, '报修接口的 SCOPE_FORBIDDEN 不动公司授权')

  await call('/device-work-orders', 'PERMISSION_DENIED', true)
  assert.equal(blocked, 1, '报修接口的其他 403 照旧')
  await call('/alerts', 'SCOPE_FORBIDDEN')
  assert.equal(blocked, 2, '其他接口的 SCOPE_FORBIDDEN 照旧')
  await call('/device-boards-x', 'SCOPE_FORBIDDEN')
  assert.equal(blocked, 3, '只豁免这两个接口，不按前缀放宽')
})

test('member whitelist orders: server status_label preferred, 处理结果 shown when there is no resolution_note', () => {
  // 塘成员拿到的白名单字段（无 resolution_note / assignee_id / updated_by / version）
  const member = { order_id: 'm1', device_kind: 'GATEWAY', device_id: 'g1', unit_id: 'u1', title: '盒子离线', detail: null, photo_ids: ['p1', 'p2'], status: 'DONE', status_label: '已完成', resolution: 'FIXED', resolution_label: '修好了', created_at: '2026-11-19T02:00:00Z', closed_at: '2026-11-19T05:00:00Z', created_by_me: true }
  const view = devices.orderView(member, { g1: '1号盒（1号塘）' }, Date.parse('2026-11-19T10:00:00Z'))
  assert.equal(view.statusText, '已完成')
  assert.equal(view.noteLabel, '处理结果')
  assert.equal(view.noteText, '修好了')
  assert.equal(view.photoText, '附现场照片 2 张')
  assert.equal(view.deviceText, '1号盒（1号塘）')
  // 服务端标签优先于本地换算
  assert.equal(devices.orderView({ ...member, status: 'OPEN', status_label: '待处理', resolution: null, resolution_label: null }).statusText, '待处理')
  assert.equal(devices.orderView({ ...member, status: 'OPEN', status_label: undefined, resolution_label: null }).statusText, '已报修', '没有 status_label 时按状态换算')
  // 公司范围（设备负责人）仍有维修说明：优先显示
  const company = devices.orderView({ ...member, resolution_note: '换了电源适配器', assignee_id: 'x', version: 3 })
  assert.equal(company.noteLabel, '维修说明')
  assert.equal(company.noteText, '换了电源适配器')
  // 设备行进度也用服务端标签
  const row = devices.boardView({ items: [gateway('g1')] }, [member]).problems[0]
  assert.equal(row.orderText, '已完成 · 修好了')
  assert.equal(devices.orderView({ ...member, resolution_label: null, status: 'IN_PROGRESS', status_label: '维修中' }).noteText, '')
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/devices/index.wxml'), 'utf8')
  assert.match(wxml, /\{\{item\.noteLabel\}\}：\{\{item\.noteText\}\}/)
  // 页面与服务都不读白名单外的字段
  for (const file of ['services/devices.js', 'pages/devices/index.js', 'pages/devices/index.wxml', 'pages/ponds/index.js']) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\/\/.*$/gm, '')
    assert.doesNotMatch(src, /assignee_id|updated_by|\.version\b|updated_at/, file)
  }
})
