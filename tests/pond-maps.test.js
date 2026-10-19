const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { farm, page, failure, deferred } = require('./production-page-harness')

const mapA = { map_id: 'map-a', station_id: 'base-a', asset_id: 'asset-a', title: '青禾基地塘图', version: 1 }
const mapB = { map_id: 'map-b', station_id: 'base-b', asset_id: 'asset-b', title: '山川基地塘图', version: 1 }
const items = [
  { item_id: 'one', code_text: '0034', area_text: '24亩', area_value: '24', area_unit: '亩', bbox: [.1, .2, .4, .5], state: 'AUTO_CREATED', reason_codes: [], uncertainties: [], can_open_unit: true, matched_unit: { unit_id: 'unit-a', code: '0034', area_value: '24', area_unit: '亩' } },
  { item_id: 'two', code_text: '0035', area_text: '25.5亩', area_value: '25.5', area_unit: '亩', bbox: [.5, .2, .9, .5], state: 'NEEDS_REVIEW', reason_codes: ['AREA_CONFLICT', 'DEFAULT_GROUP_REQUIRED', 'UNKNOWN_INTERNAL_CODE'], uncertainties: [], can_open_unit: false, matched_unit: { unit_id: 'unit-b', code: '0035', area_value: '22', area_unit: '亩' } },
  { item_id: 'unclear', code_text: null, area_text: null, area_value: null, area_unit: null, bbox: [110, 20, 111, 21], state: 'NEEDS_REVIEW', reason_codes: ['UNREADABLE_CODE'], uncertainties: ['MODEL_EXCERPTS_UNVERIFIED'], matched_unit: null }
]
const optionResult = { stations: [{ station_id: 'base-a', name: '青禾基地' }, { station_id: 'base-b', name: '山川基地' }], groups: [], capabilities: { upload: false, analyze: false, resolve: false } }
function response(route, method) {
  if (route === '/pond-maps/options') return optionResult
  if (route.startsWith('/pond-maps?')) return { items: [mapA, mapB], has_more: false, next_cursor: null }
  if (route === '/pond-maps/map-a') return { map: mapA, items, latest_job: { state: 'SUCCEEDED' } }
  if (route === '/pond-maps/map-b') return { map: mapB, items: [], latest_job: null }
  if (/^\/media\/asset-[ab]\/access-url$/.test(route) && method === 'POST') return { url: '/api/iot/farm/v1/media/private/synthetic' }
  throw new Error('Unexpected fixture route: ' + route)
}
function bootstrap(h, capability = true) { h.f.session.save('bootstrap', { member: { permissions: [] }, capabilities: capability === undefined ? {} : { pond_maps: capability } }) }
function scene(handler = response, capability = true) {
  const h = farm(handler), downloads = [], previews = []
  bootstrap(h, capability)
  h.f.session.save('unit', { unit_id: 'original-work-unit' })
  h.f.queue.add({ path: '/photos', kind: 'photo', payload: { note: 'kept original' }, files: [{ local_path: '/kept/original.png' }] })
  const queue = JSON.stringify([...h.stored.entries()].filter(([key]) => key.includes('queue:')))
  h.f.setUnit = () => assert.fail('塘图查看不能切换当前作业塘')
  const p = page('pondMaps', h.f, { downloadFile: options => downloads.push(options), previewImage: options => { previews.push(options); options.success({}) } })
  p.onLoad({})
  return { ...h, p, downloads, previews, unchanged: () => assert.equal(JSON.stringify([...h.stored.entries()].filter(([key]) => key.includes('queue:'))), queue) }
}
const select = (p, id) => p.chooseItem({ currentTarget: { dataset: { id } } })
const stationEvent = (p, index) => ({ currentTarget: { dataset: { ticket: p.data.stationPickerTicket, index } } })

test('服务端规范塘号去掉号标记展示，保留前导零及原文搜索，不改变当前作业塘', async () => {
  const row = { ...items[0], code_text: '0034#', normalized_code: '0034', source_text: '0034# 24亩', matched_unit: null, can_open_unit: false, state: 'NEEDS_REVIEW', reason_codes: ['RESULT_FORMAT_REQUIRES_REVIEW'] }
  const before = JSON.stringify(row)
  const h = scene((route, method) => route === '/pond-maps/map-a' ? { map: mapA, items: [row], latest_job: null } : response(route, method))
  await h.p.reload(); await h.p.openMap('map-a'); select(h.p, 'one')
  assert.equal(h.p.data.selectedItem.codeDisplay, '0034')
  assert.equal(h.p.data.selectedItem.originalCode, '0034#')
  assert.equal(h.p.data.selectedItem.source_text, '0034# 24亩')
  assert.equal(h.p.data.selectedItem.issueDisplay, '识别信息不完整，需核对')
  h.p.search({ detail: { value: '0034#' } }); assert.equal(h.p.data.filteredItems.length, 1)
  h.p.search({ detail: { value: '0034' } }); assert.equal(h.p.data.filteredItems.length, 1)
  assert.equal(JSON.stringify(row), before); h.unchanged()
})
function selectStation(p, index) { p.openStationPicker(); p.chooseStationDraft(stationEvent(p, index)); p.confirmStationPicker(stationEvent(p)) }
async function waitFor(check) { for (let i = 0; i < 60 && !check(); i++) await Promise.resolve(); assert(check(), 'expected asynchronous callback boundary') }

