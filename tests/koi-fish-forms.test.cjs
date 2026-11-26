// 锦鲤“我的鱼”表单页：建档/编辑（请求体、必填拦截、版本号、编号重复、重试复用 command_id、单鱼池自动选中）、
// 改状态（离场带日期、在养不带、死亡二次确认）、参赛记录请求体。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm, failure } = require('./production-page-harness')

const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve() }
const ROOT = path.join(__dirname, '../miniprogram')
const VARIETIES = [{ code: 'KOHAKU', label: '紅白' }, { code: 'SANKE', label: '大正三色' }]
const POOLS = [{ unit_id: 'p1', name: '1号锦鲤池' }, { unit_id: 'p2', name: '2号锦鲤池' }]
const options = (pools = POOLS) => ({ varieties: VARIETIES, sexes: [], origins: [], statuses: [], pools, can_manage: true })
const FISH = { fish_id: 'f1', code: 'K-012', variety: 'KOHAKU', variety_label: '紅白', birth_year: 2024, sex: 'FEMALE', origin: 'PURCHASED', breeder: '某渔场', note: '', unit_id: 'p1', status: 'KEEPING', status_label: '在养', status_date: null, version: 3 }
const detail = (fish = FISH) => ({ fish, photos: [], shows: [], events: [], can_manage: true, can_delete: false })

// 装一个分包页面：farm 换成测试桩，wx 记下弹窗、提示和跳转；modalConfirm 决定确认框点“确定”还是“取消”。
function load(page, handler, { modalConfirm = true } = {}) {
  const h = farm(handler)
  h.f.session.save('bootstrap', { organization: { business_type: 'KOI' }, member: { permissions: ['photos.read', 'koi.fish.manage'] }, units: [{ unit_id: 'p1', name: '1号锦鲤池', business_timezone: 'Asia/Shanghai' }] })
  const modals = [], toasts = [], nav = []
  const filename = path.join(ROOT, 'koi/fish', page, 'index.js')
  let def
  const platform = {
    setNavigationBarTitle() {}, showToast: x => toasts.push(x),
    navigateTo: x => nav.push(['navigateTo', x.url]), redirectTo: x => nav.push(['redirectTo', x.url]), navigateBack: () => nav.push(['navigateBack']),
    showModal: x => { modals.push(x); if (x.success) x.success({ confirm: modalConfirm, cancel: !modalConfirm }) },
  }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx: platform, console, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = def
  p.data = structuredClone(p.data)
  p.setData = (values, cb) => { Object.assign(p.data, values); if (cb) cb() }
  return { ...h, p, modals, toasts, nav }
}
const posts = (h, route) => h.requests.filter(r => r.method === 'POST' && r.path === route)
const typed = value => ({ detail: { value } })
const tap = code => ({ currentTarget: { dataset: { code } } })
async function open(h, opts = {}) { h.p.onLoad(opts); await h.p.onShow(); await flush() }

// ---------- 建档 / 编辑 ----------

test('新建：请求体字段齐全、空项为 null，成功后跳到详情页', async () => {
  const h = load('edit', (url, method) => method === 'POST' ? { fish_id: 'f9', version: 1 } : options())
  await open(h)
  h.p.codeInput(typed('  K-001 '))
  h.p.varietyChange(typed(1))
  h.p.poolChange(typed(1))
  await h.p.save(); await flush()
  const sent = posts(h, '/koi/fish')
  assert.equal(sent.length, 1)
  const body = sent[0].body
  assert.equal(typeof body.command_id, 'string')
  assert.ok(body.command_id.length > 0)
  assert.deepEqual({ ...body, command_id: undefined }, { command_id: undefined, code: 'K-001', variety: 'SANKE', unit_id: 'p2', birth_year: null, sex: null, origin: null, breeder: null, note: null })
  assert.deepEqual(h.nav, [['redirectTo', '/koi/fish/detail/index?fish_id=f9']])
})

