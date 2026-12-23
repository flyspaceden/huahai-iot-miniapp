// 锦鲤鱼档案详情页：资料、成长记录（含待上传）、参赛/变动记录、换池、补体长、删除、过期结果丢弃。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm, deferred } = require('./production-page-harness')

const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve() }
const ROOT = path.join(__dirname, '../miniprogram')
const DETAIL = '/koi/fish/f1'
const today = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)

const fishRow = (extra = {}) => ({
  fish_id: 'f1', code: 'K-012', variety: 'KOHAKU', variety_label: '紅白', birth_year: 2025, sex: 'FEMALE', unit_id: 'p1', unit_name: '1号锦鲤池', unit_active: true,
  status: 'KEEPING', status_label: '在养', status_date: null, photo_count: 2, latest_length_cm: 48,
  cover: { photo_id: 'ph2', asset_id: 'a2', thumb_asset_id: 't2', taken_at: '2026-11-01T00:00:00Z' },
  origin: 'PURCHASED', breeder: '大日养鱼场', note: null, version: 3, ...extra,
})
const detailOf = (extra = {}, fish = {}) => ({
  fish: fishRow(fish),
  // 故意乱序给，页面要按拍摄时间新的在前排
  photos: [
    { photo_id: 'ph2', asset_id: 'a2', thumb_asset_id: 't2', taken_at: '2026-11-01T00:00:00Z', length_cm: 48, unit_name: '1号锦鲤池', can_void: true },
    { photo_id: 'ph1', asset_id: 'a1', thumb_asset_id: null, taken_at: '2026-05-01T00:00:00Z', length_cm: null, unit_name: '1号锦鲤池', can_void: false },
  ],
  shows: [{ show_id: 's1', show_name: '全日本总合锦鲤品评会', show_year: 2026, class_name: '55 部', placing: '部门优胜', can_void: true }],
  events: [
    { kind: 'MOVE', from_label: '1号锦鲤池', to_label: '2号锦鲤池', effective_date: '2026-11-20', recorded_at: '2026-11-20T02:00:00Z' },
    { kind: 'STATUS', from_label: '在养', to_label: '已出售', effective_date: '2026-11-26', recorded_at: '2026-11-26T02:00:00Z' },
  ],
  can_manage: true, can_delete: true, ...extra,
})
const optionsOf = () => ({ varieties: [], sexes: [], origins: [], statuses: [], pools: [{ unit_id: 'p1', name: '1号锦鲤池' }, { unit_id: 'p2', name: '2号锦鲤池' }], can_manage: true })

// 测试用离线队列：只实现页面用到的 list / subscribe，change() 模拟队列写入后通知。
function fakeQueue(items = []) {
  const listeners = new Set()
  return { items, listeners, list: () => items.map(x => ({ ...x })), subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) }, change() { for (const fn of [...listeners]) fn() } }
}

// 装分包页：farm 换成测试桩；modal 依次取 answers 里的回答（{confirm, content}），用完默认点“确定”。
// units：bootstrap 里的鱼池（带 business_timezone）；now：页面里“现在”的固定时刻（ISO），不给就用真实时间。
function load(handler, { answers = [], queue = fakeQueue(), sheet = 0, stack = 2, units = [], now } = {}) {
  const boot = { organization: { business_type: 'KOI' }, member: { permissions: ['photos.read', 'koi.fish.manage', 'photos.void'] }, units }
  const h = farm((url, method, body) => handler(url, method, body))
  h.f.session.save('bootstrap', boot)
  h.f.queue = queue
  const downloads = []
  h.f.files.download = assetId => { downloads.push(assetId); return Promise.resolve('/tmp/' + assetId) }
  const modals = [], toasts = [], previews = [], sheets = [], backs = []
  const filename = path.join(ROOT, 'koi/fish/detail/index.js')
  let def
  const platform = {
    setNavigationBarTitle() {}, showToast: x => toasts.push(x), navigateTo: x => h.routes.push(x.url), switchTab: x => h.routes.push(x.url),
    navigateBack: x => backs.push(x || {}), previewImage: x => { previews.push(x); if (x.success) x.success() },
    showActionSheet: x => { sheets.push(x); if (x.success) x.success({ tapIndex: typeof sheet === 'function' ? sheet(x) : sheet }) },
    showModal: x => { modals.push(x); const a = answers.length ? answers.shift() : { confirm: true }; if (x.success) x.success({ confirm: !!a.confirm, cancel: !a.confirm, content: a.content }) },
  }
  const fixed = now ? Date.parse(now) : null
  const PageDate = fixed === null ? Date : class extends Date { constructor(...a) { super(...(a.length ? a : [fixed])) } static now() { return fixed } }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx: platform, console, Date: PageDate, getCurrentPages: () => new Array(stack).fill({}), require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = def
  p.data = structuredClone(p.data)
  p.setData = (values, cb) => {
    for (const [key, value] of Object.entries(values)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let t = p.data; for (const k of parts.slice(0, -1)) t = t[k]; t[parts.at(-1)] = value }
    if (cb) cb()
  }
  return { ...h, p, modals, toasts, previews, sheets, backs, downloads, queue }
}
const posts = (h, suffix) => h.requests.filter(r => r.method === 'POST' && r.path === DETAIL + suffix)
const gets = h => h.requests.filter(r => r.method === 'GET' && r.path === DETAIL)
async function open(h, options = { fish_id: 'f1' }) { h.p.onLoad(options); h.p.onShow(); await flush() }
const ok = (detail = detailOf()) => (url, method) => url === '/koi/fish-options' ? optionsOf() : method === 'GET' ? detail : {}
const ev = dataset => ({ currentTarget: { dataset } })