test('公司塘图只读，精确bool才进入生产详情，保留塘号、原图面积和档案面积', async () => {
  const h = scene(); await h.p.reload(); await h.p.openMap('map-a')
  assert.equal(h.p.data.filteredItems[0].codeDisplay, '0034')
  select(h.p, 'two'); assert.equal(h.p.data.selectedItem.registeredArea, '22 亩'); assert.equal(h.p.data.selectedItem.canOpen, false)
  assert.match(h.p.data.selectedItem.issueDisplay, /图中面积与档案不同/)
  assert(!h.p.data.selectedItem.issueDisplay.includes('DEFAULT_')); assert(!h.p.data.selectedItem.issueDisplay.includes('UNKNOWN_'))
  h.p.openProduction(); assert.equal(h.routes.length, 0)
  select(h.p, 'one'); assert.match(h.p.data.boxStyle, /left:10%;top:20%/)
  h.p.openProduction(); assert.deepEqual(h.routes, ['/pages/unit/index?unit_id=unit-a'])
  assert(h.requests.every(request => request.method === 'GET' || request.path.endsWith('/access-url')))
  assert(!h.requests.some(request => request.path.includes('/units/')))
  assert.equal(h.f.selectedUnit().unit_id, 'original-work-unit'); h.unchanged()
})

test('按基地筛图、按塘号搜索，未识别值和非图内坐标不造数据', async () => {
  const h = scene(); await h.p.reload()
  selectStation(h.p, 2); assert.deepEqual(Array.from(h.p.data.filteredMaps, row => row.map_id), ['map-b'])
  selectStation(h.p, 0); await h.p.openMap('map-a')
  h.p.search({ detail: { value: '0035' } }); assert.deepEqual(Array.from(h.p.data.filteredItems, row => row.item_id), ['two'])
  select(h.p, 'two'); h.p.search({ detail: { value: '' } }); select(h.p, 'unclear')
  assert.equal(h.p.data.boxStyle, ''); assert.equal(h.p.data.selectedItem.codeDisplay, '塘号待核对'); assert.equal(h.p.data.selectedItem.areaDisplay, '面积待核对')
  assert.equal(h.p.data.selectedItem.canOpen, false); h.unchanged()
})

test('基地选择草稿取消不筛图，确认后才生效；再次打开保留已确认项', async () => {
  const h = scene(); await h.p.reload(); await h.p.openMap('map-a')
  const before = h.requests.length
  h.p.openStationPicker(); h.p.chooseStationDraft(stationEvent(h.p, 2))
  assert.equal(h.p.data.stationDraftIndex, 2); assert.equal(h.p.data.stationIndex, 0); assert.equal(h.p.data.filteredMaps.length, 2)
  h.p.cancelStationPicker(stationEvent(h.p)); assert.equal(h.p.data.stationPickerOpen, false); assert.equal(h.p.data.stationDraftIndex, 0); assert.equal(h.p.data.currentMap.map_id, 'map-a')
  selectStation(h.p, 1); assert.equal(h.p.data.stationId, 'base-a'); assert.equal(h.p.data.currentMap.map_id, 'map-a')
  h.p.openStationPicker(); assert.equal(h.p.data.stationDraftIndex, 1)
  h.p.chooseStationDraft(stationEvent(h.p, 2)); h.p.confirmStationPicker(stationEvent(h.p))
  assert.equal(h.p.data.stationIndex, 2); assert.equal(h.p.data.filteredMaps[0].map_id, 'map-b'); assert.equal(h.p.data.currentMap, null)
  selectStation(h.p, 0); assert.equal(h.p.data.stationId, ''); assert.equal(h.p.data.filteredMaps.length, 2)
  assert.equal(h.requests.length, before, '基地选择仅筛选已读塘图，不新增数据访问'); h.unchanged()
})

