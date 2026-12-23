const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { farm, page, failure, deferred, offline } = require('./production-page-harness')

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
const find = (p, value) => p.changeList({ currentTarget: { dataset: { list: 'ponds' } }, detail: { type: 'search', value } })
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
  find(h.p, '0034#'); assert.equal(h.p.data.ponds.items.length, 1)
  find(h.p, '0034'); assert.equal(h.p.data.ponds.items.length, 1)
  assert.equal(JSON.stringify(row), before); h.unchanged()
})
function selectStation(p, index) { p.openStationPicker(); p.chooseStationDraft(stationEvent(p, index)); p.confirmStationPicker(stationEvent(p)) }
async function waitFor(check) { for (let i = 0; i < 60 && !check(); i++) await Promise.resolve(); assert(check(), 'expected asynchronous callback boundary') }

test('公司塘图只读，精确bool才进入生产详情，保留塘号、原图面积和档案面积', async () => {
  const h = scene(); await h.p.reload(); await h.p.openMap('map-a')
  assert.equal(h.p.data.ponds.items[0].codeDisplay, '0034')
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
  find(h.p, '0035'); assert.deepEqual(Array.from(h.p.data.ponds.items, row => row.item_id), ['two'])
  select(h.p, 'two'); find(h.p, ''); select(h.p, 'unclear')
  assert.equal(h.p.data.boxStyle, ''); assert.equal(h.p.data.selectedItem.codeDisplay, '塘号待核对'); assert.equal(h.p.data.selectedItem.areaDisplay, '面积待核对')
  assert.equal(h.p.data.selectedItem.canOpen, false); h.unchanged()
})

test('同图详情重建重新申请短期原图地址，旧签名不因保留图片而继续复用', async () => {
  let signatures = 0
  const h = scene((route, method) => route === '/media/asset-a/access-url' ? { url: '/api/iot/farm/v1/media/private/view-' + (++signatures) } : response(route, method))
  await h.p.reload(); await h.p.openMap('map-a')
  const first = h.p.data.imageUrl
  h.p.setData({ imageFailed: true })
  await h.p.openMap('map-a', true)
  assert.equal(signatures, 2); assert.notEqual(h.p.data.imageUrl, first); assert.match(h.p.data.imageUrl, /view-2$/); assert.equal(h.p.data.imageFailed, false)
  assert(!h.requests.some(row => row.path.includes('analysis-jobs') || row.path.includes('/resolve'))); h.unchanged()
})

test('刷新旧图的签名迟到时不能覆盖新图，也不切换当前作业或改变队列', async () => {
  const late = deferred(); let signatures = 0
  const h = scene((route, method) => route === '/media/asset-a/access-url' && ++signatures === 2 ? late.promise : response(route, method))
  await h.p.reload(); await h.p.openMap('map-a')
  const pending = h.p.openMap('map-a', true); await waitFor(() => signatures === 2)
  await h.p.openMap('map-b'); const current = h.p.data.imageUrl
  late.resolve({ url: '/api/iot/farm/v1/media/private/late-old' }); await pending
  assert.equal(h.p.data.currentMap.map_id, 'map-b'); assert.equal(h.p.data.imageUrl, current); assert(!h.p.data.imageUrl.includes('late-old'))
  assert.equal(h.f.selectedUnit().unit_id, 'original-work-unit'); h.unchanged()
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
  bootstrap(h); await context.reload(); assert.equal(context.data.pondMapsAvailable, true); context.stations = [{ station_id: 'base-a', name: '甲' }, { station_id: 'base-b', name: '乙' }]; context.choices(); context.changeList({ currentTarget: { dataset: { list: 'list' } }, detail: { type: 'pick', values: { station_id: 'base-a' } } }); context.pondMaps(); assert.deepEqual(h.routes, ['/pages/pondMaps/index?station_id=base-a'])
  const root = path.join(__dirname, '../miniprogram'), app = JSON.parse(fs.readFileSync(path.join(root, 'app.json')))
  assert.equal(app.pages.filter(route => route === 'pages/pondMaps/index').length, 1); assert.equal(app.pages.length, 38)
  const contextMarkup = fs.readFileSync(path.join(root, 'pages/daily/context/index.wxml'), 'utf8'), markup = fs.readFileSync(path.join(root, 'pages/pondMaps/index.wxml'), 'utf8')
  assert.match(contextMarkup, /wx:if="\{\{pondMapsAvailable\}\}"[^>]*bindtap="pondMaps"/)
  assert.match(markup, /wx:if="\{\{selectedItem.canOpen\}\}"[^>]*bindtap="openProduction"/)
  assert.match(markup, /wx:if="\{\{canUpload && !uploadOpen\}\}"[^>]*bindtap="openUpload"/)
  assert.match(markup, /wx:if="\{\{analysisAllowed\}\}"[^>]*bindtap="startAnalysis"/)
  assert.match(markup, /canResolve && selectedItem.canCreate/); assert.match(markup, /识别位置待核对/); assert(!/reason_codes|error_code/.test(markup)); h.unchanged()
})

