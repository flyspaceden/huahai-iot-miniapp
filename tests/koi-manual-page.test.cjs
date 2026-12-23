// 锦鲤手工填数页：保存（同一笔重试沿用 command_id）、余氯警告弹窗、前端拦非法数、最近记录作废。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm, failure } = require('./production-page-harness')

const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve() }
const ROOT = path.join(__dirname, '../miniprogram')
const LIST = '/units/p1/koi/manual-readings'

// 装一个分包页面：farm 换成测试桩，wx 记下弹窗和提示；modalConfirm 决定确认框点“确定”还是“取消”。
function load(handler, { perms = ['iot.telemetry.read'], userName = '张三', modalConfirm = true } = {}) {
  const h = farm(handler)
  h.f.session.save('bootstrap', { organization: { business_type: 'KOI' }, member: { permissions: perms }, units: [{ unit_id: 'p1', name: '一号池' }] })
  h.f.session.snapshot().user.display_name = userName
  const modals = [], toasts = []
  const filename = path.join(ROOT, 'koi/manual/index.js')
  let def
  const platform = {
    setNavigationBarTitle() {}, showToast: x => toasts.push(x), navigateTo: x => h.routes.push(x.url),
    showModal: x => { modals.push(x); if (x.success) x.success({ confirm: modalConfirm, cancel: !modalConfirm }) },
  }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx: platform, console, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = def
  p.data = structuredClone(p.data)
  p.setData = function (v) { for (const [key, value] of Object.entries(v)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let t = p.data; for (const k of parts.slice(0, -1)) t = t[k]; t[parts.at(-1)] = value } }
  return { ...h, p, modals, toasts }
}
const posts = h => h.requests.filter(r => r.method === 'POST' && r.path === LIST)
const typed = value => ({ detail: { value } })
async function open(h, options = { unit_id: 'p1' }) { h.p.onLoad(options); h.p.onShow(); await flush() }

test('填 kh=120 保存：请求体含 indicator、value 和 command_id，成功后显示档位', async () => {
  const h = load((url, method) => method === 'POST' ? { reading_id: 'r1', indicator: 'kh', value: 120, level: 'GREAT', warning: null } : { items: [] })
  await open(h, { unit_id: 'p1', key: 'kh' })
  assert.equal(h.p.data.key, 'kh')
  h.p.valueInput(typed('120'))
  await h.p.save(); await flush()
  const sent = posts(h)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.indicator, 'kh')
  assert.equal(sent[0].body.value, 120)
  assert.equal(typeof sent[0].body.command_id, 'string')
  assert.ok(sent[0].body.command_id.length > 0)
  assert.equal(typeof sent[0].body.measured_at, 'string')
  assert.equal(h.p.data.result.levelText, '优秀')
  assert.equal(h.p.data.result.tone, 'ok')
  assert.equal(h.modals.length, 0)
})

test('第一次保存失败后再点保存，两次请求的 command_id 相同', async () => {
  let n = 0
  const h = load((url, method) => { if (method !== 'POST') return { items: [] }; n++; if (n === 1) throw failure('UPSTREAM_UNAVAILABLE', 503); return { reading_id: 'r1', indicator: 'kh', value: 120, level: 'OK', warning: null } })
  await open(h, { unit_id: 'p1', key: 'kh' })
  h.p.valueInput(typed('120'))
  await h.p.save(); await flush()
  assert.ok(h.p.data.error)
  assert.equal(h.p.data.saving, false)
  await h.p.save(); await flush()
  const sent = posts(h)
  assert.equal(sent.length, 2)
  assert.equal(sent[0].body.command_id, sent[1].body.command_id)
  // 成功后再记一笔要换新的 command_id。
  h.p.valueInput(typed('121'))
  await h.p.save(); await flush()
  assert.notEqual(posts(h)[2].body.command_id, sent[0].body.command_id)
})

test('改了数值后重试换新的 command_id', async () => {
  const h = load((url, method) => { if (method !== 'POST') return { items: [] }; throw failure('UPSTREAM_UNAVAILABLE', 503) })
  await open(h, { unit_id: 'p1', key: 'kh' })
  h.p.valueInput(typed('120')); await h.p.save(); await flush()
  h.p.valueInput(typed('130')); await h.p.save(); await flush()
  const sent = posts(h)
  assert.notEqual(sent[0].body.command_id, sent[1].body.command_id)
})

