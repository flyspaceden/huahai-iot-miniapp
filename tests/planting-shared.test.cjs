// 种植记录分包（planting/）：共用换算 + 新建页提交重试不重复 + 列表作废二次确认。只用内存替身。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '../miniprogram')
const { needsMaterial, measuresFor, titleOf, buildBody, validate, recordView, occurredAt, VOID_CONFIRM } = require('../miniprogram/planting/shared')
const CID = '11111111-1111-4111-8111-111111111111'

test('施肥和打药才有“用了什么、用量”', () => {
  assert.equal(needsMaterial('FERTILIZE'), true)
  assert.equal(needsMaterial('SPRAY'), true)
  assert.equal(needsMaterial('PATROL'), false)
})
test('天气预警措施和标题', () => {
  assert.deepEqual(measuresFor({ kind: 'WEATHER', unit_type: null }).map((m) => m.value),
    ['DRAIN', 'REINFORCE', 'COLD_PROTECT', 'HEAT_PROTECT', 'FALSE_ALARM', 'OTHER'])
  assert.equal(titleOf({ kind: 'WATER', unit_type: 'FIELD' }), '土壤预警')
  assert.equal(titleOf({ kind: 'WATER', unit_type: 'POND' }), '水质预警')
})
test('提交体：非施肥打药不带用料', () => {
  assert.deepEqual(buildBody({ record_type: 'PATROL', material_name: '复合肥' }, CID).material_name, undefined)
  const body = buildBody({ record_type: 'FERTILIZE', day: '2026-12-07', time: '08:30', note: ' 东边两垄 ', material_name: '复合肥', material_amount: '25 公斤', photo_ids: ['p1'] }, CID)
  assert.deepEqual(body, { client_command_id: CID, record_type: 'FERTILIZE', occurred_at: '2026-12-07T08:30:00+08:00', note: '东边两垄', material_name: '复合肥', material_amount: '25 公斤', photo_ids: ['p1'] })
})
test('时间只能补记 30 天内、不能填将来；作废文案；北京时间显示', () => {
  const now = Date.parse('2026-12-07T02:00:00Z') // 北京时间 10:00
  assert.throws(() => validate({ record_type: 'PATROL', day: '2026-12-07', time: '11:00' }, now), /不能晚于现在/)
  assert.throws(() => validate({ record_type: 'PATROL', day: '2026-11-01', time: '10:00' }, now), /30 天/)
  assert.throws(() => validate({ record_type: '', day: '2026-12-07', time: '09:00' }, now), /做了什么/)
  assert.doesNotThrow(() => validate({ record_type: 'PATROL', day: '2026-12-07', time: '09:00' }, now))
  assert.equal(occurredAt('2026-12-07', '09:00'), '2026-12-07T09:00:00+08:00')
  assert.equal(VOID_CONFIRM, '作废后不能恢复，保险公司和报告里都不会再显示这条记录')
  const view = recordView({ record_id: 'r1', record_type: 'SPRAY', type_label: '打药', occurred_at: '2026-12-07T00:30:00+00:00', material_name: '吡虫啉', material_amount: '2 瓶', photos: [{ photo_id: 'p1' }], recorder_name: '示例员工', voided: false }, now)
  assert.equal(view.timeText, '12月7日 08:30')
  assert.equal(view.materialText, '吡虫啉 · 2 瓶')
  assert.equal(view.photoText, '1 张照片')
})

function load(route, farm, wxStub = {}) {
  let definition
  global.Page = def => { definition = def }
  global.wx = { showToast() {}, navigateBack() {}, stopPullDownRefresh() {}, setNavigationBarTitle() {}, ...wxStub }
  const target = path.join(ROOT, route + '.js')
  const original = Module._load
  Module._load = function (request, parent, ...rest) {
    if (/\/services\/farm$/.test(request)) return farm
    return original.call(this, request, parent, ...rest)
  }
  try { delete require.cache[target]; require(target) } finally { Module._load = original }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) }
  page.setData = function (v) { for (const [key, value] of Object.entries(v)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let t = this.data; for (const k of parts.slice(0, -1)) t = t[k]; t[parts.at(-1)] = value } }
  return page
}
function farmStub(handler, permissions) {
  const calls = [], routes = []
  let n = 0
  const respond = async (method, p, data) => { calls.push({ method, path: p, data }); return handler(method, p, data) }
  return {
    calls, routes,
    session: { snapshot: () => ({ userId: 'me', organizationId: 'org1', generation: 1 }), load: (key, fallback) => key === 'bootstrap' ? { units: [{ unit_id: 'f1', name: '东边那块地', unit_type: 'FIELD' }] } : fallback },
    requireCompany: () => true, permissions: () => permissions, displayError: e => e.message, uuid: () => 'cmd-' + (++n),
    query: v => '?' + Object.keys(v).filter(k => v[k] !== '' && v[k] !== undefined && v[k] !== null).map(k => k + '=' + encodeURIComponent(v[k])).join('&'),
    route: url => routes.push(url),
    api: { get: p => respond('GET', p), post: (p, data) => respond('POST', p, data) },
  }
}