test('切公司清空选择弹层及旧基地名，旧确认或取消事件不能操作新公司弹层', async () => {
  const h = scene(), fresh = deferred(); await h.p.reload(); selectStation(h.p, 1)
  h.p.openStationPicker(); h.p.chooseStationDraft(stationEvent(h.p, 2)); const oldEvent = stationEvent(h.p, 1)
  h.f.session.select({ access_token: 'synthetic-b-token' }, { organization_id: 'company-b', name: '公司B' }); bootstrap(h)
  h.p.confirmStationPicker(oldEvent); assert.equal(h.p.data.stationId, 'base-a', '失效旧事件不能改变已确认选择')
  h.respond(route => route === '/pond-maps/options' ? fresh.promise : { items: [], has_more: false, next_cursor: null })
  const pending = h.p.reload()
  assert.equal(h.p.data.stationPickerOpen, false); assert.equal(h.p.data.stationDraftIndex, 0); assert.equal(h.p.data.stationIndex, 0)
  assert.deepEqual(Array.from(h.p.data.stationOptions, row => row.name), ['全部基地'])
  fresh.resolve({ stations: [{ station_id: 'new-base', name: '新公司基地' }] }); await pending
  assert.equal(h.p.data.stationId, ''); assert.equal(h.p.data.stationIndex, 0)
  h.p.openStationPicker(); h.p.chooseStationDraft(oldEvent); h.p.confirmStationPicker(oldEvent); h.p.cancelStationPicker(oldEvent)
  assert.equal(h.p.data.stationPickerOpen, true); assert.equal(h.p.data.stationDraftIndex, 0); assert.equal(h.p.data.stationId, '')
  assert.deepEqual(Array.from(h.p.data.stationOptions, row => row.name), ['全部基地', '新公司基地']); h.unchanged()
})

for (const leave of ['onHide', 'onUnload', 'clearReads']) test(leave + '关闭基地弹层并丢弃草稿，迟到选择不能恢复弹层', async () => {
  const h = scene(); await h.p.reload(); h.p.openStationPicker(); h.p.chooseStationDraft(stationEvent(h.p, 2))
  const oldEvent = stationEvent(h.p, 1)
  h.p[leave](); h.p.chooseStationDraft(oldEvent); h.p.confirmStationPicker(oldEvent)
  assert.equal(h.p.data.stationPickerOpen, false); assert.equal(h.p.data.stationDraftIndex, 0); assert.equal(h.p.data.stationId, ''); h.unchanged()
})

test('弹层打开时失权关闭并清除基地名，随后确认不能恢复已清数据', async () => {
  const h = scene(); await h.p.reload(); h.p.openStationPicker(); h.p.chooseStationDraft(stationEvent(h.p, 2)); const event = stationEvent(h.p)
  h.respond(() => { throw failure('SCOPE_FORBIDDEN', 403) }); await h.p.openMap('map-a')
  h.p.confirmStationPicker(event)
  assert.equal(h.p.data.available, false); assert.equal(h.p.data.stationPickerOpen, false); assert.equal(h.p.data.stationDraftIndex, 0)
  assert.deepEqual(Array.from(h.p.data.stationOptions, row => row.name), ['全部基地']); h.unchanged()
})

test('确认筛到另一基地后，原基地尚未返回的塘图不能再次显示或申请签链', async () => {
  const late = deferred(), h = scene((route, method) => route === '/pond-maps/map-a' ? late.promise : response(route, method))
  await h.p.reload(); const pending = h.p.openMap('map-a'); selectStation(h.p, 2)
  late.resolve(response('/pond-maps/map-a', 'GET')); await pending
  assert.equal(h.p.data.stationId, 'base-b'); assert.equal(h.p.data.currentMap, null); assert.equal(h.p.data.selectedMapId, ''); assert.equal(h.p.data.detailLoading, false)
  assert(!h.requests.some(row => row.path === '/media/asset-a/access-url')); h.unchanged()
})

test('真实分页去重并完成，筛选尚未加载基地时仍保留更多入口', async () => {
  const h = scene((route, method) => route === '/pond-maps?limit=50' ? { items: [mapA], has_more: true, next_cursor: 'next' } : route.endsWith('cursor=next') ? { items: [mapA, mapB], has_more: false, next_cursor: null } : response(route, method))
  await h.p.reload(); selectStation(h.p, 2); assert.equal(h.p.data.filteredMaps.length, 0); assert.equal(h.p.data.hasMore, true)
  await h.p.more(); assert.deepEqual(Array.from(h.p.data.maps, row => row.map_id), ['map-a', 'map-b']); assert.equal(h.p.data.hasMore, false); assert.equal(h.p.data.filteredMaps[0].map_id, 'map-b')
  await h.p.more(); assert.equal(h.requests.filter(request => request.path.includes('cursor=')).length, 1)
})