test('读取成功：标题、资料行、成长记录新的在前、参赛和变动记录文字', async () => {
  const h = load(ok())
  await open(h)
  const d = h.p.data
  assert.equal(d.loaded, true)
  assert.equal(d.fish.title, 'K-012 · 紅白')
  assert.equal(d.fish.line, '2025 年生 · 雌 · 1号锦鲤池 · 体长 48 cm')
  assert.equal(d.fish.statusLabel, '在养')
  assert.deepEqual(Array.from(d.fish.infos, x => x.label + ':' + x.value), ['来源:购入', '生产者:大日养鱼场'])
  assert.deepEqual(d.photos.items.map(x => x.id), ['ph2', 'ph1'])
  assert.deepEqual(d.photos.items.map(x => x.date + '|' + x.note), ['2026/11|48 cm', '2026/05|'])
  assert.deepEqual(d.shows.map(x => x.text), ['2026 全日本总合锦鲤品评会 · 55 部 · 部门优胜'])
  assert.deepEqual(d.events.map(x => x.text), ['2026-11-20 从 1号锦鲤池 换到 2号锦鲤池', '2026-11-26 状态改为 已出售'])
  assert.equal(d.canManage && d.keeping, true)
  assert.equal(d.canDelete, true)
  // 小图有就用小图，没有就用原图
  assert.ok(h.downloads.includes('t2') && h.downloads.includes('a1'))
  assert.deepEqual(d.poolChoices.map(x => x.unit_id), ['p2'])
})

test('不在养时没有“拍新照片”“换池”；can_manage=false 时没有任何操作；can_delete=false 没有删除', async () => {
  const gone = load(ok(detailOf({}, { status: 'SOLD', status_label: '已出售', status_date: '2026-11-26' })))
  await open(gone)
  assert.equal(gone.p.data.canManage, true)
  assert.equal(gone.p.data.keeping, false)
  // 不在养：不请求换池候选；就算硬塞一个候选进去，拍照和换池也不弹窗、不跳转、不发请求
  assert.ok(!gone.requests.some(r => r.path === '/koi/fish-options'))
  gone.p.data.poolChoices = [{ unit_id: 'p2', name: '2号锦鲤池' }]
  await gone.p.takePhoto(); await gone.p.pickPool({ detail: { value: 0 } }); await flush()
  assert.equal(gone.modals.length, 0)
  assert.deepEqual(gone.routes, [])
  assert.equal(posts(gone, '/moves').length, 0)
  const none = load(ok(detailOf({ can_manage: false, can_delete: false })))
  await open(none)
  assert.equal(none.p.data.canManage, false)
  assert.equal(none.p.data.canDelete, false)
  assert.ok(!none.requests.some(r => r.path === '/koi/fish-options'))
  await none.p.takePhoto(); await none.p.deleteFish(); await flush()
  assert.deepEqual(none.routes, [])
  assert.equal(none.modals.length, 0)
})