test('新建：网络失败后再点提交用同一个命令编号；照片归到这块地、类别普通照片', async () => {
  let fail = true
  const farm = farmStub((method, p, data) => {
    if (p === '/photos') return { photo_id: 'ph1' }
    if (p === '/units/f1/planting-records') { if (fail) { fail = false; throw Object.assign(new Error('网络不可用'), { reason_code: 'NETWORK_ERROR' }) } return { record_id: 'r1' } }
    throw new Error('unexpected ' + p)
  }, { 'production.observation': true, 'photos.submit': true })
  farm.files = { capture: async () => [{ local_path: '/tmp/a.jpg', client_asset_id: 'c1' }], upload: async () => ({ asset_id: 'as1' }) }
  let back = 0
  const page = load('planting/new/index', farm, { navigateBack: () => { back++ } })
  page.onLoad({ unit_id: 'f1' })
  page.onShow()
  page.pickType({ currentTarget: { dataset: { code: 'FERTILIZE' } } })
  assert.equal(page.data.material, true)
  page.materialNameInput({ detail: { value: '复合肥' } })
  await page.addPhoto({ currentTarget: { dataset: { source: 'album' } } })
  const photo = farm.calls.find(c => c.path === '/photos').data
  assert.equal(photo.unit_id, 'f1'); assert.equal(photo.category_code, 'NORMAL')
  await page.submit()
  assert.match(page.data.error, /内容不变再点一次提交不会重复记录/)
  await page.submit()
  const posts = farm.calls.filter(c => c.path === '/units/f1/planting-records')
  assert.equal(posts.length, 2)
  assert.equal(posts[0].data.client_command_id, posts[1].data.client_command_id)
  assert.deepEqual(posts[1].data.photo_ids, ['ph1'])
  assert.equal(posts[1].data.material_name, '复合肥')
  assert.equal(back, 1)
})

test('列表：作废前二次确认，取消不发请求；确认后从默认列表移除', async () => {
  const row = { record_id: 'r1', unit_id: 'f1', record_type: 'PATROL', type_label: '巡园', occurred_at: '2026-12-07T00:30:00+00:00', photos: [], voided: false }
  const farm = farmStub((method, p) => {
    if (method === 'GET' && p.startsWith('/units/f1/planting-records')) return { items: [row], next_cursor: null }
    if (method === 'POST' && p === '/units/f1/planting-records/r1/void') return { ...row, voided: true }
    throw new Error('unexpected ' + p)
  }, { 'production.read': true, 'production.observation': true })
  let answer = false, shown = ''
  const page = load('planting/list/index', farm, { showModal: o => { shown = o.content; o.success({ confirm: answer }) } })
  page.onLoad({ unit_id: 'f1' })
  await page.onShow()
  assert.equal(page.data.list.items.length, 1)
  assert.equal(page.data.canPhotos, false, '没有照片查看权限只显示张数')
  assert.equal(farm.calls[0].path, '/units/f1/planting-records?limit=20&offset=0')
  await page.voidRecord({ currentTarget: { dataset: { id: 'r1' } } })
  assert.equal(shown, '作废后不能恢复，保险公司和报告里都不会再显示这条记录')
  assert(!farm.calls.some(c => c.method === 'POST'))
  answer = true
  await page.voidRecord({ currentTarget: { dataset: { id: 'r1' } } })
  assert.equal(page.data.list.items.length, 0)
  await page.toggleVoided()
  assert.match(farm.calls[farm.calls.length - 1].path, /include_voided=true/)
})