test('循环游标拒绝并保留已读内容，不静默当完整目录', async () => {
  const h = scene((route, method) => route === '/pond-maps?limit=50' ? { items: [mapA], has_more: true, next_cursor: 'next' } : route.endsWith('cursor=next') ? { items: [mapB], has_more: true, next_cursor: 'next' } : response(route, method))
  await h.p.reload(); await h.p.more()
  assert.deepEqual(Array.from(h.p.data.maps, row => row.map_id), ['map-a']); assert.equal(h.p.data.hasMore, true); assert.match(h.p.data.error, /未读完/); assert.equal(h.p.data.loadingMore, false)
})

test('切换塘图后旧选择晚回包不能覆盖新图或申请旧图签链', async () => {
  const old = deferred(), h = scene((route, method) => route === '/pond-maps/map-a' ? old.promise : response(route, method))
  await h.p.reload(); const pending = h.p.openMap('map-a'); await h.p.openMap('map-b'); old.resolve(response('/pond-maps/map-a', 'GET')); await pending
  assert.equal(h.p.data.currentMap.map_id, 'map-b'); assert.equal(h.requests.filter(request => request.path === '/media/asset-a/access-url').length, 0)
})

for (const stage of ['reload', 'more', 'detail', 'sign', 'preview']) for (const status of [401, 403]) test(stage + '当前' + status + '清所有塘图读副本，保留本机原队列', async () => {
  const h = scene(); await h.p.reload(); await h.p.openMap('map-a'); select(h.p, 'one')
  h.respond((route, method) => {
    const target = stage === 'reload' ? route === '/pond-maps/options' : stage === 'more' ? route.includes('cursor=') : stage === 'detail' ? route === '/pond-maps/map-a' : route.endsWith('/access-url')
    if (target) throw failure(status === 401 ? 'AUTH_REQUIRED' : 'SCOPE_FORBIDDEN', status)
    return response(route, method)
  })
  if (stage === 'reload') await h.p.reload()
  else if (stage === 'more') { h.p.setData({ hasMore: true, cursor: 'later' }); await h.p.more() }
  else if (stage === 'preview') await h.p.preview()
  else await h.p.openMap('map-a')
  assert.equal(h.p.data.available, false); assert.equal(h.p.data.maps.length, 0); assert.equal(h.p.data.stations.length, 0); assert.equal(h.p.data.itemCount, 0); assert.equal((h.p.mapItems || []).length, 0); assert.equal(h.p.data.currentMap, null); assert.equal(h.p.data.imageUrl, ''); assert.equal(h.p.data.selectedItem, null)
  assert.equal(h.p.data.loading, false); assert.equal(h.p.data.detailLoading, false); assert.equal(h.p.data.previewLoading, false)
  if (status === 401) assert.equal(h.f.session.snapshot().userId, '')
  h.unchanged()
})

for (const status of [401, 403]) test('下载' + status + '只清塘图，不主动注销会话或改本机队列', async () => {
  const h = scene(); await h.p.reload(); await h.p.openMap('map-a')
  const generation = h.f.session.snapshot().generation, pending = h.p.preview(); await waitFor(() => h.downloads.length === 1)
  h.downloads[0].success({ statusCode: status }); await pending
  assert.equal(h.p.data.imageUrl, ''); assert.equal(h.p.data.currentMap, null); assert.equal(h.p.data.itemCount, 0); assert.equal(h.f.session.snapshot().generation, generation); h.unchanged()
})

for (const stage of ['sign', 'download']) test('旧A' + stage + '401不能清已切换B的塘图', async () => {
  const late = deferred(), h = scene(); await h.p.reload(); await h.p.openMap('map-a')
  if (stage === 'sign') h.respond((route, method) => route.endsWith('/access-url') ? late.promise : response(route, method))
  const pending = h.p.preview()
  await waitFor(() => stage === 'sign' ? h.requests.filter(row => row.path.endsWith('/access-url')).length === 2 : h.downloads.length === 1)
  h.f.session.select({ access_token: 'synthetic-b-token' }, { organization_id: 'company-b', name: '公司B' }); bootstrap(h)
  h.respond(response); await h.p.reload(); await h.p.openMap('map-b')
  const before = JSON.stringify(h.p.data), scope = JSON.stringify(h.f.session.snapshot())
  if (stage === 'sign') late.reject(failure('AUTH_REQUIRED', 401)); else h.downloads[0].success({ statusCode: 401 })
  await pending; assert.equal(JSON.stringify(h.p.data), before); assert.equal(JSON.stringify(h.f.session.snapshot()), scope); assert.equal(h.previews.length, 0); h.unchanged()
})