test('新建：选了年份、性别、购入和生产者时都带上；来源不是购入时生产者为 null', async () => {
  const h = load('edit', (url, method) => method === 'POST' ? { fish_id: 'f9', version: 1 } : options())
  await open(h)
  h.p.codeInput(typed('K-002')); h.p.varietyChange(typed(0)); h.p.poolChange(typed(0))
  h.p.yearChange(typed(2)) // 第 0 项是“不填”，第 2 项是去年
  h.p.pickSex(tap('MALE')); h.p.pickOrigin(tap('PURCHASED')); h.p.breederInput(typed('某渔场')); h.p.noteInput(typed('头部红斑'))
  await h.p.save(); await flush()
  const body = posts(h, '/koi/fish')[0].body
  assert.equal(body.birth_year, new Date().getFullYear() - 1)
  assert.equal(body.sex, 'MALE'); assert.equal(body.origin, 'PURCHASED'); assert.equal(body.breeder, '某渔场'); assert.equal(body.note, '头部红斑')
  // 改成自繁后生产者不再传（保存成功后页面已离开，换一个新页面验证）
  const h2 = load('edit', (url, method) => method === 'POST' ? { fish_id: 'f9', version: 1 } : options())
  await open(h2)
  h2.p.codeInput(typed('K-002')); h2.p.varietyChange(typed(0)); h2.p.poolChange(typed(0))
  h2.p.pickOrigin(tap('PURCHASED')); h2.p.breederInput(typed('某渔场')); h2.p.pickOrigin(tap('SELF_BRED'))
  await h2.p.save(); await flush()
  assert.equal(posts(h2, '/koi/fish')[0].body.breeder, null)
})

test('缺编号 / 品种 / 鱼池时不发请求并提示', async () => {
  const h = load('edit', () => options())
  await open(h)
  await h.p.save(); await flush()
  assert.equal(h.p.data.codeError, '请填编号')
  h.p.codeInput(typed('K-003'))
  await h.p.save(); await flush()
  assert.equal(h.p.data.error, '请选品种')
  h.p.varietyChange(typed(0))
  await h.p.save(); await flush()
  assert.equal(h.p.data.error, '请选所在鱼池')
  assert.equal(posts(h, '/koi/fish').length, 0)
})

test('只有一个鱼池时自动选中', async () => {
  const h = load('edit', (url, method) => method === 'POST' ? { fish_id: 'f9', version: 1 } : options([POOLS[0]]))
  await open(h)
  assert.equal(h.p.data.poolIndex, 0)
  h.p.codeInput(typed('K-004')); h.p.varietyChange(typed(0))
  await h.p.save(); await flush()
  assert.equal(posts(h, '/koi/fish')[0].body.unit_id, 'p1')
})

test('编辑：读出现有资料，保存带 expected_version、不带 unit_id，成功后返回', async () => {
  const h = load('edit', (url, method) => method === 'POST' ? { fish_id: 'f1', version: 4 } : url === '/koi/fish/f1' ? detail() : options())
  await open(h, { fish_id: 'f1' })
  assert.equal(h.p.data.editing, true)
  assert.equal(h.p.data.code, 'K-012')
  assert.equal(h.p.data.sex, 'FEMALE')
  h.p.noteInput(typed('改备注'))
  await h.p.save(); await flush()
  const sent = posts(h, '/koi/fish/f1/profile')
  assert.equal(sent.length, 1)
  const body = sent[0].body
  assert.equal(body.expected_version, 3)
  assert.equal(body.code, 'K-012'); assert.equal(body.variety, 'KOHAKU'); assert.equal(body.birth_year, 2024)
  assert.equal(body.origin, 'PURCHASED'); assert.equal(body.breeder, '某渔场'); assert.equal(body.note, '改备注')
  assert.equal('unit_id' in body, false)
  assert.deepEqual(h.nav, [['navigateBack']])
})

test('编号重复的错误显示在编号下面', async () => {
  const h = load('edit', (url, method) => { if (method === 'POST') throw failure('KOI_FISH_CODE_TAKEN', 409); return options() })
  await open(h)
  h.p.codeInput(typed('K-012')); h.p.varietyChange(typed(0)); h.p.poolChange(typed(0))
  await h.p.save(); await flush()
  assert.equal(h.p.data.codeError, '这个编号已经用过了')
  assert.equal(h.p.data.error, '')
  assert.equal(h.p.data.saving, false)
  assert.deepEqual(h.nav, [])
})

