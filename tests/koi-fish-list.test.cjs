// “我的鱼”：锦鲤公司 gallery 页换成鱼列表组件；水产公司 gallery 页不变。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm, page, failure, deferred } = require('./production-page-harness')

const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve() }
const ROOT = path.join(__dirname, '../miniprogram')

const row = (id, code, extra = {}) => ({ fish_id: id, code, variety: 'KOHAKU', variety_label: '紅白', birth_year: 2025, sex: 'FEMALE', unit_id: 'p1', unit_name: '1号锦鲤池', unit_active: true,
  status: 'KEEPING', status_label: '在养', status_date: null, photo_count: 2, latest_length_cm: 48, cover: { photo_id: 'ph-' + id, asset_id: 'a-' + id, thumb_asset_id: 't-' + id, taken_at: '2026-11-01T00:00:00Z' }, ...extra })
const listOf = (items, extra = {}) => ({ items, total: items.length, next_offset: null, counts: { keeping: 2, total: 3 }, can_manage: true, ...extra })
const OPTIONS = { varieties: [{ code: 'KOHAKU', label: '紅白' }, { code: 'SANKE', label: '大正三色' }], pools: [{ unit_id: 'p1', name: '1号锦鲤池' }, { unit_id: 'p2', name: '2号锦鲤池' }], can_manage: true }
const LIST = '/koi/fish?status=KEEPING&offset=0&limit=50'

// 按小程序 Component 的方式装一个实例（照 koi-home.test.cjs）；timers 记下 setTimeout 回调，测试里手动触发。
function component(f, timers) {
  let def
  const filename = path.join(ROOT, 'components/koi-fish-list/index.js')
  const setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length }, clearTimeout = id => { if (timers[id - 1]) timers[id - 1].fn = null }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Component: d => { def = d }, console, setTimeout, clearTimeout, require: name => name.endsWith('/farm') ? f : require(path.resolve(path.dirname(filename), name)) })
  const props = Object.fromEntries(Object.entries(def.properties || {}).map(([k, v]) => [k, v.value]))
  // setData 支持 'cards[0].thumb' 这种按路径写
  const c = { data: { ...props, ...structuredClone(def.data) }, setData(values, cb) {
    for (const [key, value] of Object.entries(values)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let t = this.data; for (const k of parts.slice(0, -1)) t = t[k]; t[parts.at(-1)] = value }
    if (cb) cb() } }
  for (const [k, fn] of Object.entries(def.methods)) c[k] = fn.bind(c)
  // IntersectionObserver 替身：记下参数和回调，测试里用 see() 手动触发“某卡片进入可见区”
  c.ios = []
  c.createIntersectionObserver = opts => { const o = { opts, margins: null, selector: '', cb: null, disconnected: false,
    relativeToViewport(m) { o.margins = m; return o }, observe(sel, cb) { o.selector = sel; o.cb = cb }, disconnect() { o.disconnected = true } }; c.ios.push(o); return o }
  const bind = o => Object.fromEntries(Object.entries(o || {}).map(([k, fn]) => [k, fn.bind(c)]))
  c.lifetimes = bind(def.lifetimes); c.pageLifetimes = bind(def.pageLifetimes)
  return c
}