test('放大先重验签链再下载临时原图，连续点击不重复下载', async () => {
  const h = scene(); await h.p.reload(); await h.p.openMap('map-a')
  const pending = h.p.preview(); await waitFor(() => h.downloads.length === 1); await h.p.preview()
  assert.equal(h.downloads.length, 1); h.downloads[0].success({ statusCode: 200, tempFilePath: '/wx-temp/pond-map.png' }); await pending
  assert.deepEqual(Array.from(h.previews[0].urls), ['/wx-temp/pond-map.png']); assert.equal(h.p.data.previewLoading, false); h.unchanged()
})

test('卸载后旧下载不能打开原图或改新状态，原图失败回调也按图版本隔离', async () => {
  const h = scene(); await h.p.reload(); await h.p.openMap('map-a')
  const oldTicket = h.p.data.imageTicket; await h.p.openMap('map-b'); h.p.imageError({ currentTarget: { dataset: { ticket: oldTicket } } }); assert.equal(h.p.data.imageFailed, false)
  const pending = h.p.preview(); await waitFor(() => h.downloads.length === 1); h.p.onUnload(); h.p.setData({ error: '新页面状态' }); h.downloads[0].fail({ errMsg: 'raw private URL' }); await pending
  assert.equal(h.p.data.error, '新页面状态'); assert.equal(h.previews.length, 0); h.unchanged()
})

test('静态塘图读取独立于生产缓存，旧API404显示未接入，不能当没有塘图', async () => {
  const missing = scene(); missing.f.session.save('bootstrap', { member: { permissions: [] }, capabilities: {} }); await missing.p.reload(); assert.equal(missing.p.data.available, true); assert.equal(missing.p.data.maps.length, 2)
  const old = scene(() => { throw failure('RESOURCE_NOT_FOUND', 404) }); await old.p.reload(); assert.equal(old.p.data.unavailable, true); assert.equal(old.p.data.available, false); assert.equal(old.p.data.filteredMaps.length, 0)
})

test('生产目录只在严格true能力下显示新入口，导航不改作业单元；注册与只读界面合同', async () => {
  const h = scene((route, method) => route.startsWith('/overview?') ? { units: { items: [], has_more: false, next_cursor: null } } : response(route, method)), context = page('daily/context', h.f)
  bootstrap(h, 'true'); await context.reload(); assert.equal(context.data.pondMapsAvailable, false); context.pondMaps(); assert.equal(h.routes.length, 0)
  bootstrap(h); await context.reload(); assert.equal(context.data.pondMapsAvailable, true); context.setData({ station: { station_id: 'base-a' } }); context.pondMaps(); assert.deepEqual(h.routes, ['/pages/pondMaps/index?station_id=base-a'])
  const root = path.join(__dirname, '../miniprogram'), app = JSON.parse(fs.readFileSync(path.join(root, 'app.json')))
  assert.equal(app.pages.filter(route => route === 'pages/pondMaps/index').length, 1); assert.equal(app.pages.length, 36)
  const contextMarkup = fs.readFileSync(path.join(root, 'pages/daily/context/index.wxml'), 'utf8'), markup = fs.readFileSync(path.join(root, 'pages/pondMaps/index.wxml'), 'utf8')
  assert.match(contextMarkup, /wx:if="\{\{pondMapsAvailable\}\}"[^>]*bindtap="pondMaps"/)
  assert.match(markup, /wx:if="\{\{selectedItem.canOpen\}\}"[^>]*bindtap="openProduction"/)
  assert(!/上传|确认更正|确认新建/.test(markup)); assert(!/reason_codes|error_code/.test(markup)); h.unchanged()
})

for (const count of [501, 1000, 1001]) test(count + '项塘图与服务端1000项上限一致，清单不重复传原文', async () => {
  const rows = Array.from({ length: count }, (_, index) => ({ ...items[0], item_id: 'row-' + index, code_text: String(index).padStart(4, '0'), source_text: 'x'.repeat(512), can_open_unit: false, matched_unit: null }))
  const h = scene((route, method) => route === '/pond-maps/map-a' ? { map: mapA, items: rows, latest_job: { state: 'SUCCEEDED' } } : response(route, method))
  await h.p.reload(); await h.p.openMap('map-a')
  if (count <= 1000) { assert.equal(h.p.data.itemCount, count); assert.equal(h.p.data.filteredItems.length, count); assert.equal(h.p.data.filteredItems[0].source_text, undefined); assert(JSON.stringify(h.p.data).length < 1_000_000) }
  else { assert.equal(h.p.data.currentMap, null); assert.match(h.p.data.error, /未完整读取/); assert(!h.requests.some(row => row.path.endsWith('/access-url'))) }
  h.unchanged()
})