test('换池：发出 moves（unit_id、今天、command_id），失败后同一次确认重试用同一个 command_id', async () => {
  let n = 0
  const h = load((url, method, body) => {
    if (method === 'POST') { n++; if (n === 1) throw Object.assign(new Error('网络'), { reason_code: 'UPSTREAM_UNAVAILABLE', status: 503 }); return { fish_id: 'f1', unit_id: 'p2', version: 4 } }
    return ok()(url, method, body)
  })
  await open(h)
  await h.p.pickPool({ detail: { value: 0 } }); await flush()
  assert.equal(h.modals[0].content, '把 K-012 从 1号锦鲤池 换到 2号锦鲤池？')
  await h.p.pickPool({ detail: { value: 0 } }); await flush()
  const sent = posts(h, '/moves')
  assert.equal(sent.length, 2)
  assert.equal(sent[0].body.unit_id, 'p2')
  assert.equal(sent[0].body.moved_on, today())
  assert.ok(sent[0].body.command_id)
  assert.equal(sent[0].body.command_id, sent[1].body.command_id)
  // 成功后重新读详情
  assert.equal(gets(h).length, 2)
})

test('换池日期用鱼池所在基地的业务时区算“今天”，不是固定北京时间', async () => {
  // 2026-11-26T20:00Z：北京已是 11-27，洛杉矶还是 11-26
  const h = load(ok(), { units: [{ unit_id: 'p1', name: '1号锦鲤池', business_timezone: 'America/Los_Angeles' }], now: '2026-11-26T20:00:00Z' })
  await open(h)
  await h.p.pickPool({ detail: { value: 0 } }); await flush()
  assert.equal(posts(h, '/moves')[0].body.moved_on, '2026-11-26')
  // 读不到时区按北京时间
  const bj = load(ok(), { now: '2026-11-26T20:00:00Z' })
  await open(bj)
  await bj.p.pickPool({ detail: { value: 0 } }); await flush()
  assert.equal(posts(bj, '/moves')[0].body.moved_on, '2026-11-27')
})

test('没有别的在用鱼池可换时不显示“换池”', async () => {
  const only = load((url, method) => url === '/koi/fish-options' ? { ...optionsOf(), pools: [{ unit_id: 'p1', name: '1号锦鲤池' }] } : method === 'GET' ? detailOf() : {})
  await open(only)
  assert.equal(only.p.data.keeping, true)
  assert.deepEqual(only.p.data.poolChoices, [])
  const h = load(ok())
  await open(h)
  assert.equal(h.p.data.poolChoices.length, 1)
  const wxml = fs.readFileSync(path.join(ROOT, 'koi/fish/detail/index.wxml'), 'utf8')
  assert.match(wxml, /<large-selector wx:if="\{\{keeping && poolChoices\.length\}\}"[^>]*>\s*<view class="kfd-op">换池<\/view>/)
})

test('换池确认框点取消不发请求', async () => {
  const h = load(ok(), { answers: [{ confirm: false }] })
  await open(h)
  await h.p.pickPool({ detail: { value: 0 } }); await flush()
  assert.equal(posts(h, '/moves').length, 0)
})

test('待上传照片单独列出（页面上排在最前），别的鱼的不出现；变成 SYNCED 时重新读取', async () => {
  const queue = fakeQueue([
    { id: 'q1', path: '/koi/fish/f1/photos', state: 'LOCAL_ONLY', files: [{ local_path: '/local/1.jpg' }] },
    { id: 'q2', path: '/koi/fish/f1/photos', state: 'NEEDS_ATTENTION', files: [{ local_path: '/local/2.jpg' }] },
    { id: 'q3', path: '/koi/fish/f9/photos', state: 'LOCAL_ONLY', files: [{ local_path: '/local/3.jpg' }] },
    { id: 'q4', path: '/koi/fish/f1/photos', state: 'SYNCED', files: [{ local_path: '/local/4.jpg' }] },
  ])
  const h = load(ok(), { queue })
  await open(h)
  assert.deepEqual(h.p.data.pending.map(x => x.id + ':' + x.badge + ':' + x.local), ['q1:待上传:/local/1.jpg', 'q2:上传失败:/local/2.jpg'])
  assert.equal(queue.listeners.size, 1)
  h.p.openPending(ev({ id: 'q2' }))
  assert.deepEqual(h.routes, ['/pages/sync/index'])
  assert.equal(gets(h).length, 1)
  queue.items[0].state = 'SYNCED'
  queue.change(); await flush()
  assert.deepEqual(h.p.data.pending.map(x => x.id), ['q2'])
  assert.equal(gets(h).length, 2)
  h.p.onHide()
  assert.equal(queue.listeners.size, 0)
})