test('保存失败后原样重试用同一个 command_id，改了内容换新的', async () => {
  let n = 0
  const h = load('edit', (url, method) => { if (method !== 'POST') return options(); n++; if (n <= 2) throw failure('UPSTREAM_UNAVAILABLE', 503); return { fish_id: 'f9', version: 1 } })
  await open(h)
  h.p.codeInput(typed('K-005')); h.p.varietyChange(typed(0)); h.p.poolChange(typed(0))
  await h.p.save(); await flush()
  assert.ok(h.p.data.error)
  await h.p.save(); await flush()
  h.p.codeInput(typed('K-006'))
  await h.p.save(); await flush()
  const sent = posts(h, '/koi/fish')
  assert.equal(sent.length, 3)
  assert.equal(sent[0].body.command_id, sent[1].body.command_id)
  assert.notEqual(sent[1].body.command_id, sent[2].body.command_id)
})

test('版本冲突：提示已被别人改过并重新读取', async () => {
  let reads = 0
  const h = load('edit', (url, method) => {
    if (method === 'POST') throw failure('VERSION_CONFLICT', 409)
    if (url === '/koi/fish/f1') { reads++; return detail(reads > 1 ? { ...FISH, note: '别人改的', version: 4 } : FISH) }
    return options()
  })
  await open(h, { fish_id: 'f1' })
  h.p.noteInput(typed('我改的'))
  await h.p.save(); await flush()
  assert.equal(reads, 2)
  assert.equal(h.p.data.note, '别人改的')
  assert.equal(h.p.data.error, '资料已被别人改过，已为你刷新')
  assert.ok(h.toasts.some(t => t.title === '资料已被别人改过，已为你刷新'))
  h.p.noteInput(typed('再改'))
  await h.p.save(); await flush()
  assert.equal(posts(h, '/koi/fish/f1/profile')[1].body.expected_version, 4)
})

// ---------- 改状态 ----------

const today = () => { const d = new Date(Date.now() + 8 * 3600 * 1000); return d.toISOString().slice(0, 10) }

test('改状态选“已出售”带 status_date（默认今天），成功后返回', async () => {
  const h = load('status', (url, method) => method === 'POST' ? { fish_id: 'f1', status: 'SOLD', version: 4 } : detail())
  await open(h, { fish_id: 'f1' })
  assert.equal(h.p.data.status, 'KEEPING')
  h.p.pickStatus(tap('SOLD'))
  assert.equal(h.p.data.statusDate, today())
  await h.p.save(); await flush()
  const sent = posts(h, '/koi/fish/f1/status')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.status, 'SOLD')
  assert.equal(sent[0].body.status_date, today())
  assert.equal(typeof sent[0].body.command_id, 'string')
  assert.equal(h.modals.length, 0)
  assert.deepEqual(h.nav, [['navigateBack']])
})

test('改回“在养”不带 status_date', async () => {
  const h = load('status', (url, method) => method === 'POST' ? { fish_id: 'f1', status: 'KEEPING', version: 5 } : detail({ ...FISH, status: 'SOLD', status_label: '已出售', status_date: '2026-10-01' }))
  await open(h, { fish_id: 'f1' })
  assert.equal(h.p.data.status, 'SOLD')
  assert.equal(h.p.data.statusDate, '2026-10-01')
  h.p.pickStatus(tap('KEEPING'))
  await h.p.save(); await flush()
  const body = posts(h, '/koi/fish/f1/status')[0].body
  assert.equal(body.status, 'KEEPING')
  assert.equal('status_date' in body, false)
})

test('选“已死亡”保存前二次确认：取消不发请求，日期不能晚于今天', async () => {
  const h = load('status', () => detail(), { modalConfirm: false })
  await open(h, { fish_id: 'f1' })
  h.p.pickStatus(tap('DEAD'))
  h.p.dateChange(typed('2999-01-01'))
  await h.p.save(); await flush()
  assert.equal(h.p.data.error, '日期不能晚于今天')
  assert.equal(h.modals.length, 0)
  h.p.dateChange(typed('2026-11-01'))
  await h.p.save(); await flush()
  assert.equal(h.modals.length, 1)
  assert.match(h.modals[0].title, /已死亡/)
  assert.equal(posts(h, '/koi/fish/f1/status').length, 0)
})

// ---------- 参赛记录 ----------