test('生产403清生产副本但保同会话地图入口，地图独立鉴权；切公司旧能力不能导航', async () => {
  const h = scene((route, method) => { if (route.startsWith('/overview?')) throw failure('SCOPE_FORBIDDEN', 403); return response(route, method) }), context = page('daily/context', h.f)
  await context.reload(); await waitFor(() => Boolean(context.data.error))
  assert.equal(context.data.units.length, 0); assert.equal(context.data.summaryUnits.length, 0); assert.equal(context.data.pondMapsAvailable, true); assert.equal(h.f.session.load('bootstrap', null), null)
  context.pondMaps(); assert.deepEqual(h.routes, ['/pages/pondMaps/index'])
  const maps = page('pondMaps', h.f); maps.onLoad({}); await maps.reload(); assert.equal(maps.data.available, true); assert.equal(maps.data.maps.length, 2)
  h.f.session.select({ access_token: 'new-company-token' }, { organization_id: 'company-b', name: '公司B' }); context.pondMaps(); assert.equal(h.routes.length, 1)
  await context.reload(); assert.equal(context.data.pondMapsAvailable, false); h.unchanged()
})

test('生产当前401与无公司清地图入口和旧能力，但不删除原队列', async () => {
  const h = scene((route, method) => { if (route.startsWith('/overview?')) throw failure('AUTH_REQUIRED', 401); return response(route, method) }), context = page('daily/context', h.f)
  await context.reload(); await waitFor(() => Boolean(context.data.error))
  assert.equal(h.f.session.snapshot().userId, ''); assert.equal(context.data.pondMapsAvailable, false); assert.equal(context.pondMapsScope, null)
  context.pondMaps(); assert.equal(h.routes.length, 0); await context.reload(); assert.equal(context.data.pondMapsAvailable, false); h.unchanged()
})

test('更正后优先最新档案编号，原识别号仅作差异显示，两种编号可搜索且不改原文或unitID', async () => {
  const corrected = { ...items[0], matched_unit: { ...items[0].matched_unit, code: '0043' } }, before = JSON.stringify(corrected)
  const h = scene((route, method) => route === '/pond-maps/map-a' ? { map: mapA, items: [corrected], latest_job: { state: 'SUCCEEDED' } } : response(route, method))
  await h.p.reload(); await h.p.openMap('map-a'); assert.equal(h.p.data.filteredItems[0].codeDisplay, '0043')
  for (const query of ['0034', '0043']) { h.p.search({ detail: { value: query } }); assert.equal(h.p.data.filteredItems.length, 1); select(h.p, 'one'); assert.equal(h.p.data.selectedItem.codeDisplay, '0043'); assert.equal(h.p.data.selectedItem.originalCode, '0034') }
  assert.match(h.p.data.boxStyle, /left:10%/); h.p.openProduction(); assert.equal(h.routes[0], '/pages/unit/index?unit_id=unit-a')
  assert.equal(JSON.stringify(corrected), before); assert.equal(h.p.mapItems[0].code_text, '0034'); h.unchanged()
  const unchanged = scene(); await unchanged.p.reload(); await unchanged.p.openMap('map-a'); select(unchanged.p, 'one'); assert.equal(unchanged.p.data.selectedItem.originalCode, '')
  const markup = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/pondMaps/index.wxml'), 'utf8'); assert.match(markup, /wx:if="\{\{selectedItem.originalCode\}\}"[^>]*>原识别编号/); assert.match(markup, /map-pond-box[^>]*[\s\S]*selectedItem.codeDisplay/)
})