test('补体长：48.25 被拦不发请求，48.5 发出请求', async () => {
  const h = load(ok(), { answers: [{ confirm: true, content: '48.25' }, { confirm: true, content: '48.5' }] })
  await open(h)
  await h.p.editLength(ev({ id: 'ph1' })); await flush()
  assert.equal(h.requests.filter(r => r.method === 'POST').length, 0)
  assert.ok(h.toasts.some(t => /1.*150/.test(t.title)))
  await h.p.editLength(ev({ id: 'ph1' })); await flush()
  const sent = h.requests.filter(r => r.method === 'POST' && r.path === '/koi/fish-photos/ph1/length')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.length_cm, 48.5)
  assert.ok(sent[0].body.command_id)
})

test('点小图下载原图后预览', async () => {
  const h = load(ok())
  await open(h)
  await h.p.preview(ev({ id: 'ph2' })); await flush()
  assert.ok(h.downloads.includes('a2'))
  assert.deepEqual(Array.from(h.previews[0].urls), ['/tmp/a2'])
})

test('删除：输错编号不发请求，输对发出 command_id + confirm_code 并返回列表', async () => {
  const wrong = load(ok(), { answers: [{ confirm: true }, { confirm: true, content: 'K-013' }] })
  await open(wrong)
  await wrong.p.deleteFish(); await flush()
  assert.equal(wrong.modals[0].content, '删除后所有人都看不到这条鱼、它的照片和参赛记录，不能恢复。')
  assert.equal(wrong.modals[1].title, '请输入编号 K-012 确认')
  assert.equal(wrong.modals[1].editable, true)
  assert.equal(posts(wrong, '/deletion').length, 0)
  assert.ok(wrong.toasts.some(t => t.title === '编号不对，没有删除'))

  const right = load(ok(), { answers: [{ confirm: true }, { confirm: true, content: '  k-012 ' }] })
  await open(right)
  await right.p.deleteFish(); await flush()
  const sent = posts(right, '/deletion')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.confirm_code, 'k-012')
  assert.ok(sent[0].body.command_id)
  assert.ok(right.toasts.some(t => t.title === '已删除'))
  assert.equal(right.backs.length, 1)
})

test('页面离开后晚到的详情结果被丢弃', async () => {
  const later = deferred()
  const h = load((url, method) => method === 'GET' && url === DETAIL ? later.promise : optionsOf())
  h.p.onLoad({ fish_id: 'f1' }); h.p.onShow(); await flush()
  h.p.onUnload()
  later.resolve(detailOf()); await flush()
  assert.equal(h.p.data.loaded, false)
  assert.equal(h.p.data.fish, null)
})

test('下原图期间队列同步触发重读，完成后 opening 复位，再点一次能再次下载', async () => {
  const queue = fakeQueue([{ id: 'q1', path: '/koi/fish/f1/photos', state: 'LOCAL_ONLY', files: [{ local_path: '/local/1.jpg' }] }])
  const h = load(ok(), { queue })
  await open(h)
  const slow = deferred(), originals = []
  h.f.files.download = assetId => { if (assetId === 'a2') { originals.push(assetId); return originals.length === 1 ? slow.promise : Promise.resolve('/tmp/a2') } return Promise.resolve('/tmp/' + assetId) }
  const first = h.p.preview(ev({ id: 'ph2' })); await flush()
  assert.equal(h.p.data.opening, true)
  queue.items[0].state = 'SYNCED'
  queue.change(); await flush()
  assert.equal(gets(h).length, 2)
  slow.resolve('/tmp/a2'); await first; await flush()
  assert.equal(h.p.data.opening, false)
  await h.p.preview(ev({ id: 'ph2' })); await flush()
  assert.equal(originals.length, 2)
  assert.equal(h.previews.length, 1)
})