// options：fish-options 的返回（函数则每次调用）；memory：本机存储（鱼池记忆），默认每次新建。
function setup(type, handler, { download, options = OPTIONS, memory = new Map() } = {}) {
  globalThis.wx = { getStorageSync: k => memory.get(k), setStorageSync: (k, v) => memory.set(k, v) }
  const boot = { organization: { business_type: type }, member: { permissions: ['photos.read', 'photos.submit'] }, units: [] }
  const h = farm((url, method, body) => url === '/bootstrap' ? boot : url === '/koi/fish-options' ? (typeof options === 'function' ? options() : options) : handler(url, method, body))
  h.f.session.save('bootstrap', boot)
  const downloads = []
  h.f.files.download = download || (assetId => { downloads.push(assetId); return Promise.resolve('/tmp/' + assetId) })
  const titles = [], timers = []
  const p = page('gallery', h.f, { setNavigationBarTitle: x => titles.push(x.title) }), raw = p.setData
  p.setData = (values, cb) => { raw(values); if (cb) cb() }
  const list = component(h.f, timers)
  if (list.lifetimes.attached) list.lifetimes.attached()
  p.selectComponent = id => id === '#fish' ? list : null
  return { ...h, p, list, titles, timers, downloads, memory }
}
const fishRequests = h => h.requests.filter(r => r.path === '/koi/fish' || r.path.startsWith('/koi/fish?'))
const liveObserver = h => h.list.ios.filter(o => !o.disconnected).at(-1)
// 让这些卡片“进入可见区”（ratio 默认 1）
const see = (h, ids, ratio = 1) => { const o = liveObserver(h); assert.ok(o, '应有在用的可见区观察器'); for (const id of ids) o.cb({ id: '', dataset: { id }, intersectionRatio: ratio }) }
const seeAll = h => see(h, h.list.data.cards.map(c => c.id))
const param = (url, key) => new URL('https://x' + url).searchParams.get(key)
const rows = (from, to, extra) => Array.from({ length: to - from + 1 }, (_, i) => row('f' + (from + i), 'K-' + String(from + i).padStart(3, '0'), extra))

test('锦鲤公司：gallery 显示鱼列表，条数、卡片、小图都对', async () => {
  const h = setup('KOI', () => listOf([row('f1', 'K-001'), row('f2', 'K-002', { status: 'SOLD', status_label: '已出售', cover: null, photo_count: 0, unit_active: false })]))
  await h.p.reload(); await flush()
  assert.equal(h.p.data.isKoi, true)
  assert.deepEqual(h.titles, ['我的鱼'])
  assert.deepEqual(fishRequests(h).map(r => r.path), [LIST])
  assert.ok(h.requests.some(r => r.path === '/koi/fish-options'))
  assert.ok(!h.requests.some(r => r.path.startsWith('/photos')))
  const d = h.list.data
  assert.equal(d.countText, '在养 2 条 · 已建档 3 条')
  assert.equal(d.canManage, true)
  assert.equal(d.cards.length, 2)
  assert.equal(d.cards[0].title, 'K-001 · 紅白')
  assert.equal(d.cards[0].line, '2025 年生 · 雌 · 1号锦鲤池 · 体长 48 cm')
  assert.equal(d.cards[0].photoText, '2 张照片')
  assert.equal(d.cards[0].statusLabel, '')
  assert.equal(d.cards[0].thumb, '')
  seeAll(h); await flush()
  assert.equal(d.cards[0].thumb, '/tmp/t-f1')
  assert.equal(d.cards[1].statusLabel, '已出售')
  assert.equal(d.cards[1].hasPhoto, false)
  assert.ok(d.cards[1].line.includes('（已停用）'))
  assert.deepEqual(h.downloads, ['t-f1'])
  // 点卡片进详情，新建进编辑页
  h.list.open({ currentTarget: { dataset: { id: 'f1' } } })
  h.list.create()
  assert.deepEqual(h.routes, ['/koi/fish/detail/index?fish_id=f1', '/koi/fish/edit/index'])
})

test('切到“已离场”带 status=GONE 重读；搜索停 300 毫秒后带 q 查', async () => {
  const h = setup('KOI', () => listOf([row('f1', 'K-001')]))
  await h.p.reload(); await flush()
  await h.list.pickStatus({ currentTarget: { dataset: { code: 'GONE' } } }); await flush()
  assert.equal(h.list.data.status, 'GONE')
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=GONE&offset=0&limit=50')
  h.list.searchInput({ detail: { value: 'k-0' } })
  h.list.searchInput({ detail: { value: 'k-00' } })
  const live = h.timers.filter(t => t.fn)
  assert.equal(live.length, 1)
  assert.equal(live[0].ms, 300)
  live[0].fn(); await flush()
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=GONE&q=k-00&offset=0&limit=50')
  assert.equal(fishRequests(h).length, 3)
})

