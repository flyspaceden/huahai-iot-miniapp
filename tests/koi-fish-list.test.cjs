// “我的鱼”：锦鲤公司 gallery 页换成鱼列表组件；水产公司 gallery 页不变。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm, page, failure, deferred } = require('./production-page-harness')

const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve() }
const ROOT = path.join(__dirname, '../miniprogram')

const row = (id, code, extra = {}) => ({ fish_id: id, code, variety: 'KOHAKU', variety_label: '紅白', birth_year: 2025, sex: 'FEMALE', unit_id: 'p1', unit_name: '1号锦鲤池', unit_active: true,
  status: 'KEEPING', status_label: '在养', status_date: null, photo_count: 2, latest_length_cm: 48, cover: { photo_id: 'ph-' + id, asset_id: 'a-' + id, thumb_asset_id: 't-' + id, taken_at: '2026-11-01T00:00:00Z' }, ...extra })
const listOf = (items, extra = {}) => ({ items, counts: { keeping: 2, total: 3 }, truncated: false, can_manage: true, ...extra })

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
  const bind = o => Object.fromEntries(Object.entries(o || {}).map(([k, fn]) => [k, fn.bind(c)]))
  c.lifetimes = bind(def.lifetimes); c.pageLifetimes = bind(def.pageLifetimes)
  return c
}

function setup(type, handler, { download } = {}) {
  const boot = { organization: { business_type: type }, member: { permissions: ['photos.read', 'photos.submit'] }, units: [] }
  const h = farm((url, method, body) => url === '/bootstrap' ? boot : handler(url, method, body))
  h.f.session.save('bootstrap', boot)
  const downloads = []
  h.f.files.download = download || (assetId => { downloads.push(assetId); return Promise.resolve('/tmp/' + assetId) })
  const titles = [], timers = []
  const p = page('gallery', h.f, { setNavigationBarTitle: x => titles.push(x.title) }), raw = p.setData
  p.setData = (values, cb) => { raw(values); if (cb) cb() }
  const list = component(h.f, timers)
  if (list.lifetimes.attached) list.lifetimes.attached()
  p.selectComponent = id => id === '#fish' ? list : null
  return { ...h, p, list, titles, timers, downloads }
}
const fishRequests = h => h.requests.filter(r => r.path.startsWith('/koi/fish'))

test('锦鲤公司：gallery 显示鱼列表，条数、卡片、小图都对', async () => {
  const h = setup('KOI', () => listOf([row('f1', 'K-001'), row('f2', 'K-002', { status: 'SOLD', status_label: '已出售', cover: null, photo_count: 0, unit_active: false })]))
  await h.p.reload(); await flush()
  assert.equal(h.p.data.isKoi, true)
  assert.deepEqual(h.titles, ['我的鱼'])
  assert.deepEqual(fishRequests(h).map(r => r.path), ['/koi/fish?status=KEEPING'])
  assert.ok(!h.requests.some(r => r.path.startsWith('/photos')))
  const d = h.list.data
  assert.equal(d.countText, '在养 2 条 · 已建档 3 条')
  assert.equal(d.canManage, true)
  assert.equal(d.cards.length, 2)
  assert.equal(d.cards[0].title, 'K-001 · 紅白')
  assert.equal(d.cards[0].line, '2025 年生 · 雌 · 1号锦鲤池 · 体长 48 cm')
  assert.equal(d.cards[0].photoText, '2 张照片')
  assert.equal(d.cards[0].statusLabel, '')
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
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=GONE')
  h.list.searchInput({ detail: { value: 'k-0' } })
  h.list.searchInput({ detail: { value: 'k-00' } })
  const live = h.timers.filter(t => t.fn)
  assert.equal(live.length, 1)
  assert.equal(live[0].ms, 300)
  live[0].fn(); await flush()
  assert.equal(fishRequests(h).at(-1).path, '/koi/fish?status=GONE&q=k-00')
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

test('读取失败显示错误，重试后成功；只显示前 500 条时有提示', async () => {
  let n = 0
  const h = setup('KOI', () => { n++; if (n === 1) throw failure('UPSTREAM_UNAVAILABLE', 503); return listOf([row('f1', 'K-001')], { truncated: true }) })
  await h.p.reload(); await flush()
  assert.ok(h.list.data.error)
  assert.equal(h.list.data.loading, false)
  assert.equal(h.list.data.cards.length, 0)
  await h.list.retry(); await flush()
  assert.equal(h.list.data.error, '')
  assert.equal(h.list.data.cards.length, 1)
  assert.equal(h.list.data.truncated, true)
  const wxml = fs.readFileSync(path.join(ROOT, 'components/koi-fish-list/index.wxml'), 'utf8')
  assert.match(wxml, /ui-feedback is-error/)
  assert.match(wxml, /只显示前 500 条，请用编号搜索/)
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
  assert.deepEqual(h.list.data.cards.map(c => c.title), ['K-NEW · 紅白'])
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
  await h.p.reload(); await flush()
  assert.deepEqual(h.downloads, ['t-f1', 't-f2'])
  cover2 = 't-f2-new'
  await h.p.reload(); await flush()
  assert.deepEqual(h.downloads, ['t-f1', 't-f2', 't-f2-new'])
  assert.equal(h.list.data.cards[0].thumb, '/tmp/t-f1')
  assert.equal(h.list.data.cards[1].thumb, '/tmp/t-f2-new')
})
