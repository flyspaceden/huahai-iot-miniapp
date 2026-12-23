// AI 拍照识别：知识页入口（按 config.caps 显示）+ 识别记录页（筛选、翻页、迟到结果）。接口用假数据（约定 §3.1、§3.3、§4）。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { job, config, notFound, flush, mount, ROOT } = require('./kb-recognition-fixtures.cjs')

const CREATE = { 'iot.knowledge.read': true, 'kb_recognition.create': true }
const REVIEW = { 'iot.knowledge.read': true, 'kb_recognition.review': true }
const pick = values => ({ detail: { type: 'pick', values } })
const tap = (key, value) => ({ currentTarget: { dataset: { [key]: value } } })
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes }); return { promise, resolve } }
const knowledge = () => ({ items: [{ id: 'protein', title: '蛋白质', facts: ['事实甲'] }], pathogens: { categories: [{ id: 'parasite', name: '寄生虫' }], entries: [{ id: 'trichodina', name: '车轮虫', category: 'parasite' }] } })
const speciesList = () => ({ items: ['fish', 'tilapia', 'lychee'].map(key => ({ key, name: key, group: 'CROP', source: 'SPECIES', count: 1 })) })
const lychee = () => ({ species: { key: 'lychee', name: '荔枝' }, categories: [], entries: [] })

let h
// 每个测试一个新环境；routes 的值是函数（可抛错、可返回 Promise），没配的路径一律 404
function harness({ permissions, routes = {}, stored } = {}) {
  const calls = [], routesTaken = [], toasts = [], storage = new Map(stored ? [['knowledge_species', stored]] : [])
  const f = {
    session: { snapshot: () => ({ userId: 'u1', organizationId: 'A', generation: 1 }), load: (key, fallback) => key === 'bootstrap' ? { units: [{ unit_id: 'u7', name: '7 号塘' }] } : fallback },
    permissions: () => permissions, requireCompany: () => true, route: url => routesTaken.push(url),
    error: (p, error) => p.setData({ error: error.message }),
    api: { get: async url => { calls.push(url); const handler = routes[url.split('?')[0]]; if (!handler) throw notFound(); return structuredClone(await handler(url)) } },
    knowledgeMedia: { load: async file => '/tmp/' + file },
  }
  const wx = { getStorageSync: key => storage.has(key) ? storage.get(key) : '', setStorageSync: (key, value) => storage.set(key, value), showToast: options => toasts.push(options.title), setNavigationBarTitle() {} }
  h = { f, wx, calls, routes: routesTaken, toasts }
  return h
}
// cfg：配置返回值；notFound 表示旧后端没有这个接口
const configRoute = cfg => () => { if (cfg === notFound) throw notFound(); return cfg }
async function knowledgePage({ permissions, config: cfg = config(), stored } = {}) {
  const routes = { '/knowledge': knowledge, '/kb-recognition/config': configRoute(cfg) }
  if (stored) Object.assign(routes, { '/knowledge/species': speciesList, ['/knowledge/species/' + stored]: lychee })
  harness({ permissions, routes, stored })
  const p = mount('pages/knowledge/index.js', h.f, h.wx)
  await p.onShow(); await flush()
  return p
}
async function recordsPage({ permissions, config: cfg = config(), jobs } = {}) {
  harness({ permissions, routes: { '/kb-recognition/config': configRoute(cfg), '/kb-recognition-jobs': jobs || (url => url.includes('cursor=') ? { items: [job({ job_id: 'j2' })], next_cursor: null } : { items: [job()], next_cursor: 'n1' }) } })
  const p = mount('recognition/records/index.js', h.f, h.wx)
  p.onLoad()
  // 不等 onShow：迟到测试里第一页会一直挂起
  p.onShow(); await flush()
  return p
}

test('没有识别权限：不显示入口、不请求识别配置', async () => {
  const p = await knowledgePage({ permissions: { 'iot.knowledge.read': true } })
  assert.equal(p.data.recognition.show, false); assert(!h.calls.some(u => u.startsWith('/kb-recognition')))
  // 记录页同样不发请求，只提示没有权限
  const q = await recordsPage({ permissions: { 'iot.knowledge.read': true } })
  assert.equal(q.data.denied, true); assert.deepEqual(h.calls, [])
  assert.match(fs.readFileSync(path.join(ROOT, 'recognition/records/index.wxml'), 'utf8'), /当前账号没有 AI 识别权限，请联系公司负责人。/)
})

test('入口按 config.caps 显示，不按本地权限码', async () => {
  // 本地两项权限码都有，但服务端说只能判断（如平台账号）
  const p = await knowledgePage({ permissions: { 'iot.knowledge.read': true, 'kb_recognition.create': true, 'kb_recognition.review': true }, config: config({ caps: { create: false, review: true } }) })
  // 页面在 vm 里运行，展开成本测试里的对象再比较
  assert.deepEqual({ ...p.data.recognition }, { show: true, canCreate: false, canList: true, open: true })
  const q = await knowledgePage({ permissions: CREATE, config: config({ caps: { create: false, review: false } }) })
  assert.equal(q.data.recognition.show, false)
})