test('返回带 warning 时用只有“知道了”的弹窗提醒', async () => {
  const h = load((url, method) => method === 'POST' ? { reading_id: 'r2', indicator: 'chlorine', value: 0.1, level: 'DANGER', warning: '检测到余氯，请立即停止加水并曝气' } : { items: [] })
  await open(h, { unit_id: 'p1', key: 'chlorine' })
  h.p.valueInput(typed('0.1'))
  await h.p.save(); await flush()
  assert.equal(h.modals.length, 1)
  assert.equal(h.modals[0].content, '检测到余氯，请立即停止加水并曝气')
  assert.equal(h.modals[0].showCancel, false)
  assert.equal(h.modals[0].confirmText, '知道了')
})

test('空值、非数字、负数不发请求并提示', async () => {
  const h = load(() => ({ items: [] }))
  await open(h)
  for (const v of ['-1', '', 'abc', '1.2.3']) {
    h.p.valueInput(typed(v))
    await h.p.save(); await flush()
    assert.equal(posts(h).length, 0, v)
    assert.equal(h.p.data.error, '请填一个不小于 0 的数')
  }
})

test('后端 422 的说明显示在页面上', async () => {
  const h = load((url, method) => { if (method !== 'POST') return { items: [] }; throw Object.assign(new Error('数值超出试剂盒量程'), { reason_code: 'VALUE_OUT_OF_RANGE', status: 422 }) })
  await open(h, { unit_id: 'p1', key: 'kh' })
  h.p.valueInput(typed('9999')); await h.p.save(); await flush()
  assert.match(h.p.data.error, /量程/)
})

test('记录按当前指标一批取 20 条；自己录的可以作废，别人录的且无预警配置权限的不显示作废', async () => {
  const items = [
    { reading_id: 'r1', indicator: 'kh', value: 120, level: 'GREAT', measured_at: '2026-11-25T01:00:00Z', recorded_by_name: '张三', voided: false },
    { reading_id: 'r2', indicator: 'kh', value: 80, level: 'WARN', measured_at: '2026-11-24T01:00:00Z', recorded_by_name: '李四', voided: false },
    { reading_id: 'r3', indicator: 'kh', value: 90, level: 'OK', measured_at: '2026-11-23T01:00:00Z', recorded_by_name: '张三', voided: true },
  ]
  const h = load((url, method) => method === 'POST' ? { reading_id: 'r1', voided: true } : { items })
  await open(h, { unit_id: 'p1', key: 'kh' })
  const listCall = h.requests.find(r => r.method === 'GET' && r.path.startsWith(LIST))
  assert.equal(listCall.path, LIST + '?limit=20&offset=0&indicator=kh')
  const rows = h.p.data.records.items
  assert.equal(rows.length, 3)
  assert.equal(rows[0].canVoid, true)
  assert.equal(rows[1].canVoid, false)
  assert.equal(rows[2].canVoid, false)
  assert.equal(rows[0].levelText, '优秀')
  await h.p.voidReading({ currentTarget: { dataset: { id: 'r1' } } }); await flush()
  assert.equal(h.modals.length, 1)
  const voidCall = h.requests.find(r => r.path === '/koi/manual-readings/r1/voids')
  assert.ok(voidCall && typeof voidCall.body.command_id === 'string')
  assert.equal(h.p.data.records.items[0].voided, true, '只改那一行')
  // 别人录的点了也不发请求。
  await h.p.voidReading({ currentTarget: { dataset: { id: 'r2' } } }); await flush()
  assert.ok(!h.requests.some(r => r.path === '/koi/manual-readings/r2/voids'))
})

test('有预警配置权限可作废别人录的；确认框点取消不发请求', async () => {
  const items = [{ reading_id: 'r2', indicator: 'kh', value: 80, level: 'WARN', measured_at: '2026-11-24T01:00:00Z', recorded_by_name: '李四', voided: false }]
  const h = load(() => ({ items }), { perms: ['iot.alerts.configure'], modalConfirm: false })
  await open(h, { unit_id: 'p1', key: 'kh' })
  assert.equal(h.p.data.records.items[0].canVoid, true)
  await h.p.voidReading({ currentTarget: { dataset: { id: 'r2' } } }); await flush()
  assert.equal(h.modals.length, 1)
  assert.ok(!h.requests.some(r => r.path.endsWith('/voids')))
})