test('没有管理权限时没有新建入口；空列表显示“还没有鱼档案”', async () => {
  const h = setup('KOI', () => listOf([], { counts: { keeping: 0, total: 0 }, can_manage: false }))
  await h.p.reload(); await flush()
  assert.equal(h.list.data.canManage, false)
  assert.equal(h.list.data.empty, true)
  assert.equal(h.list.data.emptyText, '还没有鱼档案')
  h.list.create()
  assert.deepEqual(h.routes, [])
  const wxml = fs.readFileSync(path.join(ROOT, 'components/koi-fish-list/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{canManage\}\}"[^>]*>新建鱼档案/)
  assert.match(wxml, /wx:if="\{\{canManage && noFish\}\}"[^>]*>新建第一条/)
  assert.equal(h.list.data.noFish, true)
})

test('读取失败显示错误，重试后成功；不再有“只显示前 500 条”', async () => {
  let n = 0
  const h = setup('KOI', () => { n++; if (n === 1) throw failure('UPSTREAM_UNAVAILABLE', 503); return listOf([row('f1', 'K-001')]) })
  await h.p.reload(); await flush()
  assert.ok(h.list.data.error)
  assert.equal(h.list.data.loading, false)
  assert.equal(h.list.data.cards.length, 0)
  await h.list.retry(); await flush()
  assert.equal(h.list.data.error, '')
  assert.equal(h.list.data.cards.length, 1)
  assert.equal(h.list.data.endText, '已经到底了（共 1 条）')
  const wxml = fs.readFileSync(path.join(ROOT, 'components/koi-fish-list/index.wxml'), 'utf8')
  assert.match(wxml, /ui-feedback is-error/)
  assert.doesNotMatch(wxml, /500 条|truncated/)
})

test('读鱼列表得到 404：提示“鱼档案功能还没开通，请联系平台”；其它错误照旧', async () => {
  const h = setup('KOI', () => { throw failure('NOT_FOUND', 404) })
  await h.p.reload(); await flush()
  assert.equal(h.list.data.error, '鱼档案功能还没开通，请联系平台')
  const h2 = setup('KOI', () => { throw failure('UPSTREAM_UNAVAILABLE', 503) })
  await h2.p.reload(); await flush()
  assert.ok(h2.list.data.error)
  assert.notEqual(h2.list.data.error, '鱼档案功能还没开通，请联系平台')
})

test('旧请求晚到被丢弃；小图下载失败显示占位', async () => {
  const slow = deferred()
  let n = 0
  const h = setup('KOI', url => { n++; if (n === 1) return slow.promise; return listOf([row('f2', 'K-NEW')]) }, { download: () => Promise.reject(Object.assign(new Error('下载失败'), { status: 500 })) })
  const first = h.p.reload(); await flush()
  await h.list.pickStatus({ currentTarget: { dataset: { code: 'ALL' } } }); await flush()
  slow.resolve(listOf([row('f1', 'K-OLD')])); await first; await flush()
  assert.deepEqual(Array.from(h.list.data.cards, c => c.title), ['K-NEW · 紅白'])
  seeAll(h); await flush()
  assert.equal(h.list.data.cards[0].thumb, '')
  assert.equal(h.list.data.cards[0].thumbFailed, true)
})

test('水产公司：gallery 仍请求 /photos，不请求 /koi/fish（水产不变）', async () => {
  const h = setup('AQUACULTURE', () => ({ items: [] }))
  await h.p.reload(); await flush()
  assert.ok(!h.p.data.isKoi)
  assert.ok(h.requests.some(r => r.path.startsWith('/photos')))
  assert.equal(fishRequests(h).length, 0)
  assert.deepEqual(h.titles, [])
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/gallery/index.wxml'), 'utf8')
  assert.match(wxml, /<koi-fish-list wx:if="\{\{isKoi\}\}" id="fish"\s*\/>/)
  assert.match(wxml, /<block wx:else>/)
})

test('从锦鲤切回水产：isKoi 变回 false，标题改回“农事照片”', async () => {
  const h = setup('KOI', url => url.startsWith('/koi/fish') ? listOf([]) : { items: [] })
  await h.p.reload(); await flush()
  assert.equal(h.p.data.isKoi, true)
  h.f.session.save('bootstrap', { organization: { business_type: 'AQUACULTURE' }, member: { permissions: ['photos.read'] }, units: [] })
  await h.p.reload(); await flush()
  assert.equal(h.p.data.isKoi, false)
  assert.equal(h.titles.at(-1), '农事照片')
  assert.ok(h.requests.some(r => r.path.startsWith('/photos')))
})

test('同一会话再次显示：封面没变的不再下载，沿用旧小图；封面换了的重下', async () => {
  let cover2 = 't-f2'
  const h = setup('KOI', () => listOf([row('f1', 'K-001'), row('f2', 'K-002', { cover: { photo_id: 'x', asset_id: 'a-f2', thumb_asset_id: cover2, taken_at: '2026-11-01T00:00:00Z' } })]))
  await h.p.reload(); await flush(); seeAll(h); await flush()
  assert.deepEqual(h.downloads, ['t-f1', 't-f2'])
  cover2 = 't-f2-new'
  await h.p.reload(); await flush()
  // 沿用的小图重读后立刻有，不用等进入可见区
  assert.equal(h.list.data.cards[0].thumb, '/tmp/t-f1')
  seeAll(h); await flush()
  assert.deepEqual(h.downloads, ['t-f1', 't-f2', 't-f2-new'])
  assert.equal(h.list.data.cards[0].thumb, '/tmp/t-f1')
  assert.equal(h.list.data.cards[1].thumb, '/tmp/t-f2-new')
})

// ——— 鱼多时的四项改进：鱼池/品种筛选、分批加载、小图只下载看得到的 ———
const ids = h => Array.from(h.list.data.cards, c => c.id)

test('鱼池、品种两个选择器：选项 = 全部 + fish-options；选中后带 unit_id / variety 从第一批重读', async () => {
  const h = setup('KOI', () => listOf([row('f1', 'K-001')]))
  await h.p.reload(); await flush()
  assert.deepEqual(Array.from(h.list.data.pools, p => p.name), ['全部鱼池', '1号锦鲤池', '2号锦鲤池'])
  assert.deepEqual(Array.from(h.list.data.varieties, v => v.label), ['全部品种', '紅白', '大正三色'])
  assert.equal(h.list.data.poolIndex, 0)
  assert.equal(h.list.data.varietyIndex, 0)
  await h.list.pickPool({ detail: { value: 2 } }); await flush()
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=KEEPING&unit_id=p2&offset=0&limit=50')
  assert.equal(h.list.data.poolIndex, 2)
  await h.list.pickVariety({ detail: { value: 1 } }); await flush()
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=KEEPING&unit_id=p2&variety=KOHAKU&offset=0&limit=50')
  // 选同一个不重读；改筛选时不重读 fish-options
  await h.list.pickVariety({ detail: { value: 1 } }); await flush()
  assert.equal(fishRequests(h).length, 3)
  assert.equal(h.requests.filter(r => r.path === '/koi/fish-options').length, 1)
  // 回到全部鱼池
  await h.list.pickPool({ detail: { value: 0 } }); await flush()
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=KEEPING&variety=KOHAKU&offset=0&limit=50')
  const wxml = fs.readFileSync(path.join(ROOT, 'components/koi-fish-list/index.wxml'), 'utf8')
  assert.match(wxml, /<large-selector range="\{\{pools\}\}" range-key="name" value="\{\{poolIndex\}\}"[^>]*bindchange="pickPool"/)
  assert.match(wxml, /<large-selector range="\{\{varieties\}\}" range-key="label" value="\{\{varietyIndex\}\}"[^>]*bindchange="pickVariety"/)
  assert.match(wxml, /⌄/)
  const json = JSON.parse(fs.readFileSync(path.join(ROOT, 'components/koi-fish-list/index.json'), 'utf8'))
  assert.equal(json.usingComponents['large-selector'], '/components/large-selector/index')
  assert.equal(json.styleIsolation, 'apply-shared')
})

test('鱼池按公司记住；品种不记；记下的鱼池不在选项里时回到全部鱼池并清掉记忆', async () => {
  const memory = new Map()
  const h = setup('KOI', () => listOf([row('f1', 'K-001')]), { memory })
  await h.p.reload(); await flush()
  await h.list.pickPool({ detail: { value: 1 } }); await flush()
  await h.list.pickVariety({ detail: { value: 2 } }); await flush()
  assert.equal(memory.get('koi:fish-pool:company-a'), 'p1')
  assert.deepEqual([...memory.keys()], ['koi:fish-pool:company-a'])
  // 下次打开（新组件）：第一批就带记下的鱼池，品种回到全部
  const again = setup('KOI', () => listOf([row('f1', 'K-001')]), { memory })
  await again.p.reload(); await flush()
  assert.deepEqual(fishRequests(again).map(r => r.path), ['/koi/fish?status=KEEPING&unit_id=p1&offset=0&limit=50'])
  assert.equal(again.list.data.poolIndex, 1)
  assert.equal(again.list.data.varietyIndex, 0)
  // 鱼池 p1 停用/移出范围：回到全部鱼池重读，记忆清掉，第一次（带 p1）的结果作废
  const gone = setup('KOI', url => param(url, 'unit_id') === 'p1' ? listOf([row('old', 'K-OLD')]) : listOf([row('f9', 'K-009')]), { memory, options: { ...OPTIONS, pools: [{ unit_id: 'p2', name: '2号锦鲤池' }] } })
  await gone.p.reload(); await flush()
  assert.deepEqual(fishRequests(gone).map(r => r.path), ['/koi/fish?status=KEEPING&unit_id=p1&offset=0&limit=50', LIST])
  assert.deepEqual(ids(gone), ['f9'])
  assert.equal(gone.list.data.poolIndex, 0)
  assert.equal(gone.list.data.unitId, '')
  assert.equal(memory.get('koi:fish-pool:company-a'), '')
  assert.equal(gone.list.data.loading, false)
})

test('分批：触底读下一批（offset=next_offset），按 fish_id 去重；next_offset 为 null 后不再请求并显示“已经到底了（共 N 条）”', async () => {
  const second = deferred()
  const h = setup('KOI', url => param(url, 'offset') === '0' ? listOf(rows(1, 3), { total: 5, next_offset: 3 }) : second.promise)
  await h.p.reload(); await flush()
  assert.deepEqual(ids(h), ['f1', 'f2', 'f3'])
  assert.equal(h.list.data.endText, '')
  assert.equal(h.list.data.nextOffset, 3)
  h.p.onReachBottom(); await flush()
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=KEEPING&offset=3&limit=50')
  assert.equal(h.list.data.loadingMore, true)
  // 加载中再触底不重复请求
  h.p.onReachBottom(); await flush()
  assert.equal(fishRequests(h).length, 2)
  // 两批之间有人新建：f3 又出现在第二批
  second.resolve(listOf([row('f3', 'K-003'), row('f4', 'K-004'), row('f5', 'K-005'), row('f5', 'K-005')], { total: 5, next_offset: null })); await flush()
  assert.deepEqual(ids(h), ['f1', 'f2', 'f3', 'f4', 'f5'])
  assert.equal(h.list.data.loadingMore, false)
  assert.equal(h.list.data.nextOffset, null)
  assert.equal(h.list.data.endText, '已经到底了（共 5 条）')
  h.p.onReachBottom(); await flush()
  assert.equal(fishRequests(h).length, 2)
  // 锦鲤公司触底不走照片分页
  assert.ok(!h.requests.some(r => r.path.startsWith('/photos')))
  const wxml = fs.readFileSync(path.join(ROOT, 'components/koi-fish-list/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{loadingMore\}\}"[^>]*>正在加载…/)
  assert.match(wxml, /\{\{endText\}\}/)
})

test('加载更多失败：不清空已显示的卡片，底部“加载失败，点这里重试”，点了重试成功', async () => {
  let fail = true
  const h = setup('KOI', url => {
    if (param(url, 'offset') === '0') return listOf(rows(1, 2), { total: 3, next_offset: 2 })
    if (fail) { fail = false; throw failure('UPSTREAM_UNAVAILABLE', 503) }
    return listOf([row('f3', 'K-003')], { total: 3, next_offset: null })
  })
  await h.p.reload(); await flush()
  await h.list.loadMore(); await flush()
  assert.deepEqual(ids(h), ['f1', 'f2'])
  assert.equal(h.list.data.moreError, '加载失败，点这里重试')
  assert.equal(h.list.data.error, '')
  assert.equal(h.list.data.loadingMore, false)
  assert.equal(h.list.data.endText, '')
  const wxml = fs.readFileSync(path.join(ROOT, 'components/koi-fish-list/index.wxml'), 'utf8')
  assert.match(wxml, /wx:elif="\{\{moreError\}\}"[^>]*aria-role="button"[^>]*bindtap="loadMore">\{\{moreError\}\}/)
  await h.list.loadMore(); await flush()
  assert.deepEqual(ids(h), ['f1', 'f2', 'f3'])
  assert.equal(h.list.data.moreError, '')
  assert.equal(h.list.data.endText, '已经到底了（共 3 条）')
})

test('改筛选后，旧的“加载更多”晚到被丢弃', async () => {
  const late = deferred()
  const h = setup('KOI', url => param(url, 'status') === 'GONE' ? listOf([row('g1', 'K-G1', { status: 'SOLD', status_label: '已出售' })], { total: 1 })
    : param(url, 'offset') === '0' ? listOf(rows(1, 2), { total: 4, next_offset: 2 }) : late.promise)
  await h.p.reload(); await flush()
  h.list.loadMore(); await flush()
  await h.list.pickStatus({ currentTarget: { dataset: { code: 'GONE' } } }); await flush()
  assert.deepEqual(ids(h), ['g1'])
  assert.equal(h.list.data.loadingMore, false)
  late.resolve(listOf(rows(3, 4), { total: 4, next_offset: null })); await flush()
  assert.deepEqual(ids(h), ['g1'])
  assert.equal(h.list.data.endText, '已经到底了（共 1 条）')
})

test('小图懒加载：卡片进入可见区才下载，未进入的不下载；最多 4 张同时下；追加后重新观察，隐藏时断开', async () => {
  const pending = []
  const h = setup('KOI', url => param(url, 'offset') === '0' ? listOf(rows(1, 6), { total: 8, next_offset: 6 }) : listOf(rows(7, 8), { total: 8, next_offset: null }),
    { download: asset => { pending.push(asset); return new Promise(() => {}) } })
  await h.p.reload(); await flush()
  assert.deepEqual(pending, [])
  const o = liveObserver(h)
  assert.deepEqual({ ...o.opts }, { observeAll: true })
  assert.deepEqual({ ...o.margins }, { bottom: 300 })
  assert.equal(o.selector, '.kfl-card')
  see(h, ['f2']); await flush()
  assert.deepEqual(pending, ['t-f2'])
  // 再次进入、离开可见区（ratio 0）都不重复排队
  see(h, ['f2']); see(h, ['f3'], 0); await flush()
  assert.deepEqual(pending, ['t-f2'])
  see(h, ['f1', 'f3', 'f4', 'f5', 'f6']); await flush()
  assert.deepEqual(pending, ['t-f2', 't-f1', 't-f3', 't-f4'])
  // 追加第二批：旧观察器断开、新观察器接手
  await h.list.loadMore(); await flush()
  assert.equal(o.disconnected, true)
  assert.notEqual(liveObserver(h), o)
  assert.deepEqual(ids(h).slice(-2), ['f7', 'f8'])
  h.list.pageLifetimes.hide()
  assert.equal(h.list.ios.filter(x => !x.disconnected).length, 0)
})

test('小图懒加载：已下好的进入可见区不重下；同 id+asset 重读后沿用', async () => {
  const h = setup('KOI', () => listOf(rows(1, 2)))
  await h.p.reload(); await flush()
  see(h, ['f1']); await flush()
  assert.deepEqual(h.downloads, ['t-f1'])
  see(h, ['f1']); await flush()
  assert.deepEqual(h.downloads, ['t-f1'])
  await h.p.reload(); await flush()
  assert.equal(h.list.data.cards[0].thumb, '/tmp/t-f1')
  seeAll(h); await flush()
  assert.deepEqual(h.downloads, ['t-f1', 't-f2'])
})

test('排序：默认不带参数，选了才带 sort，触底接着用；读到的顺序照接口给的', async () => {
  const h = setup('KOI', url => param(url, 'offset') === '50' ? listOf(rows(51, 60), { total: 60 }) : listOf(rows(1, 50), { total: 60, next_offset: 50 }))
  await h.p.reload(); await flush()
  assert.equal(fishRequests(h).at(-1).path, LIST)
  await h.list.pickSort({ detail: { value: 2 } }); await flush()
  assert.equal(param(fishRequests(h).at(-1).path, 'sort'), '-length')
  await h.list.loadMore(); await flush()
  assert.equal(param(fishRequests(h).at(-1).path, 'sort'), '-length')
  assert.equal(ids(h).length, 60)
  await h.list.pickSort({ detail: { value: 0 } }); await flush()
  assert.equal(fishRequests(h).at(-1).path, LIST)
})

test('水产公司照片页触底仍走原 /photos 分页（水产不变）', async () => {
  const h = setup('AQUACULTURE', url => ({ items: param(url, 'offset') === '30' ? [{ photo_id: 'last' }] : Array.from({ length: 30 }, (_, i) => ({ photo_id: 'p' + i })), total: 31 }))
  await h.p.reload(); await flush()
  assert.ok(!h.p.data.isKoi)
  assert.equal(h.p.data.list.foot.state, 'more')
  h.p.onReachBottom(); await flush()
  assert.ok(h.requests.some(r => r.path.startsWith('/photos') && r.path.includes('offset=30')))
  assert.equal(h.p.data.list.foot.state, 'end')
  assert.equal(fishRequests(h).length, 0)
  assert.equal(h.list.data.loaded, false)
})

// ——— 修复轮 1：选项失败兜底、loadMore 用筛选快照、返回页面恢复已加载条数 ———
test('fish-options 读失败：以前读到过就沿用旧选项照常显示列表，下次再读；本公司第一次就失败才整页报错', async () => {
  let optionsFail = false
  const h = setup('KOI', () => listOf(rows(1, 2)), { options: () => { if (optionsFail) throw failure('UPSTREAM_UNAVAILABLE', 503); return OPTIONS } })
  await h.p.reload(); await flush()
  await h.list.pickPool({ detail: { value: 2 } }); await flush()
  optionsFail = true
  await h.p.reload(); await flush()
  assert.equal(h.list.data.error, '')
  assert.deepEqual(ids(h), ['f1', 'f2'])
  assert.equal(h.list.data.loading, false)
  assert.deepEqual(Array.from(h.list.data.pools, p => p.name), ['全部鱼池', '1号锦鲤池', '2号锦鲤池'])
  assert.equal(h.list.data.poolIndex, 2)
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=KEEPING&unit_id=p2&offset=0&limit=50')
  // 失败后下次改筛选时再读一次选项
  const before = h.requests.filter(r => r.path === '/koi/fish-options').length
  optionsFail = false
  await h.list.pickStatus({ currentTarget: { dataset: { code: 'ALL' } } }); await flush()
  assert.equal(h.requests.filter(r => r.path === '/koi/fish-options').length, before + 1)
  // 本公司第一次读选项就失败：整页报错
  const first = setup('KOI', () => listOf(rows(1, 2)), { options: () => { throw failure('UPSTREAM_UNAVAILABLE', 503) } })
  await first.p.reload(); await flush()
  assert.ok(first.list.data.error)
  assert.equal(first.list.data.cards.length, 0)
})

test('搜索停顿 300ms 内触底：loadMore 仍用本次读取的筛选条件接着读，不拿新编号接旧 offset', async () => {
  const h = setup('KOI', url => param(url, 'offset') === '0' ? listOf(rows(1, 3), { total: 5, next_offset: 3 }) : listOf(rows(4, 5), { total: 5, next_offset: null }))
  await h.p.reload(); await flush()
  h.list.searchInput({ detail: { value: 'K-9' } })
  await h.list.loadMore(); await flush()
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=KEEPING&offset=3&limit=50')
  // 停顿到了才用新编号从第一批重读
  h.timers.filter(t => t.fn).at(-1).fn(); await flush()
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=KEEPING&q=K-9&offset=0&limit=50')
})

test('已加载 120 条后返回页面：按 offset 0/100、limit 100 读两批恢复 120 条，小图沿用；改筛选时只读第一批', async () => {
  let all = rows(1, 120)
  const h = setup('KOI', url => {
    const offset = Number(param(url, 'offset')), limit = Number(param(url, 'limit')), items = all.slice(offset, offset + limit)
    return listOf(items, { total: all.length, next_offset: offset + items.length < all.length ? offset + items.length : null })
  })
  await h.p.reload(); await flush()
  await h.list.loadMore(); await flush()
  await h.list.loadMore(); await flush()
  assert.equal(h.list.data.cards.length, 120)
  see(h, ['f1']); await flush()
  assert.equal(h.downloads.length, 1)
  let n = fishRequests(h).length
  h.list.pageLifetimes.hide()
  await h.p.reload(); await flush()
  assert.deepEqual(fishRequests(h).slice(n).map(r => r.path), ['/koi/fish?status=KEEPING&offset=0&limit=100', '/koi/fish?status=KEEPING&offset=100&limit=100'])
  assert.equal(h.list.data.cards.length, 120)
  assert.equal(h.list.data.endText, '已经到底了（共 120 条）')
  assert.equal(h.list.data.cards[0].thumb, '/tmp/t-f1')
  assert.equal(h.downloads.length, 1)
  assert.equal(h.list.data.loading, false)
  // 期间别人又建了 30 条：仍恢复到 120 条，多出来的触底再读（从 offset 120 接着读）
  all = rows(1, 150)
  n = fishRequests(h).length
  await h.p.reload(); await flush()
  assert.deepEqual(fishRequests(h).slice(n).map(r => r.path), ['/koi/fish?status=KEEPING&offset=0&limit=100', '/koi/fish?status=KEEPING&offset=100&limit=100'])
  assert.equal(h.list.data.cards.length, 120)
  assert.equal(h.list.data.nextOffset, 120)
  await h.list.loadMore(); await flush()
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=KEEPING&offset=120&limit=50')
  assert.equal(h.list.data.cards.length, 150)
  // 改筛选：只读第一批 50 条
  await h.list.pickStatus({ currentTarget: { dataset: { code: 'ALL' } } }); await flush()
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=ALL&offset=0&limit=50')
  assert.equal(h.list.data.cards.length, 50)
})

test('返回页面恢复时中途一批失败：先显示读到的，底部可重试', async () => {
  const all = rows(1, 120)
  let failSecond = false
  const h = setup('KOI', url => {
    const offset = Number(param(url, 'offset')), limit = Number(param(url, 'limit'))
    if (failSecond && offset === 100) throw failure('UPSTREAM_UNAVAILABLE', 503)
    const items = all.slice(offset, offset + limit)
    return listOf(items, { total: all.length, next_offset: offset + items.length < all.length ? offset + items.length : null })
  })
  await h.p.reload(); await flush()
  await h.list.loadMore(); await flush()
  await h.list.loadMore(); await flush()
  failSecond = true
  await h.p.reload(); await flush()
  assert.equal(h.list.data.error, '')
  assert.equal(h.list.data.cards.length, 100)
  assert.equal(h.list.data.moreError, '加载失败，点这里重试')
  assert.equal(h.list.data.nextOffset, 100)
  failSecond = false
  await h.list.loadMore(); await flush()
  assert.equal(h.list.data.cards.length, 120)
  assert.equal(h.list.data.moreError, '')
})

test('鱼列表卡片：有视频时“3 张照片 · 1 段视频”，没有时只写“3 张照片”', async () => {
  const h = setup('KOI', () => listOf([row('f1', 'K-001', { photo_count: 3, video_count: 1 }), row('f2', 'K-002', { photo_count: 3, video_count: 0 })]))
  await h.p.reload(); await flush()
  assert.deepEqual(Array.from(h.list.data.cards, c => c.photoText), ['3 张照片 · 1 段视频', '3 张照片'])
})