for (const count of [501, 1000, 1001]) test(count + '项塘图与服务端1000项上限一致，清单不重复传原文', async () => {
  const rows = Array.from({ length: count }, (_, index) => ({ ...items[0], item_id: 'row-' + index, code_text: String(index).padStart(4, '0'), source_text: 'x'.repeat(512), can_open_unit: false, matched_unit: null }))
  const h = scene((route, method) => route === '/pond-maps/map-a' ? { map: mapA, items: rows, latest_job: { state: 'SUCCEEDED' } } : response(route, method))
  await h.p.reload(); await h.p.openMap('map-a')
  if (count <= 1000) { assert.equal(h.p.data.itemCount, count); assert.equal(h.p.ponds.matched.length, count); assert.equal(h.p.data.ponds.items.length, 30, '分批画'); assert.equal(h.p.data.ponds.items[0].source_text, undefined); assert(JSON.stringify(h.p.data).length < 1_000_000) }
  else { assert.equal(h.p.data.currentMap, null); assert.match(h.p.data.error, /未完整读取/); assert(!h.requests.some(row => row.path.endsWith('/access-url'))) }
  h.unchanged()
})

test('生产403清生产副本但保同会话地图入口，地图独立鉴权；切公司旧能力不能导航', async () => {
  const h = scene((route, method) => { if (route.startsWith('/overview?')) throw failure('SCOPE_FORBIDDEN', 403); return response(route, method) }), context = page('daily/context', h.f)
  await context.reload(); await waitFor(() => Boolean(context.data.error))
  assert.equal(context.data.list.items.length, 0); assert.equal(context.data.pondMapsAvailable, true); assert.equal(h.f.session.load('bootstrap', null), null)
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
  await h.p.reload(); await h.p.openMap('map-a'); assert.equal(h.p.data.ponds.items[0].codeDisplay, '0043')
  for (const query of ['0034', '0043']) { find(h.p, query); assert.equal(h.p.data.ponds.items.length, 1); select(h.p, 'one'); assert.equal(h.p.data.selectedItem.codeDisplay, '0043'); assert.equal(h.p.data.selectedItem.originalCode, '0034') }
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
  const code = markupCondition('pages/unit/index.wxml', 'unit-identity-code'), area = markupCondition('pages/unit/index.wxml', 'unit-identity-area')
  assert.equal(code(view, false), true); assert.equal(code({ code: false }, false), false); assert.equal(code({}, false), false)
  for (const value of [0, '0.000', '24.500']) assert.equal(area({ area_value: value, area_unit: '平方米' }, false), true)
  for (const value of [false, true, null, undefined, '']) assert.equal(area({ area_value: value, area_unit: '亩' }, false), false)
  for (const unit of [false, true, null, undefined, '']) assert.equal(area({ area_value: 24, area_unit: unit }, false), false)
  const source = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/unit/index.wxml'), 'utf8'); assert(source.includes('{{unit.area_value}} {{unit.area_unit}}')); assert(source.includes('{{unit.name}}'))
  // 列表里的塘卡写在一行：单位照旧，只去掉末尾多余的 0
  const meta = fields => unitView(fields).card.meta
  assert.equal(view.card.meta, '编号 0043 · 0 平方米'); assert.equal(meta({ area_value: '0.000', area_unit: '平方米' }), '0 平方米'); assert.equal(meta({ area_value: '24.500', area_unit: '亩' }), '24.5 亩')
  for (const value of [false, true, null, undefined, '']) { assert.equal(meta({ code: value }), ''); assert.equal(meta({ area_value: value, area_unit: '亩' }), ''); assert.equal(meta({ area_value: 24, area_unit: value }), '') }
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
    assert.equal(h.p.data.ponds.items[0].areaDisplay, currentUnit === null ? '原识别面积 22亩' : current + ' 亩')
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
    assert.equal(h.p.data.ponds.items[0].areaDisplay, '24.000 亩'); assert.equal(h.p.data.selectedItem.showOriginalArea, true); assert.equal(h.p.data.selectedItem.originalArea, original)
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

const editableOptions = { ...optionResult, groups: [{ group_id: 'group-a', station_id: 'base-a', name: '青禾一组' }, { group_id: 'group-b', station_id: 'base-b', name: '山川一组' }], capabilities: { upload: true, analyze: true, create_unit: true, provider_configured: true } }
const queuedJob = { job_id: 'job-b', map_id: 'map-b', state: 'QUEUED', apply_state: 'PENDING', status_label: '等待识别', status_message: '原图已保存，正在等待识别。' }
function uploadScene(handler = response, options = editableOptions) {
  const h = scene((route, method, body) => route === '/pond-maps/options' ? options : handler(route, method, body)), captures = [], uploads = []
  const file = { owner_user_id: 'page-user', owner_organization_id: 'company-a', local_path: '/private/original-map.png', mime: 'image/png', size: 1024, client_asset_id: 'original-asset-command', complete_command_id: 'original-complete-command' }
  h.f.files.capture = async (...args) => { captures.push(structuredClone(args)); return [file] }
  h.f.files.upload = async (...args) => { uploads.push(structuredClone(args)); return { asset_id: 'asset-a' } }
  return { ...h, captures, uploads, file }
}
async function draftUpload(h, group = false) {
  h.p.openUpload(); await h.p.chooseUploadImage()
  h.p.openUploadStationPicker(); h.p.chooseStationDraft(stationEvent(h.p, 0)); h.p.confirmStationPicker(stationEvent(h.p))
  if (group) { h.p.openUploadGroupPicker(); h.p.chooseStationDraft(stationEvent(h.p, 1)); h.p.confirmStationPicker(stationEvent(h.p)) }
  h.p.uploadTitleInput({ detail: { value: '我的基地原图' } })
}

test('上传与识别仅接受服务端严格true能力，未配置提供方仍可保存原图', async () => {
  for (const caps of [{ upload: 'true', analyze: 'true', provider_configured: true }, { upload: false, analyze: false, provider_configured: true }]) {
    const h = uploadScene(response, { ...editableOptions, capabilities: caps }); await h.p.reload(); await h.p.openMap('map-b')
    h.p.openUpload(); await h.p.chooseUploadImage(); await h.p.saveUpload(); await h.p.startAnalysis()
    assert.equal(h.p.data.uploadOpen, false); assert.equal(h.p.data.analysisAllowed, false); assert.equal(h.captures.length, 0); assert(!h.requests.some(row => row.path.endsWith('/analysis-jobs') || row.path === '/pond-maps'))
  }
  const h = uploadScene(response, { ...editableOptions, capabilities: { ...editableOptions.capabilities, provider_configured: false } })
  await h.p.reload(); h.p.openUpload(); assert.equal(h.p.data.uploadOpen, true); await h.p.openMap('map-b'); assert.equal(h.p.data.analysisAllowed, false)
  await h.p.startAnalysis(); assert(!h.requests.some(row => row.path.endsWith('/analysis-jobs'))); h.unchanged()
})

test('一张原图选基地及管理组后显式保存，保存不自动发起识别', async () => {
  const h = uploadScene((route, method, body) => route === '/pond-maps' && method === 'POST' ? { ...mapA, title: body.title, default_group_id: body.default_group_id } : response(route, method))
  await h.p.reload(); await draftUpload(h, true)
  assert.deepEqual(h.captures, [[['camera', 'album'], ['image'], 1]])
  assert.equal(h.p.data.uploadImage, h.file.local_path); assert.equal(h.p.data.uploadGroupName, '青禾一组'); assert.equal(h.requests.filter(row => row.path === '/pond-maps').length, 0)
  await h.p.saveUpload()
  const request = h.requests.find(row => row.path === '/pond-maps')
  assert.equal(request.body.station_id, 'base-a'); assert.equal(request.body.default_group_id, 'group-a'); assert.equal(request.body.asset_id, 'asset-a'); assert.equal(request.body.title, '我的基地原图')
  assert.equal(h.uploads.length, 1); assert.equal(h.uploads[0][1], 'pond_map'); assert.equal(h.p.data.currentMap.map_id, 'map-a'); assert.equal(h.p.data.uploadOpen, false)
  assert.equal(h.f.session.load('pond-map-command-v1', null), null); assert(!h.requests.some(row => row.path.endsWith('/analysis-jobs'))); h.unchanged()
})

test('切换上传基地清除原管理组，取消草稿不上传且不影响图库筛选', async () => {
  const h = uploadScene(); await h.p.reload(); await draftUpload(h, true)
  h.p.openUploadStationPicker(); h.p.chooseStationDraft(stationEvent(h.p, 1)); h.p.confirmStationPicker(stationEvent(h.p))
  assert.equal(h.p.data.uploadStationId, 'base-b'); assert.equal(h.p.data.uploadGroupId, ''); assert.equal(h.p.data.uploadGroupName, '不指定管理组')
  assert.equal(h.p.data.stationId, ''); assert.equal(h.p.data.filteredMaps.length, 2)
  h.p.cancelUpload(); await h.p.saveUpload(); assert.equal(h.p.data.uploadImage, ''); assert.equal(h.p.uploadFile, null); assert.equal(h.uploads.length, 0); h.unchanged()
})

test('取消选图静默，拒绝多张、过大或他人原图，不压缩替换', async () => {
  const h = uploadScene(); await h.p.reload(); h.p.openUpload()
  h.f.files.capture = async () => { throw { errMsg: 'chooseMedia:fail cancel' } }; await h.p.chooseUploadImage(); assert.equal(h.p.data.error, '')
  for (const files of [[h.file, h.file], [{ ...h.file, size: 8 * 1024 * 1024 + 1 }], [{ ...h.file, owner_organization_id: 'company-b' }], [{ ...h.file, mime: 'image/webp' }]]) {
    h.f.files.capture = async () => files; await h.p.chooseUploadImage(); assert.match(h.p.data.error, /一张.*8MB/); assert.equal(h.p.data.uploadImage, '')
  }
  assert.equal(h.uploads.length, 0); h.unchanged()
})

test('选图晚回包受公司代际和取消票据隔离，不显示旧公司的本地图片', async () => {
  const late = deferred(), h = uploadScene(); await h.p.reload(); h.p.openUpload(); h.f.files.capture = () => late.promise
  const capture = h.p.chooseUploadImage(); h.f.session.select({}, { organization_id: 'company-b', name: '公司B' }); bootstrap(h); await h.p.reload()
  late.resolve([h.file]); await capture; assert.equal(h.p.data.uploadImage, ''); assert.equal(h.p.data.uploadOpen, false); assert.equal(h.uploads.length, 0)
  const cancelled = deferred(); h.p.openUpload(); h.f.files.capture = () => cancelled.promise; const second = h.p.chooseUploadImage(); h.p.cancelUpload(); cancelled.resolve([{ ...h.file, owner_organization_id: 'company-b' }]); await second
  assert.equal(h.p.data.uploadImage, ''); assert.equal(h.p.data.uploadOpen, false); h.unchanged()
})

test('原生返回遇onShow重读短窗时清busy，权限确认后沿用同一原图正常保存', async () => {
  const chosen = deferred(), auth = deferred(), h = uploadScene(); await h.p.reload(); h.p.openUpload(); h.f.files.capture = () => chosen.promise
  const capture = h.p.chooseUploadImage(); h.p.onHide()
  h.respond((route, method) => route === '/pond-maps/options' ? auth.promise : response(route, method)); const reload = h.p.onShow()
  assert.equal(h.p.data.loading, true); assert.equal(h.p.data.canUpload, false)
  chosen.resolve([h.file]); await capture
  assert.equal(h.p.data.captureBusy, false); assert.equal(h.p.data.uploadImage, ''); assert.equal(h.p.pendingCapture.file, h.file); assert.equal(h.uploads.length, 0)
  auth.resolve(editableOptions); await reload
  assert.equal(h.p.data.canUpload, true); assert.equal(h.p.data.loading, false); assert.equal(h.p.data.uploadImage, h.file.local_path); assert.equal(h.p.uploadFile, h.file); assert.equal(h.p.data.error, '')
  h.p.setData({ uploadStationId: 'base-a', uploadTitle: '原图' }); h.respond((route, method) => route === '/pond-maps' && method === 'POST' ? mapA : response(route, method)); await h.p.saveUpload()
  assert.equal(h.uploads.length, 1); assert.equal(h.requests.filter(r => r.path === '/pond-maps' && r.method === 'POST').length, 1); assert(!h.requests.some(r => r.path.endsWith('/analysis-jobs'))); h.unchanged()
})

test('隐藏时先收到文件也等onShow当前权限，不提前显示或上传', async () => {
  const chosen = deferred(), h = uploadScene(); await h.p.reload(); h.p.openUpload(); h.f.files.capture = () => chosen.promise
  const capture = h.p.chooseUploadImage(); h.p.onHide(); chosen.resolve([h.file]); await capture
  assert.equal(h.p.data.captureBusy, false); assert.equal(h.p.data.uploadImage, ''); assert(h.p.pendingCapture)
  await h.p.onShow(); assert.equal(h.p.data.uploadImage, h.file.local_path); assert.equal(h.p.pendingCapture, null); assert.equal(h.uploads.length, 0); h.unchanged()
})

for (const denied of ['capability', '403']) test('选图结算等待刷新后真实失权' + denied + '丢弃候选，不因稍后恢复权限复活', async () => {
  const chosen = deferred(), auth = deferred(), h = uploadScene(); await h.p.reload(); h.p.openUpload(); h.f.files.capture = () => chosen.promise
  const capture = h.p.chooseUploadImage(); h.p.onHide(); h.respond((route, method) => route === '/pond-maps/options' ? auth.promise : response(route, method)); const reload = h.p.onShow()
  chosen.resolve([h.file]); await capture
  if (denied === '403') auth.reject(failure('SCOPE_FORBIDDEN', 403))
  else auth.resolve({ ...editableOptions, capabilities: { ...editableOptions.capabilities, upload: false } })
  await reload; assert.equal(h.p.data.captureBusy, false); assert.equal(h.p.data.uploadImage, ''); assert.equal(h.p.uploadFile, null); assert.equal(h.p.pendingCapture, null)
  h.respond((route, method) => route === '/pond-maps/options' ? editableOptions : response(route, method)); await h.p.reload(); assert.equal(h.p.data.canUpload, true); assert.equal(h.p.data.uploadImage, ''); assert.equal(h.uploads.length, 0); h.unchanged()
})

test('刷新权限失败不挂busy，丢弃文件并明确提示重新选择，不授权上传', async () => {
  const chosen = deferred(), auth = deferred(), h = uploadScene(); await h.p.reload(); h.p.openUpload(); h.f.files.capture = () => chosen.promise
  const capture = h.p.chooseUploadImage(); h.p.onHide(); h.respond((route, method) => route === '/pond-maps/options' ? auth.promise : response(route, method)); const reload = h.p.onShow()
  chosen.resolve([h.file]); await capture; auth.reject(offline()); await reload
  assert.equal(h.p.data.captureBusy, false); assert.equal(h.p.data.canUpload, false); assert.equal(h.p.data.uploadImage, ''); assert.equal(h.p.pendingCapture, null); assert.match(h.p.data.error, /重新选择原图/)
  await h.p.saveUpload(); assert.equal(h.uploads.length, 0); h.unchanged()
})

test('旧捕获finally不能清新ticket的busy或覆盖新原图', async () => {
  const first = deferred(), second = deferred(), h = uploadScene(); await h.p.reload(); h.p.openUpload(); h.f.files.capture = () => first.promise
  const old = h.p.chooseUploadImage(); h.p.cancelUpload(); h.p.openUpload(); h.f.files.capture = () => second.promise; const current = h.p.chooseUploadImage()
  first.resolve([h.file]); await old; assert.equal(h.p.data.captureBusy, true); assert.equal(h.p.data.uploadImage, '')
  const fresh = { ...h.file, local_path: '/private/new-original.png', client_asset_id: 'new-asset-command', complete_command_id: 'new-complete-command' }
  second.resolve([fresh]); await current; assert.equal(h.p.data.captureBusy, false); assert.equal(h.p.data.uploadImage, fresh.local_path); assert.equal(h.p.uploadFile, fresh); h.unchanged()
})

test('文件已结算但权限仍在等时切公司，旧刷新不能把候选带到新公司', async () => {
  const chosen = deferred(), auth = deferred(), h = uploadScene(); let reading = false
  await h.p.reload(); h.p.openUpload(); h.f.files.capture = () => chosen.promise; const capture = h.p.chooseUploadImage(); h.p.onHide()
  h.respond((route, method) => { if (route === '/pond-maps/options') { reading = true; return auth.promise } return response(route, method) }); const oldReload = h.p.onShow(); await waitFor(() => reading)
  chosen.resolve([h.file]); await capture; assert(h.p.pendingCapture)
  h.f.session.select({}, { organization_id: 'company-b', name: '公司B' }); bootstrap(h); h.respond((route, method) => route === '/pond-maps/options' ? editableOptions : response(route, method)); await h.p.reload()
  const before = JSON.stringify(h.p.data); auth.resolve(editableOptions); await oldReload
  assert.equal(JSON.stringify(h.p.data), before); assert.equal(h.p.pendingCapture, null); assert.equal(h.p.data.uploadImage, ''); assert.equal(h.p.data.captureBusy, false); assert.equal(h.uploads.length, 0); h.unchanged()
})

test('重复保存只执行一次，网络结果未知时原上传标识和建图命令持久保留', async () => {
  const late = deferred(), h = uploadScene((route, method) => route === '/pond-maps' && method === 'POST' ? late.promise : response(route, method))
  await h.p.reload(); await draftUpload(h); const save = h.p.saveUpload(); await waitFor(() => h.requests.some(row => row.path === '/pond-maps'))
  await h.p.saveUpload(); await h.p.retryCommand(); assert.equal(h.uploads.length, 1); assert.equal(h.requests.filter(row => row.path === '/pond-maps').length, 1)
  const first = h.requests.find(row => row.path === '/pond-maps').body; late.reject(offline()); await save
  assert.equal(h.p.data.pendingKind, 'create'); assert.equal(h.p.data.mutationBusy, false); assert.match(h.p.data.commandMessage, /尚未确认/)
  const pending = h.f.session.load('pond-map-command-v1', null)
  assert.equal(pending.body.client_command_id, first.client_command_id); assert.equal(pending.file.client_asset_id, h.file.client_asset_id); assert.equal(pending.file.complete_command_id, h.file.complete_command_id)
  await h.p.reload(); h.respond((route, method) => route === '/pond-maps' && method === 'POST' ? mapA : route === '/pond-maps/options' ? editableOptions : response(route, method)); await h.p.retryCommand()
  assert.deepEqual(h.requests.filter(row => row.path === '/pond-maps').map(row => row.body), [first, first]); assert.equal(h.uploads.length, 1); assert.equal(h.p.data.pendingKind, ''); h.unchanged()
})

for (const leave of ['onHide', 'onUnload', 'company']) test(leave + '时保存原图的迟到上传不能接着向错误范围建图', async () => {
  const late = deferred(), h = uploadScene(); await h.p.reload(); await draftUpload(h); h.f.files.upload = () => late.promise
  const save = h.p.saveUpload()
  if (leave === 'company') { h.f.session.select({}, { organization_id: 'company-b', name: '公司B' }); bootstrap(h); await h.p.reload() } else h.p[leave]()
  const before = JSON.stringify(h.p.data); late.resolve({ asset_id: 'asset-a' }); await save
  assert.equal(JSON.stringify(h.p.data), before); assert(!h.requests.some(row => row.path === '/pond-maps')); h.unchanged()
})

test('保存请求已发后切公司，旧成功或失权都不能更改新公司页面和pending记录', async () => {
  for (const denied of [false, true]) {
    const late = deferred(), h = uploadScene((route, method) => route === '/pond-maps' && method === 'POST' ? late.promise : response(route, method))
    await h.p.reload(); await draftUpload(h); const save = h.p.saveUpload(); await waitFor(() => h.requests.some(row => row.path === '/pond-maps'))
    h.f.session.select({}, { organization_id: 'company-b', name: '公司B' }); bootstrap(h); await h.p.reload(); const before = JSON.stringify(h.p.data)
    if (denied) late.reject(failure('SCOPE_FORBIDDEN', 403)); else late.resolve(mapA)
    await save; assert.equal(JSON.stringify(h.p.data), before); assert.equal(h.f.session.load('pond-map-command-v1', null), null); assert.equal(h.p.data.uploadImage, ''); h.unchanged()
  }
})

test('显式识别只建一个命令，轻量GET轮询到终态重读详情并更新短期原图地址', async () => {
  let job = null, details = 0
  const h = uploadScene((route, method) => {
    if (route === '/pond-maps/map-b') { details++; return { map: mapB, items: job && job.state === 'SUCCEEDED' && job.apply_state !== 'PENDING' ? items : [], latest_job: job } }
    if (route === '/pond-maps/map-b/analysis-jobs') { job = queuedJob; return job }
    if (route === '/pond-map-jobs/job-b') return job
    return response(route, method)
  })
  await h.p.reload(); await h.p.openMap('map-b'); assert.equal(h.p.data.analysisAllowed, true)
  const request = h.p.startAnalysis(); await h.p.startAnalysis(); await request
  assert.equal(h.requests.filter(row => row.path.endsWith('/analysis-jobs')).length, 1); assert.equal(h.p.data.analysisAllowed, false); assert.equal(h.p.data.jobDisplay, '等待识别')
  const signCount = h.requests.filter(row => row.path.endsWith('/access-url')).length
  job = { ...queuedJob, state: 'RUNNING', status_label: '正在识别', status_message: '正在读取图中编号。' }; await h.p.pollJob()
  assert.equal(h.p.data.jobMessage, '正在读取图中编号。'); assert.equal(details, 1)
  job = { ...queuedJob, state: 'SUCCEEDED', apply_state: 'PENDING', status_label: '正在整理', status_message: '正在保存识别结果。' }; await h.p.pollJob()
  assert(h.p.pollScope); assert.equal(details, 1); assert.equal(h.p.data.itemCount, 0)
  job = { ...queuedJob, state: 'SUCCEEDED', apply_state: 'REVIEW_REQUIRED', status_label: '识别已完成', status_message: '请核对图中疑点。' }; await h.p.pollJob(); await h.p.pollJob()
  assert.equal(details, 2); assert.equal(h.p.pollScope, null); assert.equal(h.p.data.itemCount, 3); assert.equal(h.p.data.jobDisplay, '识别已完成'); assert.equal(h.requests.filter(row => row.path.endsWith('/access-url')).length, signCount + 1)
  assert(h.requests.filter(row => row.path.startsWith('/pond-map-jobs/')).every(row => row.method === 'GET')); h.unchanged()
})

test('识别网络结果未知只允许人工确认原命令，不自动创建新一轮', async () => {
  let fail = true
  const h = uploadScene((route, method) => { if (route === '/pond-maps/map-b/analysis-jobs') { if (fail) throw offline(); return queuedJob } return response(route, method) })
  await h.p.reload(); await h.p.openMap('map-b'); await h.p.startAnalysis(); const original = h.requests.find(row => row.path.endsWith('/analysis-jobs')).body
  assert.equal(h.p.data.pendingKind, 'analyze'); await h.p.startAnalysis(); await h.p.pollJob(); assert.equal(h.requests.filter(row => row.path.endsWith('/analysis-jobs')).length, 1)
  await h.p.reload(); assert.equal(h.p.data.pendingKind, 'analyze'); fail = false; await h.p.retryCommand()
  assert.deepEqual(h.requests.filter(row => row.path.endsWith('/analysis-jobs')).map(row => row.body), [original, original]); assert.equal(h.p.data.pendingKind, ''); h.unchanged()
})

for (const state of ['UNKNOWN', 'HELD_PERMISSION', 'SUCCEEDED', 'RUNNING', 'QUEUED']) test(state + '任务不能通过新命令重跑，零结果使用明确中文状态', async () => {
  const job = { ...queuedJob, state, apply_state: state === 'SUCCEEDED' ? 'COMPLETE' : 'PENDING', status_label: state === 'UNKNOWN' ? '识别输出未通过校验' : undefined, status_message: state === 'UNKNOWN' ? '原图已保存，本次没有可用的塘号和面积。' : undefined }
  const h = uploadScene((route, method) => route === '/pond-maps/map-b' ? { map: mapB, items: [], latest_job: job } : response(route, method))
  await h.p.reload(); await h.p.openMap('map-b'); await h.p.startAnalysis()
  assert.equal(h.p.data.analysisAllowed, false); assert(!h.requests.some(row => row.path.endsWith('/analysis-jobs'))); assert(h.p.data.jobMessage); assert(!h.p.data.jobMessage.includes('尚未整理'))
  if (state === 'UNKNOWN') { assert.equal(h.p.data.jobDisplay, '识别输出未通过校验'); assert.equal(h.p.data.jobMessage, job.status_message); assert.equal(h.p.pollScope, null) }
  h.unchanged()
})

test('旧后端UNKNOWN采用不可用结果中文，只有明确未开始任务可重新发起', async () => {
  let state = 'UNKNOWN'
  const h = uploadScene((route, method) => route === '/pond-maps/map-b' ? { map: mapB, items: [], latest_job: { ...queuedJob, state, status_label: 'RAW_ERROR', status_message: 'RAW_PRIVATE_ERROR' } } : response(route, method))
  await h.p.reload(); await h.p.openMap('map-b'); assert.equal(h.p.data.jobDisplay, '未取得可用识别结果'); assert.equal(h.p.data.jobMessage, '原图已保存，本次没有可用的塘号和面积。')
  state = 'FAILED_BEFORE_ATTEMPT'; await h.p.openMap('map-b'); assert.equal(h.p.data.analysisAllowed, true); assert.equal(h.p.pollScope, null); h.unchanged()
})

for (const leave of ['onHide', 'onUnload', 'map', 'company', 'clearReads']) test(leave + '停止进度轮询，迟到job不能恢复原图或写新状态', async () => {
  const late = deferred(), h = uploadScene((route, method) => route === '/pond-maps/map-b' ? { map: mapB, items: [], latest_job: queuedJob } : route === '/pond-map-jobs/job-b' ? late.promise : response(route, method))
  await h.p.reload(); await h.p.openMap('map-b'); const poll = h.p.pollJob(); await waitFor(() => h.requests.some(row => row.path.startsWith('/pond-map-jobs/')))
  if (leave === 'map') await h.p.openMap('map-a')
  else if (leave === 'company') { h.f.session.select({}, { organization_id: 'company-b', name: '公司B' }); bootstrap(h); await h.p.reload() }
  else h.p[leave]()
  const before = JSON.stringify(h.p.data), count = h.requests.length
  late.resolve({ ...queuedJob, state: 'UNKNOWN' }); await poll; await h.p.pollJob()
  assert.equal(JSON.stringify(h.p.data), before); assert.equal(h.requests.length, count); assert.equal(h.p.pollScope, null); h.unchanged()
})

test('轮询失权清图和上传副本，保留原离线作业，不发额外POST', async () => {
  const h = uploadScene((route, method) => { if (route === '/pond-maps/map-b') return { map: mapB, items: [], latest_job: queuedJob }; if (route === '/pond-map-jobs/job-b') throw failure('SCOPE_FORBIDDEN', 403); return response(route, method) })
  await h.p.reload(); await draftUpload(h); await h.p.openMap('map-b'); await h.p.pollJob()
  assert.equal(h.p.data.available, false); assert.equal(h.p.data.currentMap, null); assert.equal(h.p.data.uploadImage, ''); assert.equal(h.p.pollScope, null); assert(!h.requests.some(row => row.path.endsWith('/analysis-jobs'))); h.unchanged()
})

for (const state of ['QUEUED', 'SUCCEEDED']) test(state + '持续处理中最多180次GET，隐藏重显不续期，手动重新读取才恢复', async () => {
  const job = { ...queuedJob, state, apply_state: 'PENDING', status_label: '识别已完成', status_message: '识别任务已完成。' }
  const h = uploadScene((route, method) => route === '/pond-maps/map-b' ? { map: mapB, items: [], latest_job: job } : route === '/pond-map-jobs/job-b' ? job : response(route, method))
  await h.p.reload(); await h.p.openMap('map-b')
  if (state === 'SUCCEEDED') { assert.equal(h.p.data.jobDisplay, '正在整理结果'); assert.equal(h.p.data.jobMessage, '正在整理塘号与面积') }
  for (let index = 0; index < 180; index++) await h.p.pollJob()
  const reads = () => h.requests.filter(row => row.path === '/pond-map-jobs/job-b').length
  assert.equal(reads(), 180); assert.equal(h.p.pollScope, null); assert.equal(h.p.data.jobMessage, '进度尚未完成，请重新读取结果'); assert.equal(h.p.data.latestJob.state, state); assert.equal(h.p.data.latestJob.apply_state, 'PENDING')
  await h.p.pollJob(); h.p.schedulePoll(job); await h.p.pollJob(); assert.equal(reads(), 180)
  h.p.onHide(); await h.p.onShow(); await h.p.pollJob(); assert.equal(reads(), 180); assert.equal(h.p.data.jobMessage, '进度尚未完成，请重新读取结果')
  await h.p.refreshMap(); await h.p.pollJob(); assert.equal(reads(), 181); assert.equal(h.p.pollWindow.count, 1); assert(h.p.pollScope)
  const next = { ...job, job_id: 'next-job' }; h.p.schedulePoll(next); assert.equal(h.p.pollWindow.count, 0); assert.equal(h.p.pollScope.jobId, 'next-job')
  assert(!h.requests.some(row => row.path.endsWith('/analysis-jobs'))); h.unchanged()
})

test('完成但零候选优先明确空结果说明，状态信息仅渲染一次', async () => {
  const job = { ...queuedJob, state: 'SUCCEEDED', apply_state: 'COMPLETE', status_label: '识别已完成', status_message: '识别任务已完成，可查看结果。' }
  const h = uploadScene((route, method) => route === '/pond-maps/map-b' ? { map: mapB, items: [], latest_job: job } : response(route, method))
  await h.p.reload(); await h.p.openMap('map-b')
  assert.equal(h.p.data.jobMessage, '未识别到塘号和面积'); assert.equal(h.p.pollScope, null)
  const markup = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/pondMaps/index.wxml'), 'utf8')
  assert.equal([...markup.matchAll(/\{\{jobMessage\}\}/g)].length, 1); h.unchanged()
})

const reviewOptions = { ...editableOptions, capabilities: { ...editableOptions.capabilities, resolve: true, correct_code: true } }
function reviewScene(actions, handler) {
  const row = { ...items[0], code_text: '0034#', normalized_code: '0034', version: 3, state: 'NEEDS_REVIEW', reason_codes: ['USER_CONFIRMATION_REQUIRED'], allowed_actions: actions, matched_unit: { ...items[0].matched_unit, version: 7 } }
  const h = uploadScene((route, method, body) => {
    if (handler) { const result = handler(route, method, body, row); if (result !== undefined) return result }
    if (route === '/pond-maps/map-a') return { map: { ...mapA, default_group_id: 'group-a' }, items: [row], latest_job: { state: 'SUCCEEDED', apply_state: 'REVIEW_REQUIRED' } }
    if (route === '/pond-map-items/one/resolve') return { item: { ...row, version: 4, state: 'CORRECTED', allowed_actions: [] } }
    return response(route, method)
  }, reviewOptions)
  return { ...h, row }
}
const reviewInput = (p, field, value) => p.reviewInput({ currentTarget: { dataset: { field } }, detail: { value } })
async function selectReview(h) { await h.p.reload(); await h.p.openMap('map-a'); select(h.p, 'one'); reviewInput(h.p, 'reviewReason', '已逐塘对照原图确认') }

for (const decision of ['CREATE', 'CORRECT_AREA', 'CORRECT_CODE', 'KEEP_EXISTING', 'IGNORE']) test('人工' + decision + '仅按allowed_actions发一次命令，候选及既有塘版本按需冻结', async () => {
  const h = reviewScene([decision]); await selectReview(h)
  assert.equal(h.p.data.selectedItem.issueDisplay, '请确认塘号和面积'); assert.equal(h.p.data.reviewCode, '0034')
  if (decision === 'CORRECT_CODE') reviewInput(h.p, 'reviewCode', '0036')
  await h.p.resolveAction(decision)
  const requests = h.requests.filter(row => row.path.endsWith('/resolve')); assert.equal(requests.length, 1)
  const body = requests[0].body
  assert.equal(body.expected_version, 3); assert.equal(body.reason, '已逐塘对照原图确认'); assert.equal(body.decision, decision)
  if (['CORRECT_AREA', 'CORRECT_CODE', 'KEEP_EXISTING'].includes(decision)) assert.equal(body.expected_unit_version, 7)
  else assert.equal(body.expected_unit_version, undefined)
  if (decision === 'CREATE') { assert.equal(body.code, '0034'); assert.equal(body.area_value, '24'); assert.equal(body.area_unit, '亩'); assert.equal(body.group_id, 'group-a') }
  if (decision === 'CORRECT_CODE') { assert.equal(body.code, '0036'); assert.equal(body.area_value, undefined) }
  assert(!h.requests.some(row => row.path.endsWith('/analysis-jobs'))); assert.equal(h.f.selectedUnit().unit_id, 'original-work-unit'); h.unchanged()
})

test('缺动作/权限/原因/面积/管理组/塘版本不调用resolve，不能从readable自行授权', async () => {
  const h = reviewScene(['CREATE', 'CORRECT_AREA', 'KEEP_EXISTING', 'IGNORE']); await selectReview(h)
  reviewInput(h.p, 'reviewReason', ''); await h.p.resolveAction('IGNORE')
  reviewInput(h.p, 'reviewReason', '人工核对'); reviewInput(h.p, 'reviewArea', ''); await h.p.resolveAction('CREATE')
  reviewInput(h.p, 'reviewArea', '24'); h.p.setData({ reviewGroupId: 'group-b' }); await h.p.resolveAction('CREATE')
  h.p.data.selectedItem.matched_unit.version = undefined; await h.p.resolveAction('KEEP_EXISTING')
  h.p.setData({ canResolve: false }); await h.p.resolveAction('IGNORE')
  h.p.setData({ canResolve: true }); await h.p.resolveAction('CORRECT_CODE')
  assert(!h.requests.some(row => row.path.endsWith('/resolve'))); h.unchanged()
})

test('resolve结果未知与重复点击保留原command和双CAS，手动确认不另造操作', async () => {
  const late = deferred(); let result
  const h = reviewScene(['CORRECT_AREA'], (route, method, body, row) => { if (route.endsWith('/resolve')) { result = { item: { ...row, version: 4 } }; return late.promise } })
  await selectReview(h); const first = h.p.resolveAction('CORRECT_AREA'); await waitFor(() => h.requests.some(row => row.path.endsWith('/resolve')))
  await h.p.resolveAction('CORRECT_AREA'); late.reject(offline()); await first
  const body = h.requests.find(row => row.path.endsWith('/resolve')).body
  assert.equal(h.p.data.pendingKind, 'resolve'); await h.p.reload(); h.respond((route, method) => route.endsWith('/resolve') ? result : route === '/pond-maps/options' ? reviewOptions : response(route, method)); await h.p.retryCommand()
  assert.deepEqual(h.requests.filter(row => row.path.endsWith('/resolve')).map(row => row.body), [body, body]); assert.equal(h.p.data.pendingKind, ''); h.unchanged()
})

test('resolve409后只重读，不把新版本套到旧命令自动重发', async () => {
  const h = reviewScene(['CORRECT_AREA'], route => { if (route.endsWith('/resolve')) throw failure('VERSION_CONFLICT', 409) })
  await selectReview(h); await h.p.resolveAction('CORRECT_AREA'); await h.p.retryCommand()
  assert.equal(h.requests.filter(row => row.path.endsWith('/resolve')).length, 1); assert.equal(h.p.data.pendingKind, ''); assert.equal(h.p.data.selectedItem, null); h.unchanged()
})

for (const stage of ['company', 'permission']) test('人工核对' + stage + '变化隔离旧回包并清核对入口', async () => {
  const late = deferred(), h = reviewScene(['KEEP_EXISTING'], route => route.endsWith('/resolve') ? late.promise : undefined)
  await selectReview(h); const first = h.p.resolveAction('KEEP_EXISTING'); await waitFor(() => h.requests.some(row => row.path.endsWith('/resolve')))
  if (stage === 'company') { h.f.session.select({}, { organization_id: 'company-b', name: '公司B' }); bootstrap(h); await h.p.reload(); const before = JSON.stringify(h.p.data); late.resolve({ item: { ...h.row, version: 4 } }); await first; assert.equal(JSON.stringify(h.p.data), before) }
  else { late.reject(failure('SCOPE_FORBIDDEN', 403)); await first; assert.equal(h.p.data.canResolve, false); assert.equal(h.p.data.selectedItem, null); assert.equal(h.p.data.imageUrl, '') }
  h.unchanged()
})

test('塘号按数字顺序、分批画；没画出来的塘也能回到那一行；填到一半换塘、搜索、从详情回来都还在', async () => {
  const rows = Array.from({ length: 70 }, (_, i) => ({ ...items[0], item_id: 'p' + (70 - i), version: 1, code_text: String(70 - i), matched_unit: null })), scrolls = []
  const h = scene((route, method) => route === '/pond-maps/map-a' ? { map: mapA, items: rows, latest_job: null } : response(route, method)), codes = () => Array.from(h.p.data.ponds.items, row => row.codeDisplay)
  h.p.scrollTo = target => scrolls.push(target)
  await h.p.reload(); await h.p.openMap('map-a'); assert.deepEqual(codes().slice(0, 3), ['1', '2', '3']); assert.equal(codes().length, 30)
  h.p.onReachBottom(); assert.equal(codes().length, 60)
  h.p.chooseRow({ currentTarget: { dataset: { id: 'p2' } } }); h.p.setData({ reviewReason: '现场量过' })
  select(h.p, 'p65'); assert.equal(h.p.data.reviewReason, ''); h.p.toRow(); assert.equal(codes().length, 70); assert.deepEqual(scrolls, ['#map-stage', '#pond-row-64'])
  select(h.p, 'p2'); assert.equal(h.p.data.reviewReason, '现场量过'); find(h.p, '65'); assert.equal(h.p.data.selectedItem.item_id, 'p2'); assert.equal(h.p.data.reviewReason, '现场量过')
  h.p.onHide(); await h.p.onShow(); assert.equal(h.p.data.selectedItem.item_id, 'p2'); assert.equal(h.p.data.reviewReason, '现场量过'); assert.deepEqual(codes(), ['65'])
})