function markupCondition(filename, className) {
  const source = fs.readFileSync(path.join(__dirname, '../miniprogram', filename), 'utf8')
  for (const match of source.matchAll(/<(?:view|text)\b([^>]*)>/g)) {
    const attributes = Object.fromEntries([...match[1].matchAll(/([\w:-]+)="([^"]*)"/g)].map(value => [value[1], value[2]]))
    if ((attributes.class || '').split(' ').includes(className)) return new Function('unit', 'detail', 'return Boolean(' + attributes['wx:if'].slice(2, -2) + ')')
  }
  assert.fail('missing conditional field ' + className)
}

test('单塘与概况卡编号面积只读原值，false/缺单位不显示，数值零保留且不猜亩', () => {
  const { unitView } = require('../miniprogram/services/overview')
  const original = { unit_id: 'u', name: '原来的塘名称', code: '0043', area_value: 0, area_unit: '平方米' }, view = unitView(original)
  assert.equal(view.code, '0043'); assert.equal(view.area_value, 0); assert.equal(view.area_unit, '平方米'); assert.equal(view.name, original.name)
  for (const [filename, prefix] of [['pages/unit/index.wxml', 'unit-identity'], ['components/unit-summary/index.wxml', 'summary']]) {
    const code = markupCondition(filename, prefix + '-code'), area = markupCondition(filename, prefix + '-area')
    assert.equal(code(view, false), true); assert.equal(code({ code: false }, false), false); assert.equal(code({}, false), false)
    for (const value of [0, '0.000', '24.500']) assert.equal(area({ area_value: value, area_unit: '平方米' }, false), true)
    for (const value of [false, true, null, undefined, '']) assert.equal(area({ area_value: value, area_unit: '亩' }, false), false)
    for (const unit of [false, true, null, undefined, '']) assert.equal(area({ area_value: 24, area_unit: unit }, false), false)
    const source = fs.readFileSync(path.join(__dirname, '../miniprogram', filename), 'utf8'); assert(source.includes('{{unit.area_value}} {{unit.area_unit}}')); assert(source.includes('{{unit.name}}'))
  }
  const summary = markupCondition('components/unit-summary/index.wxml', 'summary-static'); assert.equal(summary(view, true), false, '单塘页头已有档案字段，重点读数不重复展示')
})

test('实际单塘读取保留名称及新编号面积，换公司/撤权不残留旧静态字段或修改作业对象', async () => {
  let record = { unit_id: 'unit-a', station_id: 'base-a', name: '原来的塘名称', code: '0043', area_value: '0.000', area_unit: '平方米' }
  const h = scene(route => { assert(route.startsWith('/overview?')); return { modules: {}, units: { items: [record], has_more: false }, scope: 'COMPANY' } })
  const boot = () => h.f.session.save('bootstrap', { member: { permissions: ['iot.telemetry.read'] }, units: [record], stations: [] })
  const flush = async () => { for (let i = 0; i < 50; i++) await Promise.resolve() }
  boot(); const p = page('unit', h.f); p.onLoad({ unit_id: 'unit-a' }); await p.reload(); await flush()
  assert.equal(p.data.unit.name, '原来的塘名称'); assert.equal(p.data.unit.code, '0043'); assert.equal(p.data.unit.area_value, '0.000'); assert.equal(p.data.overviewUnit.area_unit, '平方米'); assert.equal(h.f.selectedUnit().unit_id, 'original-work-unit')
  h.f.session.select({ access_token: 'b-token' }, { organization_id: 'company-b', name: '公司B' }); record = { unit_id: 'unit-b', station_id: 'base-b', name: '另一公司原名', code: 'B090', area_value: '2.500', area_unit: '公顷' }; boot()
  p.onLoad({ unit_id: 'unit-b' }); await p.reload(); await flush(); assert.equal(p.data.unit.code, 'B090'); assert.equal(p.data.overviewUnit.area_value, '2.500'); assert.equal(p.data.unit.name, '另一公司原名')
  h.respond(() => { throw failure('RESOURCE_NOT_FOUND', 404) }); await p.reload(); await flush(); assert.equal(p.data.unit, null); assert.equal(p.data.overviewUnit, null); assert.equal(Object.keys(p.data.workspace).length, 0); assert(h.requests.every(request => request.method === 'GET')); h.unchanged()
})

test('清单优先最新档案面积且保零，原OCR面积不变；缺当前单位时明确回落原识别来源', async () => {
  for (const [current, currentUnit] of [['25.500', '亩'], [0, '亩'], ['0.000', '亩'], ['25.500', null], [null, null]]) {
    const row = { ...items[0], area_text: '22亩', area_value: '22', matched_unit: { ...items[0].matched_unit, area_value: current, area_unit: currentUnit } }, before = JSON.stringify(row)
    const h = scene((route, method) => route === '/pond-maps/map-a' ? { map: mapA, items: [row], latest_job: { state: 'SUCCEEDED' } } : response(route, method))
    await h.p.reload(); await h.p.openMap('map-a'); select(h.p, 'one')
    assert.equal(h.p.data.filteredItems[0].areaDisplay, currentUnit === null ? '原识别面积 22亩' : current + ' 亩')
    assert.equal(h.p.data.selectedItem.registeredArea, currentUnit === null ? '' : current + ' 亩'); assert.equal(h.p.data.selectedItem.originalArea, '22亩'); assert.equal(h.p.data.selectedItem.showOriginalArea, true)
    assert.equal(JSON.stringify(row), before); assert.equal(h.p.mapItems[0].area_text, '22亩'); h.unchanged()
  }
  const row = { ...items[0], area_text: '0亩', area_value: '0', matched_unit: { ...items[0].matched_unit, area_value: '0.000' } }, h = scene((route, method) => route === '/pond-maps/map-a' ? { map: mapA, items: [row], latest_job: null } : response(route, method))
  await h.p.reload(); await h.p.openMap('map-a'); select(h.p, 'one'); assert.equal(h.p.data.selectedItem.showOriginalArea, false, '仅小数格式不同不伪造面积差异')
  const markup = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/pondMaps/index.wxml'), 'utf8'); assert.match(markup, /wx:if="\{\{selectedItem.showOriginalArea\}\}"[^>]*>原识别面积/)
})

test('原面积文本或单位存疑时，即使解析值相同也保留原文对照', async () => {
  for (const [original, issue] of [['约25亩', 'AREA_TEXT_REQUIRES_REVIEW'], ['24平方米', 'AREA_UNIT_TEXT_MISMATCH']]) {
    const row = { ...items[0], area_text: original, area_value: '24', state: 'NEEDS_REVIEW', uncertainties: [issue], matched_unit: { ...items[0].matched_unit, area_value: '24.000' } }, before = JSON.stringify(row)
    const h = scene((route, method) => route === '/pond-maps/map-a' ? { map: mapA, items: [row], latest_job: null } : response(route, method))
    await h.p.reload(); await h.p.openMap('map-a'); select(h.p, 'one')
    assert.equal(h.p.data.filteredItems[0].areaDisplay, '24.000 亩'); assert.equal(h.p.data.selectedItem.showOriginalArea, true); assert.equal(h.p.data.selectedItem.originalArea, original)
    assert.equal(h.p.data.selectedItem.state, 'NEEDS_REVIEW'); assert.equal(JSON.stringify(row), before); h.unchanged()
  }
})

test('风险字段隐藏未知英文并保留中文，真实英文图名塘号名称和原文不翻译', async () => {
  const englishMap = { ...mapA, title: 'Green Farm Map' }
  const row = { ...items[0], code_text: 'A-0034', source_text: 'Original pond A-0034 24mu', matched_unit: { ...items[0].matched_unit, code: 'A-0034', name: 'Green Pond' }, reason_codes: ['DUPLICATE_IMAGE_LOCATION', 'PROVIDER_QUALITY_REQUIRES_REVIEW', 'CROP_COVERAGE_REQUIRES_REVIEW', 'CROP_OWNERSHIP_CONFLICT', 'GLOBAL_UNCERTAINTY_REQUIRES_REVIEW', 'REGION_UNCERTAINTY_REQUIRES_REVIEW', 'UNKNOWN_INTERNAL_CODE', 'Many pond labels are small.', '局部文字偏小，请核对'], uncertainties: ['some lower-case risk', 'constructor', '此处单位模糊，请核对'] }
  const before = JSON.stringify(row)
  const h = scene((route, method) => route.startsWith('/pond-maps?') ? { items: [englishMap], has_more: false, next_cursor: null } : route === '/pond-maps/map-a' ? { map: englishMap, items: [row], latest_job: null } : response(route, method))
  await h.p.reload(); await h.p.openMap('map-a'); select(h.p, 'one')
  assert.equal(h.p.data.currentMap.title, 'Green Farm Map')
  assert.equal(h.p.data.selectedItem.codeDisplay, 'A-0034')
  assert.equal(h.p.data.selectedItem.matched_unit.name, 'Green Pond')
  assert.equal(h.p.data.selectedItem.source_text, 'Original pond A-0034 24mu')
  assert.equal(h.p.data.selectedItem.issueDisplay, '不同塘号的原图位置重复；识别质量待核对；部分分区未完整识别；分区边界标签需核对；整张原图存在识别疑点；该分区存在识别疑点；识别信息待核对；局部文字偏小，请核对；此处单位模糊，请核对')
  assert(!/Many pond labels|PROVIDER_QUALITY_REQUIRES_REVIEW|CROP_COVERAGE_REQUIRES_REVIEW|CROP_OWNERSHIP_CONFLICT|GLOBAL_UNCERTAINTY_REQUIRES_REVIEW|REGION_UNCERTAINTY_REQUIRES_REVIEW|UNKNOWN_INTERNAL_CODE|some lower-case risk|constructor/.test(h.p.data.selectedItem.issueDisplay))
  assert.equal(JSON.stringify(row), before); h.unchanged()
})