test('本机队列读不出来时详情照常读出，并提示待上传照片暂不可读', async () => {
  const queue = fakeQueue()
  queue.list = () => { throw new Error('恢复记录损坏') }
  const h = load(ok(), { queue })
  await open(h)
  assert.equal(h.p.data.loaded, true)
  assert.equal(h.p.data.fish.title, 'K-012 · 紅白')
  assert.equal(h.p.data.pending.length, 0)
  assert.equal(h.p.data.pendingError, '本机待上传照片暂不可读')
})

// —— 鱼视频（Task 8）——
const videoRow = (extra = {}) => ({ photo_id: 'v1', asset_id: 'av1', thumb_asset_id: 'tv1', taken_at: '2026-11-10T00:00:00Z', length_cm: null, unit_name: '1号锦鲤池', can_void: true, media_kind: 'VIDEO', duration_s: 18, cover_asset_id: 'cv1', ...extra })
const withVideo = (extra = {}) => { const d = detailOf({ video_count: 1, ...extra }); d.photos.push(videoRow()); return d }

test('视频格子：封面小图、时长 0:18，点了进播放页且参数正确', async () => {
  const h = load(ok(withVideo()))
  await open(h)
  const v = h.p.data.photos.items.find(x => x.id === 'v1')
  assert.equal(v.isVideo, true)
  assert.equal(v.duration, '0:18')
  assert.ok(h.downloads.includes('tv1'))
  assert.ok(!h.downloads.includes('av1'))
  await h.p.preview(ev({ id: 'v1' })); await flush()
  assert.deepEqual(h.routes, ['/koi/fish/play/index?asset_id=av1&thumb=tv1&duration=18'])
  assert.equal(h.previews.length, 0)
})

test('视频的“…”菜单只有“作废这段”，没有体长项', async () => {
  const h = load(ok(withVideo()))
  await open(h)
  await h.p.photoMenu(ev({ id: 'v1' }))
  assert.deepEqual(Array.from(h.sheets[0].itemList), ['作废这段'])
})

test('满 10 段时点“拍视频”只提示不跳转；不满时进拍视频页', async () => {
  const full = load(ok(withVideo({ video_count: 10 })))
  await open(full)
  full.p.takeVideo()
  assert.deepEqual(full.routes, [])
  assert.ok(full.toasts.some(t => t.title === '这条鱼已经有 10 段视频了，请先作废旧的再拍'))
  const h = load(ok(withVideo()))
  await open(h)
  h.p.takeVideo()
  assert.deepEqual(h.routes, ['/koi/fish/video/index?fish_id=f1&code=K-012'])
})

test('9 段在线 + 1 段本机待传时点“拍视频”被拦；待传那段上传失败时不算', async () => {
  const pendingVideo = state => ({ id: 'qv', kind: 'record', path: '/koi/fish/f1/photos', state, payload: { media_kind: 'VIDEO', duration_s: 18 }, files: [{ local_path: '/local/v.mp4' }, { local_path: '/local/v.jpg' }] })
  const h = load(ok(withVideo({ video_count: 9 })), { queue: fakeQueue([pendingVideo('LOCAL_ONLY')]) })
  await open(h)
  h.p.takeVideo()
  assert.deepEqual(h.routes, [])
  assert.ok(h.toasts.some(t => t.title === '这条鱼已经有 10 段视频了，请先作废旧的再拍'))
  const failed = load(ok(withVideo({ video_count: 9 })), { queue: fakeQueue([pendingVideo('NEEDS_ATTENTION')]) })
  await open(failed)
  failed.p.takeVideo()
  assert.deepEqual(failed.routes, ['/koi/fish/video/index?fish_id=f1&code=K-012'])
})

test('待传视频格子用封面本机路径显示，点了在播放页直接播本机视频', async () => {
  const queue = fakeQueue([{ id: 'qv', kind: 'record', path: '/koi/fish/f1/photos', state: 'LOCAL_ONLY', payload: { media_kind: 'VIDEO', duration_s: 18 }, files: [{ local_path: '/local/v.mp4' }, { local_path: '/local/v.jpg' }] }])
  const h = load(ok(), { queue })
  await open(h)
  const item = h.p.data.pending[0]
  assert.equal(item.local, '/local/v.jpg')
  assert.equal(item.isVideo, true)
  assert.equal(item.badge, '待上传')
  h.p.openPending(ev({ id: 'qv' }))
  assert.deepEqual(h.routes, ['/koi/fish/play/index?local=' + encodeURIComponent('/local/v.mp4') + '&duration=18'])
})