test('开关关着：显示暂未开放，点了只提示', async () => {
  const p = await knowledgePage({ permissions: CREATE, config: config({ enabled: false }) })
  assert.equal(p.data.recognition.show, true)
  p.openRecognitionCreate(); assert.deepEqual(h.toasts, ['AI 识别暂未开放']); assert.deepEqual(h.routes, [])
  assert.match(fs.readFileSync(path.join(ROOT, 'pages/knowledge/index.wxml'), 'utf8'), /拍照识别（暂未开放）/)
  // 关着时记录仍可看
  p.openRecognitionRecords(); assert.deepEqual(h.routes, ['/recognition/records/index'])
})

test('旧后端没有识别接口时不显示入口，知识页照常', async () => {
  const p = await knowledgePage({ permissions: CREATE, config: notFound })
  assert.equal(p.data.recognition.show, false); assert.equal(p.data.error, ''); assert.equal(p.data.tab, 'pathogens')
})

test('拍照识别带上当前品种', async () => {
  const p = await knowledgePage({ permissions: CREATE, stored: 'lychee' }); p.openRecognitionCreate()
  assert.deepEqual(h.routes, ['/recognition/create/index?species=lychee'])
})

test('caps.review=false：记录页没有全部/待判断，不发 scope=all', async () => {
  const p = await recordsPage({ permissions: { ...CREATE, 'kb_recognition.review': true }, config: config({ caps: { create: true, review: false } }) }); assert.equal(p.data.canReview, false)
  assert.deepEqual(Array.from(p.data.list.bar.tabs[0].options, item => item.label), ['我的'])
  assert(h.calls.every(u => !u.includes('scope=all')))
  // 列表行：品种 · 状态、第一候选名、时间（自己发起的不显示姓名）、已判断
  assert.deepEqual({ ...p.data.list.items[0] }, { jobId: 'job-1', title: '鱼类 · 已完成', summary: '小瓜虫', meta: '12-05 16:00', tag: '已判断', tagAction: false })
  p.openJob(tap('id', 'job-1')); assert.deepEqual(h.routes, ['/recognition/result/index?id=job-1'])
})

// 第一批给满 20 条，滑到底才取下一批
const paged = url => url.includes('cursor=') ? { items: [job({ job_id: 'j2' })], next_cursor: null } : { items: Array.from({ length: 20 }, (_, i) => job({ job_id: 'job-' + (i + 1) })), next_cursor: 'n1' }
test('待判断筛选与翻页', async () => {
  const p = await recordsPage({ permissions: REVIEW, config: config({ caps: { create: false, review: true } }), jobs: paged }); p.changeList(pick({ filter: 'pending' })); await flush()
  assert.equal(h.calls.at(-1), '/kb-recognition-jobs?scope=all&state=SUCCEEDED&reviewed=no&limit=20')
  assert.equal(p.data.list.foot.state, 'more')
  await p.onReachBottom(); assert.match(h.calls.at(-1), /cursor=n1$/); assert.equal(p.data.list.foot.state, 'end')
  assert.deepEqual(p.data.list.items.slice(-2).map(item => item.jobId), ['job-20', 'j2'])
})

test('切换筛选后上一筛选的迟到结果不写入', async () => {
  const mine = deferred()
  const p = await recordsPage({ permissions: REVIEW, config: config({ caps: { create: false, review: true } }),
    jobs: url => url.includes('scope=mine') ? mine.promise : { items: [job({ job_id: 'all-1', created_by: { name: '王五', is_me: false }, review: null })], next_cursor: null } })
  // mine 挂起 → 切 all → 放行 mine
  await p.changeList(pick({ filter: 'all' })); await flush()
  mine.resolve({ items: [job({ job_id: 'mine-1' })], next_cursor: 'late' }); await flush()
  assert.equal(p.data.list.bar.tabs[0].value, 'all'); assert.deepEqual(p.data.list.items.map(item => item.jobId), ['all-1']); assert.equal(p.data.list.foot.state, 'end')
  // 别人发起的显示姓名；能判断的人看到的待判断是可操作样式
  assert.equal(p.data.list.items[0].meta, '12-05 16:00 · 王五'); assert.equal(p.data.list.items[0].tag, '待判断'); assert.equal(p.data.list.items[0].tagAction, true)
})

test('按品种、状态、塘、时间筛；切到待判断时收起状态条件；返回后条件和条数都在', async () => {
  const p = await recordsPage({ permissions: REVIEW, config: config({ caps: { create: false, review: true } }), jobs: paged })
  await p.changeList(pick({ filter: 'all' }))
  await p.changeList(pick({ species_key: 'fish', state: 'QUEUED', unit_id: 'u7', time: '2026-12-01~2026-12-20' }))
  assert.equal(h.calls.at(-1), '/kb-recognition-jobs?scope=all&limit=20&species_key=fish&state=QUEUED&unit_id=u7&from=2026-12-01&to=2026-12-20')
  await p.onReachBottom(); assert.equal(p.data.list.items.length, 21)
  p.onHide(); p.onShow(); await flush()
  assert.equal(p.data.list.items.length, 21); assert.equal(p.data.list.bar.picked, 4)
  await p.changeList(pick({ filter: 'pending' }))
  assert.match(h.calls.at(-1), /scope=all&state=SUCCEEDED&reviewed=no&limit=20&species_key=fish/)
  assert(!p.data.list.bar.groups.some(group => group.key === 'state'))
})