test('列表：滑到底接着取，按类型和时间筛；作废只拿掉那一行，不整列重读', async () => {
  const all = Array.from({ length: 65 }, (_, i) => ({ record_id: 'r' + i, record_type: 'SPRAY', type_label: '打药', occurred_at: '2026-12-07T00:30:00Z', photos: [], voided: false, can_void: true }))
  const farm = farmStub((method, p, data) => {
    if (method === 'POST') return { ...all[0], voided: true }
    const q = new URLSearchParams(p.split('?')[1]), at = Number(q.get('offset')), limit = Number(q.get('limit'))
    assert(limit <= 50, '接口一批最多 50')
    return { items: all.slice(at, at + limit), next_cursor: null, total: all.length }
  }, { 'production.read': true, 'production.observation': true })
  const page = load('planting/list/index', farm, { showModal: o => o.success({ confirm: true }) })
  page.onLoad({ unit_id: 'f1' })
  await page.onShow(); await page.onReachBottom(); await page.onReachBottom()
  assert.equal(page.data.list.items.length, 60)
  await page.onShow(); assert.equal(page.data.list.items.length, 60, '返回后还是这么多条')
  const before = farm.calls.length
  await page.voidRecord({ currentTarget: { dataset: { id: 'r0' } } })
  assert.equal(page.data.list.items.length, 59); assert.equal(page.data.list.bar.total, '64 条'); assert.equal(farm.calls.length, before + 1)
  await page.changeList({ currentTarget: { dataset: { list: 'list' } }, detail: { type: 'pick', values: { record_type: 'SPRAY', time: '2026-12-01~2026-12-20' } } })
  assert.equal(farm.calls.at(-1).path, '/units/f1/planting-records?limit=20&offset=0&record_type=SPRAY&date_from=2026-12-01&date_to=2026-12-20')
})

test('列表：“作废”只在后端给 can_void 的记录上出，别人的记录点了也不发请求', async () => {
  const mine = { record_id: 'r1', unit_id: 'f1', record_type: 'PATROL', type_label: '巡园', occurred_at: '2026-12-07T00:30:00+00:00', photos: [], voided: false, can_void: true }
  const theirs = { ...mine, record_id: 'r2', can_void: false }
  const farm = farmStub((method, p) => {
    if (method === 'GET' && p.startsWith('/units/f1/planting-records')) return { items: [mine, theirs], next_cursor: null }
    throw new Error('unexpected ' + method + ' ' + p)
  }, { 'production.read': true, 'production.observation': true })
  const page = load('planting/list/index', farm, { showModal: o => o.success({ confirm: true }) })
  page.onLoad({ unit_id: 'f1' })
  await page.onShow()
  assert.deepEqual(page.data.list.items.map(i => i.canVoid), [true, false])
  await page.voidRecord({ currentTarget: { dataset: { id: 'r2' } } })
  assert(!farm.calls.some(c => c.method === 'POST'))
  // 旧接口没有 can_void：按没作废显示，后端把关
  assert.equal(recordView({ ...mine, can_void: undefined }).canVoid, true)
  assert.equal(recordView({ ...mine, voided: true }).canVoid, false)
  const wxml = require('fs').readFileSync(path.join(ROOT, 'planting/list/index.wxml'), 'utf8')
  assert.match(wxml, /canRecord && item\.canVoid/)
})

test('新建页照片的“×”放在半透明深色底上，点按区域仍是 88rpx', () => {
  const fs = require('fs')
  const wxss = fs.readFileSync(path.join(ROOT, 'planting/new/index.wxss'), 'utf8')
  assert.match(wxss, /\.photo-remove\{[^}]*width:88rpx;height:88rpx/)
  assert.match(wxss, /\.photo-remove-icon\{[^}]*background:rgba\(0,0,0,\.55\)/)
  assert.match(fs.readFileSync(path.join(ROOT, 'planting/new/index.wxml'), 'utf8'), /<view class="photo-remove-icon">×<\/view>/)
})

test('列表：作废接口回假值时，已作废行保留原标题、时间和用料', async () => {
  const row = { record_id: 'r1', unit_id: 'f1', record_type: 'FERTILIZE', type_label: '施肥', occurred_at: '2026-12-07T00:30:00+00:00', material_name: '复合肥', material_amount: '25 公斤', photos: [], voided: false, can_void: true }
  const farm = farmStub((method, p) => {
    if (method === 'GET' && p.startsWith('/units/f1/planting-records')) return { items: [row], next_cursor: null }
    if (method === 'POST' && p === '/units/f1/planting-records/r1/void') return null
    throw new Error('unexpected ' + p)
  }, { 'production.read': true, 'production.observation': true })
  const page = load('planting/list/index', farm, { showModal: o => o.success({ confirm: true }) })
  page.onLoad({ unit_id: 'f1' })
  await page.onShow()
  page.data.showVoided = true  // 显示已作废时，作废后的行留在列表里
  const before = page.data.list.items[0]
  await page.voidRecord({ currentTarget: { dataset: { id: 'r1' } } })
  const after = page.data.list.items[0]
  assert.equal(after.voided, true)
  assert.equal(after.canVoid, false)
  assert.equal(after.title, '施肥')
  assert.equal(after.timeText, before.timeText)
  assert.equal(after.materialText, '复合肥 · 25 公斤')
})