test('切换指标后重新取该指标的记录；不认识的 key 按 KH', async () => {
  const h = load(() => ({ items: [] }))
  await open(h, { unit_id: 'p1', key: 'bogus' })
  assert.equal(h.p.data.key, 'kh')
  h.p.pickIndicator({ currentTarget: { dataset: { key: 'nitrite' } } }); await flush()
  assert.equal(h.p.data.key, 'nitrite')
  assert.equal(h.requests.filter(r => r.method === 'GET').at(-1).path, LIST + '?limit=20&offset=0&indicator=nitrite')
  // 页面在 vm 里运行，数组跨上下文，拼成字符串比较。
  assert.equal(h.p.data.indicators.map(i => i.name).join('、'), 'KH 碱度、GH 硬度、余氯、氨氮、亚硝酸盐、硝酸盐')
})

test('后端给了 can_void 就照它显示作废（不再按姓名或本地权限猜）', async () => {
  const items = [
    // 同名但后端说不能作废（同名的另一个人录的）
    { reading_id: 'r1', indicator: 'kh', value: 120, level: 'GREAT', measured_at: '2026-11-25T01:00:00Z', recorded_by_name: '张三', voided: false, can_void: false },
    // 别人录的、本地没有配置权限，但后端说能作废
    { reading_id: 'r2', indicator: 'kh', value: 80, level: 'WARN', measured_at: '2026-11-24T01:00:00Z', recorded_by_name: '李四', voided: false, can_void: true },
  ]
  const h = load(() => ({ items }))
  await open(h, { unit_id: 'p1', key: 'kh' })
  assert.equal(h.p.data.records.items[0].canVoid, false)
  assert.equal(h.p.data.records.items[1].canVoid, true)
})

test('回到页面时：没挑过时间就把测量时间刷新成现在；挑过时间或有待重试的保存则不动', async () => {
  const OLD = '2026-01-01T00:00:00.000Z'
  const recent = text => Math.abs(Date.parse(text) - Date.now()) < 60 * 1000
  let fail = true
  const h = load((url, method) => { if (method !== 'POST') return { items: [] }; if (fail) throw failure('UPSTREAM_UNAVAILABLE', 503); return { reading_id: 'r1', indicator: 'kh', value: 120, level: 'OK', warning: null } })
  await open(h, { unit_id: 'p1', key: 'kh' })
  // 页面在后台放久了：onLoad 时记下的时间已经是旧的
  h.p.measuredAt = OLD
  h.p.onShow(); await flush()
  assert.ok(recent(h.p.data.measuredAt), h.p.data.measuredAt)
  // 保存失败、待重试：回到页面不换时间（重试沿用同一个 command_id）
  h.p.measuredAt = OLD
  h.p.valueInput(typed('120')); await h.p.save(); await flush()
  h.p.onShow(); await flush()
  assert.equal(h.p.data.measuredAt, OLD)
  fail = false
  await h.p.save(); await flush()
  assert.equal(posts(h)[0].body.command_id, posts(h)[1].body.command_id)
  assert.equal(posts(h)[1].body.measured_at, OLD)
  // 自己挑了时间：回到页面不动
  h.p.timeChange({ detail: { value: OLD } })
  h.p.onShow(); await flush()
  assert.equal(h.p.data.measuredAt, OLD)
})

test('滑到底接着取、按时间筛、保存后刷新，都不动上面填写中的内容', async () => {
  const rows = Array.from({ length: 45 }, (_, i) => ({ reading_id: 'r' + i, indicator: 'kh', value: 100, level: 'OK', measured_at: '2026-11-25T01:00:00Z', voided: false }))
  const h = load(url => { const q = new URLSearchParams(url.split('?')[1]), at = Number(q.get('offset')); return { items: rows.slice(at, at + Number(q.get('limit'))), total: 45 } })
  await open(h, { unit_id: 'p1', key: 'kh' })
  h.p.valueInput(typed('12.5')); h.p.timeChange(typed('2026-11-20T00:00:00.000Z'))
  await h.p.onReachBottom(); assert.equal(h.p.data.records.items.length, 40)
  await h.p.changeList({ currentTarget: { dataset: { list: 'records' } }, detail: { type: 'pick', values: { time: '2026-11-01~2026-11-30' } } })
  assert.equal(h.requests.at(-1).path, LIST + '?limit=20&offset=0&date_from=2026-11-01&date_to=2026-11-30&indicator=kh')
  h.p.onHide(); h.p.onShow(); await flush()
  assert.deepEqual([h.p.data.value, h.p.data.measuredAt], ['12.5', '2026-11-20T00:00:00.000Z'])
})