test('参赛记录请求体：年份默认今年、组别空为 null，成功后返回；缺比赛名或名次不发请求', async () => {
  const h = load('show', (url, method) => method === 'POST' ? { show_id: 's1' } : {})
  await open(h, { fish_id: 'f1' })
  h.p.placingInput(typed('总合优胜'))
  await h.p.save(); await flush()
  assert.equal(h.p.data.error, '请填比赛名')
  h.p.nameInput(typed(' 全国品评会 ')); h.p.placingInput(typed(''))
  await h.p.save(); await flush()
  assert.equal(h.p.data.error, '请填名次')
  assert.equal(posts(h, '/koi/fish/f1/shows').length, 0)
  h.p.placingInput(typed('部门一位'))
  await h.p.save(); await flush()
  const sent = posts(h, '/koi/fish/f1/shows')
  assert.equal(sent.length, 1)
  assert.deepEqual({ ...sent[0].body, command_id: 'x' }, { command_id: 'x', show_name: '全国品评会', show_year: new Date().getFullYear(), class_name: null, placing: '部门一位' })
  assert.deepEqual(h.nav, [['navigateBack']])
})

// ---------- 保存成功后保持 saving，防止返回动画期间重复写 ----------

test('编辑资料保存成功后 saving 保持 true，再点保存不发请求', async () => {
  const h = load('edit', (url, method) => method === 'POST' ? { fish_id: 'f1', version: 4 } : url === '/koi/fish/f1' ? detail() : options())
  await open(h, { fish_id: 'f1' })
  h.p.noteInput(typed('改备注'))
  await h.p.save(); await flush()
  assert.equal(posts(h, '/koi/fish/f1/profile').length, 1)
  assert.equal(h.p.data.saving, true)
  await h.p.save(); await flush()
  assert.equal(posts(h, '/koi/fish/f1/profile').length, 1)
})

test('新建保存成功后 saving 保持 true，再点保存不发请求', async () => {
  const h = load('edit', (url, method) => method === 'POST' ? { fish_id: 'f9', version: 1 } : options())
  await open(h)
  h.p.codeInput(typed('K-003')); h.p.varietyChange(typed(0)); h.p.poolChange(typed(0))
  await h.p.save(); await flush()
  assert.equal(h.p.data.saving, true)
  await h.p.save(); await flush()
  assert.equal(posts(h, '/koi/fish').length, 1)
})

test('改状态保存成功后 saving 保持 true，再点保存不发请求', async () => {
  const h = load('status', (url, method) => method === 'POST' ? { fish_id: 'f1', status: 'SOLD', version: 4 } : detail())
  await open(h, { fish_id: 'f1' })
  h.p.pickStatus(tap('SOLD'))
  await h.p.save(); await flush()
  assert.equal(h.p.data.saving, true)
  await h.p.save(); await flush()
  assert.equal(posts(h, '/koi/fish/f1/status').length, 1)
})

test('参赛记录保存成功后 saving 保持 true，再点保存不发请求', async () => {
  const h = load('show', (url, method) => method === 'POST' ? { show_id: 's1' } : {})
  await open(h, { fish_id: 'f1' })
  h.p.nameInput(typed('全国品评会')); h.p.placingInput(typed('部门一位'))
  await h.p.save(); await flush()
  assert.equal(h.p.data.saving, true)
  await h.p.save(); await flush()
  assert.equal(posts(h, '/koi/fish/f1/shows').length, 1)
})

test('保存失败后 saving 复位，可以再点', async () => {
  let n = 0
  const h = load('status', (url, method) => { if (method === 'POST') { n++; if (n === 1) throw failure('UPSTREAM_UNAVAILABLE', 503); return { fish_id: 'f1' } } return detail() })
  await open(h, { fish_id: 'f1' })
  h.p.pickStatus(tap('SOLD'))
  await h.p.save(); await flush()
  assert.equal(h.p.data.saving, false)
  assert.ok(h.p.data.error)
  await h.p.save(); await flush()
  assert.equal(posts(h, '/koi/fish/f1/status').length, 2)
})

// ---------- 状态没变只改日期：前端拦住 ----------

test('状态没变只改日期：直接提示，不发请求', async () => {
  const h = load('status', (url, method) => method === 'POST' ? { fish_id: 'f1' } : detail({ ...FISH, status: 'SOLD', status_label: '已出售', status_date: '2026-10-01' }))
  await open(h, { fish_id: 'f1' })
  h.p.dateChange(typed('2026-10-05'))
  await h.p.save(); await flush()
  assert.equal(h.p.data.error, '状态没变；要改日期，请先改回在养再改')
  assert.equal(posts(h, '/koi/fish/f1/status').length, 0)
  assert.equal(h.modals.length, 0)
})