// —— 品相评分（KOI_SCORING Task 8）——
const SCORE_URL = id => '/koi/fish/score/index?photo_id=' + id
const scoreOf = (extra = {}) => ({ score_id: 'sc1', state: 'SUCCEEDED', score: 82, band: 'TOP25', band_label: '前 25%', current_model: true, length_stale: false, ...extra })
// ph2 有体长 48、可作废；ph1 没体长、不可作废。scores：{ph1, ph2} 各自的 score；scoring 不给就是旧后端。
const scored = ({ ph1 = null, ph2 = null, scoring = { available: true, model_version: 'koi-rank-20261205' }, ...extra } = {}) => {
  const d = detailOf(extra)
  d.photos.find(p => p.photo_id === 'ph1').score = ph1
  d.photos.find(p => p.photo_id === 'ph2').score = ph2
  if (scoring !== undefined) d.scoring = scoring
  return d
}
const pick = name => x => x.itemList.indexOf(name)
const scorePosts = (h, id) => h.requests.filter(r => r.method === 'POST' && r.path === '/koi/fish-photos/' + id + '/scores')

test('照片带评分：格子显示“82 分”；菜单“品相评分”直接打开结果页、不发 POST；点角标也进结果页', async () => {
  const h = load(ok(scored({ ph2: scoreOf() })), { sheet: pick('品相评分') })
  await open(h)
  const ph2 = h.p.data.photos.items.find(p => p.id === 'ph2')
  assert.equal(ph2.scoreBadge, '82 分')
  assert.equal(h.p.data.photos.items.find(p => p.id === 'ph1').scoreBadge, '')
  await h.p.photoMenu(ev({ id: 'ph2' })); await flush()
  assert.deepEqual(Array.from(h.sheets[0].itemList), ['改体长', '品相评分', '作废这张'])
  assert.deepEqual(h.routes, [SCORE_URL('ph2')])
  assert.equal(scorePosts(h, 'ph2').length, 0)
  // 只能看记录的人也能点角标
  const viewer = load(ok(scored({ ph2: scoreOf(), can_manage: false, can_delete: false })))
  await open(viewer)
  viewer.p.openScore(ev({ id: 'ph2' }))
  assert.deepEqual(viewer.routes, [SCORE_URL('ph2')])
  const wxml = fs.readFileSync(path.join(ROOT, 'koi/fish/detail/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{item\.scoreBadge\}\}"[^>]*catchtap="openScore"/)
})

test('没评分且评分可用：点“品相评分”先 POST 再进结果页；后端回 409 时提示后端的文字、不跳转', async () => {
  let n = 0
  const h = load((url, method, body) => {
    if (method === 'POST' && url === '/koi/fish-photos/ph2/scores') {
      n++
      if (n === 1) throw Object.assign(new Error('评分排队中的照片太多，请稍后再试'), { reason_code: 'KOI_SCORE_QUEUE_FULL', status: 409 })
      return scoreOf({ state: 'QUEUED', score: null })
    }
    return ok(scored())(url, method, body)
  }, { sheet: pick('品相评分') })
  await open(h)
  await h.p.photoMenu(ev({ id: 'ph2' })); await flush()
  assert.ok(h.toasts.some(t => t.title === '评分排队中的照片太多，请稍后再试'))
  assert.deepEqual(h.routes, [])
  await h.p.photoMenu(ev({ id: 'ph2' })); await flush()
  const sent = scorePosts(h, 'ph2')
  assert.equal(sent.length, 2)
  assert.ok(sent[0].body.command_id)
  assert.equal(sent[0].body.command_id, sent[1].body.command_id)
  assert.deepEqual(h.routes, [SCORE_URL('ph2')])
})

test('没评分且没体长：先发起，后端回 409 要体长才弹补体长，保存后再发起并进结果页；取消补体长则只发过一次', async () => {
  const detail = scored()
  const lengthRequired = () => Object.assign(new Error('请先给这张照片补填体长'), { reason_code: 'KOI_SCORE_LENGTH_REQUIRED', status: 409 })
  const h = load((url, method, body) => {
    if (method === 'POST' && url === '/koi/fish-photos/ph1/length') { detail.photos.find(p => p.photo_id === 'ph1').length_cm = body.length_cm; return {} }
    if (method === 'POST' && url === '/koi/fish-photos/ph1/scores') {
      if (detail.photos.find(p => p.photo_id === 'ph1').length_cm == null) throw lengthRequired()
      return scoreOf({ state: 'QUEUED', score: null })
    }
    return ok(detail)(url, method, body)
  }, { sheet: pick('品相评分'), answers: [{ confirm: true, content: '45' }] })
  await open(h)
  await h.p.photoMenu(ev({ id: 'ph1' })); await flush()
  assert.equal(h.modals[0].title, '补填体长（cm）')
  assert.equal(h.requests.filter(r => r.path === '/koi/fish-photos/ph1/length').length, 1)
  const sent = scorePosts(h, 'ph1')
  assert.equal(sent.length, 2)
  // 补了体长后命令编号换新（按照片+体长存）
  assert.notEqual(sent[0].body.command_id, sent[1].body.command_id)
  assert.ok(!h.toasts.some(t => t.title === '请先给这张照片补填体长'))
  assert.deepEqual(h.routes, [SCORE_URL('ph1')])

  const cancel = load((url, method, body) => {
    if (method === 'POST' && url === '/koi/fish-photos/ph1/scores') throw lengthRequired()
    return ok(scored())(url, method, body)
  }, { sheet: pick('品相评分'), answers: [{ confirm: false }] })
  await open(cancel)
  await cancel.p.photoMenu(ev({ id: 'ph1' })); await flush()
  assert.equal(cancel.modals.length, 1)
  assert.equal(scorePosts(cancel, 'ph1').length, 1)
  assert.equal(cancel.requests.filter(r => r.path === '/koi/fish-photos/ph1/length').length, 0)
  assert.deepEqual(cancel.routes, [])
})

test('品种不支持：没体长也不弹补体长，直接提示“这个品种暂不支持评分”、不跳转', async () => {
  const h = load((url, method, body) => {
    if (method === 'POST' && url === '/koi/fish-photos/ph1/scores') throw Object.assign(new Error('这个品种暂不支持评分'), { reason_code: 'KOI_SCORE_VARIETY_UNSUPPORTED', status: 409 })
    return ok(scored())(url, method, body)
  }, { sheet: pick('品相评分'), answers: [{ confirm: true, content: '45' }] })
  await open(h)
  await h.p.photoMenu(ev({ id: 'ph1' })); await flush()
  assert.equal(h.modals.length, 0)
  assert.equal(scorePosts(h, 'ph1').length, 1)
  assert.equal(h.requests.filter(r => r.path === '/koi/fish-photos/ph1/length').length, 0)
  assert.ok(h.toasts.some(t => t.title === '这个品种暂不支持评分'))
  assert.deepEqual(h.routes, [])
})

test('体长已改：菜单项是“按新体长重新评分”，点了发起新任务', async () => {
  const h = load((url, method, body) => method === 'POST' && url === '/koi/fish-photos/ph2/scores' ? scoreOf({ state: 'QUEUED', score: null }) : ok(scored({ ph2: scoreOf({ length_stale: true }) }))(url, method, body), { sheet: pick('按新体长重新评分') })
  await open(h)
  await h.p.photoMenu(ev({ id: 'ph2' })); await flush()
  assert.deepEqual(Array.from(h.sheets[0].itemList), ['改体长', '按新体长重新评分', '作废这张'])
  assert.equal(scorePosts(h, 'ph2').length, 1)
  assert.deepEqual(h.routes, [SCORE_URL('ph2')])
})

test('评分不可用或旧后端没有 scoring 字段：没评分的照片菜单里没有“品相评分”，已有评分的仍能打开结果页', async () => {
  for (const scoring of [{ available: false, model_version: null }, undefined]) {
    const d = scored({ ph2: scoreOf({ length_stale: true }) })
    if (scoring === undefined) delete d.scoring; else d.scoring = scoring
    const h = load(ok(d), { sheet: pick('品相评分') })
    await open(h)
    assert.equal(h.p.data.scoringAvailable, false)
    await h.p.photoMenu(ev({ id: 'ph1' })); await flush()
    assert.deepEqual(Array.from(h.sheets[0].itemList), ['补填体长'])
    await h.p.photoMenu(ev({ id: 'ph2' })); await flush()
    assert.deepEqual(Array.from(h.sheets[1].itemList), ['改体长', '品相评分', '作废这张'])
    assert.deepEqual(h.routes, [SCORE_URL('ph2')])
    assert.equal(h.requests.filter(r => r.path.endsWith('/scores')).length, 0)
  }
})

test('分数变化卡片：同日多张显示“（3 张平均）”，旧版本单独标出；没有分数时不显示卡片', async () => {
  const trend = [
    { date: '2026-05-01', score: 70, band: 'TOP50', band_label: '前 50%', photo_count: 1, model_version: 'koi-rank-20261205', current_model: true },
    { date: '2026-11-01', score: 82, band: 'TOP25', band_label: '前 25%', photo_count: 3, model_version: 'koi-rank-20261205', current_model: true },
    { date: '2026-11-15', score: 91, band: 'TOP10', band_label: '前 10%', photo_count: 1, model_version: 'koi-rank-old', current_model: false },
  ]
  const h = load(ok(scored({ score_trend: trend })))
  await open(h)
  assert.equal(h.p.data.scoreLatest, '82 分 · 前 25%')
  assert.deepEqual(h.p.data.scoreTrend.map(x => x.text + '|' + x.old), [
    '2026-11-01 · 82 分 · 前 25%（3 张平均）|false',
    '2026-05-01 · 70 分 · 前 50%|false',
    '2026-11-15 · 91 分 · 前 10%|true',
  ])
  const none = load(ok(scored()))
  await open(none)
  assert.equal(none.p.data.scoreTrend.length, 0)
  const wxml = fs.readFileSync(path.join(ROOT, 'koi/fish/detail/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{!all && scoreTrend\.length\}\}"/)
  assert.ok(wxml.indexOf('品相评分</view>') > wxml.indexOf('成长记录</view>'))
  assert.ok(wxml.includes('仅作挑选参考') && wxml.includes('旧版本'))
  assert.ok(!/概率/.test(wxml + fs.readFileSync(path.join(ROOT, 'koi/fish/detail/index.js'), 'utf8')))
})

test('视频格子没有评分角标，菜单仍只有“作废这段”', async () => {
  const d = withVideo({ scoring: { available: true, model_version: 'koi-rank-20261205' } })
  d.photos.find(p => p.photo_id === 'v1').score = scoreOf()
  const h = load(ok(d))
  await open(h)
  assert.equal(h.p.data.photos.items.find(p => p.id === 'v1').scoreBadge, '')
  await h.p.photoMenu(ev({ id: 'v1' }))
  assert.deepEqual(Array.from(h.sheets[0].itemList), ['作废这段'])
})

test('照片多时先露最近 12 张、只下这 12 张的小图；“查看全部”滑到底接着画，可按年份看', async () => {
  const photos = Array.from({ length: 60 }, (_, i) => ({ photo_id: 'x' + i, asset_id: 'o' + i, thumb_asset_id: 's' + i, taken_at: new Date(Date.UTC(2026, 10, 1) - i * 10 * 86400000).toISOString(), length_cm: null, can_void: true }))
  const h = load(ok(detailOf({ photos: photos.slice().reverse() }, { cover: null })))
  await open(h); await flush(); await flush()
  assert.equal(h.p.data.photos.items.length, 12); assert.equal(h.p.data.photos.items[0].id, 'x0')
  assert.deepEqual(h.downloads.slice().sort(), photos.slice(0, 12).map(x => x.thumb_asset_id).sort())
  h.p.onReachBottom(); assert.equal(h.p.data.photos.items.length, 12, '档案页不接着往下铺')
  h.p.openAll(); assert.deepEqual(h.routes, ['/koi/fish/detail/index?fish_id=f1&all=1'])
  const all = load(ok(detailOf({ photos }, { cover: null })))
  await open(all, { fish_id: 'f1', all: '1' })
  assert.equal(all.p.data.photos.items.length, 24)
  all.p.onReachBottom(); await flush(); assert.equal(all.p.data.photos.items.length, 48)
  assert.deepEqual(Array.from(all.p.data.photos.bar.tabs[0].options, x => x.label), ['2026 年', '2025 年'])
  all.p.changeList({ currentTarget: { dataset: { list: 'photos' } }, detail: { type: 'pick', values: { year: '2025' } } }); for (let i = 0; i < 20; i++) await flush()
  assert(all.p.data.photos.items.every(x => x.date.startsWith('2025')))
  assert(all.p.data.photos.items.every(x => x.thumb), '小图都下到了')
})
