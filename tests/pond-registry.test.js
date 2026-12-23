const test = require('node:test'), assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { farm, page, deferred, failure, offline } = require('./production-page-harness')
const permissions = ['structure.unit.read', 'structure.unit.create', 'structure.unit.update', 'structure.station.read', 'structure.group.read']
const stations = [{ station_id: 'base-a', name: '青禾基地', status: 'ACTIVE' }, { station_id: 'base-b', name: '山川基地', status: 'ACTIVE' }]
const groups = [{ group_id: 'group-a', station_id: 'base-a', name: '青禾一组', status: 'ACTIVE' }, { group_id: 'group-b', station_id: 'base-b', name: '山川一组', status: 'ACTIVE' }]
const unit = { unit_id: 'unit-a', station_id: 'base-a', group_id: 'group-a', unit_type: 'POND', code: '0034', name: 'Green Pond', area_value: '23.000', area_unit: '亩', status: 'ACTIVE', version: 4 }
const inactive = { ...unit, unit_id: 'old-unit', code: '0035', name: '旧塘', area_value: null, area_unit: null, status: 'INACTIVE' }
const evt = (field, value) => ({ currentTarget: { dataset: { field } }, detail: { value } })
const click = id => ({ currentTarget: { dataset: { id } } })
function scene(handler, codes = permissions, platform = {}) {
  let current = { ...unit }, history = []
  const h = farm((route, method, body) => {
    if (handler) { const r = handler(route, method, body, current); if (r !== undefined) return r }
    if (route === '/bootstrap') return { organization: { organization_id: h.f.session.snapshot().organizationId }, member: { permissions: codes } }
    if (route.startsWith('/units?')) return { items: [current, inactive, { ...unit, unit_id: 'coop', unit_type: 'COOP' }], has_more: false }
    if (route.startsWith('/stations?')) return { items: stations, has_more: false }
    if (route.startsWith('/groups?')) return { items: groups, has_more: false }
    if (route === '/pond-maps/options') return { stations, groups, capabilities: { create_unit: true } }
    if (route.endsWith('/profile-history?limit=100')) return { items: history, has_more: false }
    if (route === '/units/unit-a' && method === 'GET') return current
    if (route === '/units/old-unit' && method === 'GET') return inactive
    if (route === '/units' && method === 'POST') { current = { ...unit, ...body, unit_id: 'created-unit', version: 1 }; return current }
    if (route === '/units/created-unit' && method === 'GET') return current
    if (route === '/units/unit-a' && method === 'PATCH') { const before = current; current = { ...current, ...body, version: current.version + 1 }; history = [{ revision_id: 'history-a', before_value: before, after_value: current, reason: body.reason, created_at: '2026-10-19T04:00:00Z' }]; return current }
    throw new Error('unexpected fixture route ' + method + ' ' + route)
  })
  h.f.session.save('bootstrap', { member: { permissions: codes } }); h.f.session.save('unit', { unit_id: 'original-work-unit' })
  h.f.queue.add({ path: '/photos', kind: 'photo', payload: { note: 'kept original' }, files: [{ local_path: '/kept/original.png' }] })
  const queue = JSON.stringify([...h.stored.entries()].filter(([key]) => key.includes('queue:')))
  h.f.setUnit = () => assert.fail('塘档案管理不能切换当前作业塘')
  const p = page('pondRegistry', h.f, platform); p.onLoad({})
  return { ...h, p, unchanged() { assert.equal(h.stored.get(h.f.session.key('unit')).unit_id, 'original-work-unit'); assert.equal(JSON.stringify([...h.stored.entries()].filter(([key]) => key.includes('queue:'))), queue) } }
}
const pickerEvent = (p, index) => ({ currentTarget: { dataset: { ticket: p.data.pickerTicket, index } } })
const change = (p, detail) => p.changeList({ currentTarget: { dataset: { list: 'ponds' } }, detail })
const search = (p, value) => change(p, { type: 'search', value })
const status = (p, value) => change(p, { type: 'pick', values: { status: value } })
const shown = p => p.data.ponds.items
function pick(p, index) { p.choosePicker(pickerEvent(p, index)); p.confirmPicker(pickerEvent(p)) }
async function draft(h) {
  h.p.newPond(); h.p.formStationPicker(); pick(h.p, 0); h.p.formGroupPicker(); pick(h.p, 0)
  h.p.input(evt('formCode', '0007')); h.p.input(evt('formArea', '24.125')); h.p.formUnitPicker(); pick(h.p, 0)
}
async function waitFor(check) { for (let i = 0; i < 80 && !check(); i++) await Promise.resolve(); assert(check()) }
function renderScene(handler, platform = {}) {
  const callbacks = [], scrolls = [], h = scene(handler, permissions, { pageScrollTo: options => scrolls.push(options), ...platform }), setData = h.p.setData
  h.p.setData = (values, callback) => { setData(values); if (typeof callback === 'function') callbacks.push(callback) }
  return { ...h, callbacks, scrolls, render() { callbacks.splice(0).forEach(callback => callback()) } }
}

test('新路由注册且档案只显示有scope的POND，查询保留前导零及真实名称', async () => {
  const h = scene(); await h.p.reload(); assert.equal(shown(h.p).length, 1); assert.deepEqual([shown(h.p)[0].title, shown(h.p)[0].line], ['0034', 'Green Pond · 青禾基地'])
  search(h.p, '0034'); assert.equal(shown(h.p).length, 1); search(h.p, 'Green'); assert.equal(shown(h.p).length, 1)
  await h.p.openUnit('unit-a'); assert.equal(h.p.data.selected.name, 'Green Pond'); assert.equal(h.p.data.formArea, '23.000')
  const app = JSON.parse(fs.readFileSync(path.join(__dirname, '../miniprogram/app.json')))
  assert.equal(app.pages.filter(p => p === 'pages/pondRegistry/index').length, 1); h.unchanged()
})

test('查看权限缺失时不请求目录，只有read时不允许新建或编辑', async () => {
  const denied = scene(null, []); await denied.p.reload(); denied.p.newPond(); await denied.p.save(); assert.equal(denied.p.data.available, false); assert(!denied.requests.some(r => r.path.startsWith('/units')))
  const h = scene(null, ['structure.unit.read']); await h.p.reload(); await h.p.openUnit('unit-a'); h.p.newPond(); h.p.input(evt('formCode', '9999')); await h.p.save()
  assert.equal(h.p.data.canCreate, false); assert.equal(h.p.data.canUpdate, false); assert.equal(h.p.data.formCode, '0034'); assert(!h.requests.some(r => r.method !== 'GET')); h.unchanged()
})

test('独立create权限可从塘图options选已有group，不强加group.read', async () => {
  const h = scene(null, ['structure.unit.read', 'structure.unit.create']); await h.p.reload(); await draft(h); await h.p.save()
  const body = h.requests.find(r => r.path === '/units' && r.method === 'POST').body
  assert.equal(body.code, '0007'); assert.equal(body.area_value, '24.125'); assert.equal(body.area_unit, '亩'); assert.equal(body.unit_type, 'POND'); assert.equal(body.group_id, 'group-a'); assert.equal(body.name, '0007号塘')
  assert(!h.requests.some(r => r.path.startsWith('/groups?') || r.path.startsWith('/stations?'))); assert.equal(h.p.data.selected.unit_id, 'created-unit'); h.unchanged()
})

test('只有create权限可正常新增，成功仅显示静态写回执，不读取目录详情或历史', async () => {
  const h = scene(null, ['structure.unit.create']); await h.p.reload()
  assert.equal(h.p.data.available, true); assert.equal(h.p.data.canRead, false); assert.equal(h.p.data.canCreate, true); assert.equal(h.p.data.canUpdate, false); assert.equal(shown(h.p).length, 0)
  await draft(h); await h.p.save(); await h.p.openUnit('created-unit')
  assert.equal(h.p.data.createdReceipt.code, '0007'); assert.equal(h.p.data.createdReceipt.areaDisplay, '24.125 亩'); assert.equal(h.p.data.selected, null); assert.equal(h.p.data.formOpen, false)
  assert(h.requests.filter(r => r.method === 'GET').every(r => ['/bootstrap', '/pond-maps/options'].includes(r.path)))
  assert.equal(h.requests.filter(r => r.method === 'POST').length, 1); assert.equal(h.p.data.history.length, 0); h.unchanged()
})

test('只有create权限的未知新建保留原命令重放，重读及成功均不GET塘档案', async () => {
  let unknown = true
  const h = scene((route, method, body) => { if (route === '/units' && method === 'POST') { if (unknown) throw offline(); return { ...unit, ...body, unit_id: 'created-unit', version: 1 } } return undefined }, ['structure.unit.create'])
  await h.p.reload(); await draft(h); await h.p.save(); assert.equal(h.p.data.pending, true)
  const first = h.requests.find(r => r.method === 'POST').body
  await h.p.reload(); assert.equal(h.requests.filter(r => r.method === 'POST').length, 1); unknown = false; await h.p.retry()
  assert.deepEqual(h.requests.filter(r => r.method === 'POST').map(r => r.body), [first, first]); assert.equal(h.p.data.pending, false); assert.equal(h.p.data.createdReceipt.code, '0007')
  assert(h.requests.filter(r => r.method === 'GET').every(r => ['/bootstrap', '/pond-maps/options'].includes(r.path))); h.unchanged()
})

test('新建组必须属于选定基地，面积和单位必须明确，不补连续号或改数字格式', async () => {
  const h = scene(); await h.p.reload(); await draft(h); h.p.setData({ formGroupId: 'group-b' }); await h.p.save(); assert(!h.requests.some(r => r.method === 'POST'))
  h.p.setData({ formGroupId: 'group-a' }); h.p.input(evt('formArea', '-1')); await h.p.save(); h.p.input(evt('formArea', '24.1234')); await h.p.save(); h.p.input(evt('formArea', '24')); h.p.setData({ formUnit: '' }); await h.p.save()
  assert(!h.requests.some(r => r.method === 'POST')); h.unchanged()
})

test('普通编辑只发dirty字段及原版本/原因，面积修改成对发送且历史中文显示', async () => {
  const h = scene(); await h.p.reload(); await h.p.openUnit('unit-a'); h.p.input(evt('formCode', '0036')); h.p.input(evt('formReason', '实地核对编号')); await h.p.save()
  const patch = h.requests.find(r => r.method === 'PATCH').body
  assert.equal(patch.expected_version, 4); assert.equal(patch.code, '0036'); assert.equal(patch.name, undefined); assert.equal(patch.area_value, undefined); assert.equal(patch.status, undefined)
  assert.equal(h.p.data.selected.unit_id, 'unit-a'); assert.equal(h.p.data.selected.code, '0036'); assert.match(h.p.data.history[0].changes, /塘号：0034 → 0036/); assert.equal(h.p.data.history[0].revision_id, undefined)
  h.p.input(evt('formArea', '25.5')); h.p.input(evt('formReason', '核实面积')); await h.p.save()
  const second = h.requests.filter(r => r.method === 'PATCH')[1].body
  assert.equal(second.expected_version, 5); assert.equal(second.area_value, '25.5'); assert.equal(second.area_unit, '亩'); assert.equal(second.code, undefined); h.unchanged()
})

test('无改动不提交，name-only也要求新UI原因，不允许空塘号或不完整面积', async () => {
  const h = scene(); await h.p.reload(); await h.p.openUnit('unit-a'); h.p.input(evt('formReason', '对照原档案')); await h.p.save(); assert(!h.requests.some(r => r.method === 'PATCH'))
  h.p.input(evt('formName', '新塘名')); h.p.input(evt('formReason', '')); await h.p.save(); h.p.input(evt('formReason', '更正')); h.p.input(evt('formCode', '')); await h.p.save()
  assert(!h.requests.some(r => r.method === 'PATCH'))
})

test('停用只发status+CAS+reason保原ID，不删除记录或隐式关轮次', async () => {
  const h = scene(); await h.p.reload(); await h.p.openUnit('unit-a'); h.p.input(evt('formCode', '另一个未保存号')); h.p.input(evt('formReason', '暂时不用')); await h.p.save({ currentTarget: { dataset: { status: 'INACTIVE' } } })
  assert(!h.requests.some(r => r.method === 'PATCH')); assert.match(h.p.data.error, /未保存的档案修改/); assert.equal(h.p.data.formCode, '另一个未保存号')
  h.p.input(evt('formCode', '0034')); await h.p.save({ currentTarget: { dataset: { status: 'INACTIVE' } } })
  const request = h.requests.find(r => r.method === 'PATCH'); assert.deepEqual(Object.keys(request.body).sort(), ['client_command_id', 'expected_version', 'reason', 'status']); assert.equal(request.body.status, 'INACTIVE')
  assert.equal(h.p.data.selected.unit_id, 'unit-a'); assert.equal(h.p.data.selected.code, '0034'); assert.equal(h.p.data.selected.status, 'INACTIVE'); assert(!h.requests.some(r => r.method === 'DELETE' || /cycles|point-bindings/.test(r.path)))
  status(h.p, 'INACTIVE'); assert(shown(h.p).some(r => r.unit_id === 'unit-a')); h.unchanged()
})

test('旧无面积停用塘可直接恢复，不强补面积、不更换ID', async () => {
  const h = scene((route, method, body) => route === '/units/old-unit' && method === 'PATCH' ? { ...inactive, status: body.status, version: 5 } : undefined)
  await h.p.reload(); status(h.p, 'INACTIVE'); await h.p.openUnit('old-unit'); h.p.input(evt('formReason', '重新启用原塘')); await h.p.save({ currentTarget: { dataset: { status: 'ACTIVE' } } })
  const body = h.requests.find(r => r.method === 'PATCH').body; assert.equal(body.status, 'ACTIVE'); assert.equal(body.area_value, undefined); assert.equal(body.area_unit, undefined); assert.equal(body.expected_version, 4); h.unchanged()
})

test('同一保存重复点击只有一次，未知网络结果持久原command和CAS待人工确认', async () => {
  const late = deferred(); let done = false
  const h = scene((route, method, body) => route === '/units/unit-a' && method === 'PATCH' ? done ? { ...unit, name: body.name, version: 5 } : late.promise : undefined)
  await h.p.reload(); await h.p.openUnit('unit-a'); h.p.input(evt('formName', '新塘名')); h.p.input(evt('formReason', '人工更正')); const save = h.p.save(); await waitFor(() => h.requests.some(r => r.method === 'PATCH')); await h.p.save()
  late.reject(offline()); await save; assert.equal(h.p.data.pending, true); assert.equal(h.requests.filter(r => r.method === 'PATCH').length, 1)
  const first = h.requests.find(r => r.method === 'PATCH').body; done = true; await h.p.reload(); await h.p.retry()
  assert.deepEqual(h.requests.filter(r => r.method === 'PATCH').map(r => r.body), [first, first]); assert.equal(h.p.data.pending, false); h.unchanged()
})

test('版本或编号冲突409不自动改CAS重发，保留原塘并要求重读', async () => {
  const h = scene((route, method) => { if (method === 'PATCH') throw failure('VERSION_CONFLICT', 409) })
  await h.p.reload(); await h.p.openUnit('unit-a'); h.p.input(evt('formCode', '0035')); h.p.input(evt('formReason', '核对')); await h.p.save(); await h.p.retry()
  assert.equal(h.requests.filter(r => r.method === 'PATCH').length, 1); assert.equal(h.p.data.selected.code, '0034'); assert.equal(h.p.data.pending, false); assert.match(h.p.data.notice, /未覆盖新版本/); h.unchanged()
})

test('跨页目录完整读取，按塘号大小排好先放20口，往下滑接着看，能搜能按基地筛', async () => {
  const rows = Array.from({ length: 151 }, (_, i) => ({ ...unit, unit_id: 'u-' + i, code: String(150 - i), station_id: i % 3 ? 'base-a' : 'base-b' }))
  const h = scene(route => route === '/units?limit=100' ? { items: rows.slice(0, 100), has_more: true, next_cursor: 'next' } : route === '/units?limit=100&cursor=next' ? { items: rows.slice(100), has_more: false } : undefined)
  await h.p.reload(); assert.deepEqual(shown(h.p).map(row => row.title), Array.from({ length: 20 }, (_, i) => String(i))); assert.match(h.p.data.ponds.foot.text, /131 口/)
  h.p.onReachBottom(); assert.equal(shown(h.p).length, 40)
  search(h.p, '150'); assert.equal(shown(h.p).length, 1); assert.equal(shown(h.p)[0].unit_id, 'u-0'); search(h.p, '')
  change(h.p, { type: 'pick', values: { station: 'base-b' } }); assert.equal(h.p.ponds.matched.length, 51); h.p.newPond(); assert.equal(h.p.data.formStationId, 'base-b')
  // 表单开着时滑到底不再往下接
  h.p.onReachBottom(); assert.equal(shown(h.p).length, 20); h.unchanged()
})

for (const leave of ['company', 'onHide', 'onUnload']) test(leave + '隔离档案迟到回包，不显示旧单位、不触碰本机作业', async () => {
  const late = deferred(), h = scene((route, method) => route === '/units/unit-a' && method === 'GET' ? late.promise : undefined)
  await h.p.reload(); const read = h.p.openUnit('unit-a')
  if (leave === 'company') { h.f.session.select({}, { organization_id: 'company-b', name: '公司B' }); await h.p.reload() } else h.p[leave]()
  const before = JSON.stringify(h.p.data); late.resolve(unit); await read; assert.equal(JSON.stringify(h.p.data), before)
  if (leave !== 'company') h.unchanged()
})

test('切公司旧修改成功不能清新公司的pending或更改新状态，失权清档案', async () => {
  const late = deferred(), h = scene((route, method) => method === 'PATCH' ? late.promise : undefined)
  await h.p.reload(); await h.p.openUnit('unit-a'); h.p.input(evt('formName', '新名')); h.p.input(evt('formReason', '核对')); const save = h.p.save(); await waitFor(() => h.requests.some(r => r.method === 'PATCH'))
  h.f.session.select({}, { organization_id: 'company-b', name: '公司B' }); await h.p.reload(); const before = JSON.stringify(h.p.data); late.resolve({ ...unit, version: 5 }); await save
  assert.equal(JSON.stringify(h.p.data), before); assert.equal(h.f.session.load('pond-registry-command-v1', null), null)
  const denied = scene((route, method) => { if (route === '/units/unit-a' && method === 'GET') throw failure('SCOPE_FORBIDDEN', 403) }); await denied.p.reload(); await denied.p.openUnit('unit-a')
  assert.equal(denied.p.data.available, false); assert.equal(denied.p.data.selected, null); assert.equal(denied.p.data.canUpdate, false); denied.unchanged()
})

test('候选页面塘档案入口按功能权限，导航不改变当前作业塘', async () => {
  const h = farm(route => route === '/pond-maps/options' ? { stations, groups, capabilities: {} } : { items: [], has_more: false })
  h.f.session.save('bootstrap', { member: { permissions: ['structure.unit.read'] } }); const p = page('pondMaps', h.f); p.onLoad({}); await p.reload(); p.openRegistry(); assert.deepEqual(h.routes, ['/pages/pondRegistry/index'])
})

test('候选页面只有create权限也有塘档案入口，不补授read', async () => {
  const h = farm(route => route === '/pond-maps/options' ? { stations, groups, capabilities: { create_unit: true } } : { items: [], has_more: false })
  h.f.session.save('bootstrap', { member: { permissions: ['structure.unit.create'] } }); const p = page('pondMaps', h.f); p.onLoad({}); await p.reload(); p.openRegistry()
  assert.equal(p.data.canRegistry, true); assert.deepEqual(h.routes, ['/pages/pondRegistry/index']); assert.equal(h.f.permissions()['structure.unit.read'], undefined)
})

test('服务端create能力严格false时即使有功能码也不能新增，隐藏后不发新详情GET', async () => {
  const h = scene(route => route === '/pond-maps/options' ? { stations, groups, capabilities: { create_unit: 'true' } } : undefined)
  await h.p.reload(); h.p.newPond(); assert.equal(h.p.data.canCreate, false); assert.equal(h.p.data.formOpen, false)
  h.p.onHide(); const count = h.requests.length; await h.p.openUnit('unit-a'); h.p.newPond(); assert.equal(h.requests.length, count); h.unchanged()
})

test('历史完整分页后分批显示，换塘清旧历史且迟到旧历史不能回填', async () => {
  const history = Array.from({ length: 151 }, (_, n) => ({ revision_id: 'r-' + n, before_value: { ...unit, code: '0034' }, after_value: { ...unit, code: '0036' }, reason: '已核对' + n, created_at: '2026-10-19T04:00:00Z' })), late = deferred(); let pending = false
  const h = scene(route => {
    if (route === '/units/unit-a/profile-history?limit=100') return pending ? late.promise : { items: history.slice(0, 100), has_more: true, next_cursor: 'history-next' }
    if (route.endsWith('cursor=history-next')) return { items: history.slice(100), has_more: false }
    return undefined
  })
  await h.p.reload(); await h.p.openUnit('unit-a'); assert.equal(h.p.data.history.length, 20); assert.equal(h.p.data.historyMore, true); for (let i = 0; i < 7; i++) h.p.moreHistory(); assert.equal(h.p.data.history.length, 151); assert.equal(h.p.data.historyMore, false)
  pending = true; const first = h.p.openUnit('unit-a'); await waitFor(() => h.p.data.selected && h.p.data.selected.unit_id === 'unit-a'); await h.p.openUnit('old-unit'); late.resolve({ items: history, has_more: false }); await first
  assert.equal(h.p.data.selected.unit_id, 'old-unit'); assert.equal(h.p.data.history.length, 0); assert.equal(h.p.data.historyMore, false); h.unchanged()
})

test('冲突后手动重读重建草稿基线，不能把未编辑旧塘名覆盖他人更新', async () => {
  let conflict = true, latest = unit
  const h = scene((route, method, body) => {
    if (route === '/units/unit-a' && method === 'GET') return latest
    if (method === 'PATCH') { if (conflict) throw failure('VERSION_CONFLICT', 409); latest = { ...latest, ...body, version: 6 }; return latest }
    return undefined
  })
  await h.p.reload(); await h.p.openUnit('unit-a'); h.p.input(evt('formCode', '0036')); h.p.input(evt('formReason', '改号')); await h.p.save()
  conflict = false; latest = { ...unit, name: '他人已核对的新塘名', version: 5 }; await h.p.openUnit('unit-a')
  assert.equal(h.p.data.formName, latest.name); assert.equal(h.p.data.formCode, '0034'); h.p.input(evt('formReason', '重读后核对')); await h.p.save(); assert.equal(h.requests.filter(r => r.method === 'PATCH').length, 1)
  h.p.input(evt('formCode', '0036')); await h.p.save(); const body = h.requests.filter(r => r.method === 'PATCH')[1].body
  assert.equal(body.expected_version, 5); assert.equal(body.code, '0036'); assert.equal(body.name, undefined); assert.equal(h.p.data.selected.name, '他人已核对的新塘名'); h.unchanged()
})

test('确认未知原请求也须等详情读取完成，写入期间旧读不能覆盖保存回执', async () => {
  const late = deferred(); let unknown = true, delay = false, latest = unit
  const h = scene((route, method, body) => {
    if (route === '/units/unit-a' && method === 'GET') return delay ? late.promise : latest
    if (method === 'PATCH') { if (unknown) throw offline(); latest = { ...unit, name: body.name, version: 5 }; return latest }
    return undefined
  })
  await h.p.reload(); await h.p.openUnit('unit-a'); h.p.input(evt('formName', '新塘名')); h.p.input(evt('formReason', '人工更正')); await h.p.save()
  delay = true; const read = h.p.openUnit('unit-a'); await h.p.retry(); assert.equal(h.requests.filter(r => r.method === 'PATCH').length, 1)
  delay = false; unknown = false; late.resolve(unit); await read; await h.p.retry()
  assert.equal(h.requests.filter(r => r.method === 'PATCH').length, 2); assert.equal(h.p.data.selected.name, '新塘名'); assert.equal(h.p.data.selected.version, 5); h.unchanged()
})

test('新增表单setData渲染完成才按固定锚点滚动，不发业务请求', async () => {
  const h = renderScene(); await h.p.reload(); const before = h.requests.length; h.p.newPond()
  assert.equal(h.p.data.formOpen, true); assert.equal(h.scrolls.length, 0); assert.equal(h.callbacks.length, 1)
  h.render(); assert.equal(h.scrolls.length, 1); assert.equal(h.scrolls[0].selector, '#pond-registry-form'); assert.equal(h.scrolls[0].duration, 200); assert.equal(h.requests.length, before)
  const markup = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/pondRegistry/index.wxml'), 'utf8'); assert.equal((markup.match(/id="pond-registry-form"/g) || []).length, 1); h.unchanged()
})

test('用户点塘详情成功并渲染后滚动，内部openUnit字符串及reload不滚', async () => {
  const h = renderScene(); await h.p.reload(); await h.p.openUnit(click('unit-a'))
  assert.equal(h.p.data.selected.unit_id, 'unit-a'); assert.equal(h.p.data.detailLoading, false); assert.equal(h.scrolls.length, 0); assert.equal(h.callbacks.length, 1)
  h.render(); assert.equal(h.scrolls.length, 1); h.scrolls.length = 0
  await h.p.openUnit('old-unit'); await h.p.reload(); h.render(); assert.equal(h.scrolls.length, 0); assert.equal(h.callbacks.length, 0); h.unchanged()
})

test('保存和未知命令重放后的内部详情重读不自动跳动', async () => {
  let unknown = true, latest = unit
  const h = renderScene((route, method, body) => {
    if (route === '/units/unit-a' && method === 'GET') return latest
    if (method === 'PATCH') { if (unknown) throw offline(); latest = { ...unit, name: body.name, version: 5 }; return latest }
    return undefined
  })
  await h.p.reload(); await h.p.openUnit('unit-a'); h.p.input(evt('formName', '新塘名')); h.p.input(evt('formReason', '核对')); await h.p.save(); unknown = false; await h.p.retry(); h.render()
  assert.equal(h.p.data.selected.version, 5); assert.equal(h.scrolls.length, 0); assert.equal(h.callbacks.length, 0); h.unchanged()
})

for (const leave of ['onHide', 'onUnload', 'clear', 'company', 'unavailable', 'permission']) test('延迟渲染回调在' + leave + '后不滚动', async () => {
  const h = renderScene(); await h.p.reload(); h.p.newPond()
  if (leave === 'company') h.f.session.select({}, { organization_id: 'company-b', name: '公司B' })
  else if (leave === 'unavailable') h.p.setData({ available: false })
  else if (leave === 'permission') h.p.setData({ canCreate: false })
  else h.p[leave]()
  h.render(); assert.equal(h.scrolls.length, 0)
  if (leave !== 'company') h.unchanged()
})

test('点开一口塘名单收起来，返回时停在原来的位置', async () => {
  const h = renderScene(); await h.p.reload(); h.render(); h.scrolls.length = 0
  h.p.onPageScroll({ scrollTop: 1200 }); h.p.newPond(); h.p.onPageScroll({ scrollTop: 0 }); h.p.cancelForm(); h.render()
  assert.deepEqual(h.scrolls.map(row => [row.scrollTop, row.duration]), [[1200, 0]])
  const markup = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/pondRegistry/index.wxml'), 'utf8')
  assert.match(markup, /class="\{\{formOpen \|\| detailLoading \? 'registry-away' : ''\}\}"/); h.unchanged()
})

test('填了没保存就返回名单先问一声；没改过的直接返回', async () => {
  let confirm = false; const asked = [], h = scene(null, permissions, { showModal: options => { asked.push(options.content); options.success({ confirm }) } }); await h.p.reload()
  await h.p.openUnit('unit-a'); h.p.cancelForm(); assert.equal(h.p.data.formOpen, false); assert.equal(asked.length, 0)
  await h.p.openUnit('unit-a'); h.p.input(evt('formName', '新塘名')); h.p.cancelForm(); assert.equal(asked.length, 1); assert.equal(h.p.data.formOpen, true); assert.equal(h.p.data.formName, '新塘名')
  confirm = true; h.p.cancelForm(); assert.equal(h.p.data.formOpen, false); h.unchanged()
})
test('旧详情迟到或失权读取不能安排滚动，新表单使旧详情回调失效', async () => {
  const late = deferred(), h = renderScene((route, method) => route === '/units/unit-a' && method === 'GET' ? late.promise : undefined)
  await h.p.reload(); const read = h.p.openUnit(click('unit-a')); h.p.onHide(); late.resolve(unit); await read; h.render(); assert.equal(h.scrolls.length, 0); assert.equal(h.callbacks.length, 0)
  const denied = renderScene((route, method) => { if (route === '/units/unit-a' && method === 'GET') throw failure('SCOPE_FORBIDDEN', 403) }); await denied.p.reload(); await denied.p.openUnit(click('unit-a')); denied.render(); assert.equal(denied.scrolls.length, 0)
  const fresh = renderScene(); await fresh.p.reload(); await fresh.p.openUnit(click('unit-a')); fresh.p.newPond(); assert.equal(fresh.callbacks.length, 2); fresh.render(); assert.equal(fresh.scrolls.length, 1); assert.equal(fresh.p.data.creating, true); fresh.unchanged()
})

test('滚动接口缺失或不可用不影响表单内容、权限或业务状态', async () => {
  for (const pageScrollTo of [undefined, () => { throw new Error('native bridge unavailable') }]) {
    const h = renderScene(null, { pageScrollTo }); await h.p.reload(); h.p.newPond(); assert.doesNotThrow(() => h.render())
    assert.equal(h.p.data.formOpen, true); assert.equal(h.p.data.creating, true); assert.equal(h.p.data.canCreate, true); assert.equal(h.p.data.error, ''); assert(!h.requests.some(row => row.method !== 'GET')); h.unchanged()
  }
})

async function historyTimeScene(options = {}) {
  const row = { created_at: options.raw || '2026-10-19T07:14:13.619520+00:00', reason: '实地核对', before_value: { ...unit }, after_value: { ...unit, code: '0036' } }, before = JSON.stringify(row)
  const h = scene(route => {
    if (route === '/bootstrap') return { organization: { organization_id: options.company || 'company-a' }, member: { permissions }, business_timezones: options.zones === undefined ? { 'base-a': 'Asia/Shanghai', 'base-b': 'America/New_York' } : options.zones }
    if (route.endsWith('/profile-history?limit=100')) return { items: [row], has_more: false }
    return undefined
  })
  const clock = require('../miniprogram/services/record-time'), inspect = clock.inspect
  if (Object.prototype.hasOwnProperty.call(options, 'intl')) clock.inspect = (value, zone) => inspect(value, zone, { intl: options.intl })
  try {
    await h.p.reload(); change(h.p, { type: 'pick', values: { station: 'base-b' } }); await h.p.openUnit('unit-a')
  } finally { clock.inspect = inspect }
  assert.equal(JSON.stringify(row), before); assert.equal(h.p.data.history[0].created_at, row.created_at); assert(h.requests.every(request => request.method === 'GET')); h.unchanged()
  return h
}
const newYorkHost = { DateTimeFormat: class extends Intl.DateTimeFormat { constructor(locale, options = {}) { super(locale, { timeZone: 'America/New_York', ...options }) } } }

test('档案历史按正式塘基地北京时间跨日显示，原ISO及精度不变且无写请求', async () => {
  const h = await historyTimeScene({ raw: '2026-10-18T23:14:13.619520+00:00' })
  assert.equal(h.p.data.history[0].created_at_display, '2026-10-19 07:14 北京时间')
  const markup = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/pondRegistry/index.wxml'), 'utf8')
  assert.match(markup, /\{\{item.created_at_display\}\}/); assert(!markup.includes('{{item.created_at}}')); assert(!markup.includes('记录本功能启用后的修改'))
})

test('纽约宿主与其它基地筛选不影响正式塘基地的历史时间', async () => {
  const h = await historyTimeScene({ intl: newYorkHost })
  assert.equal(h.p.ponds.values.station, 'base-b'); assert.equal(h.p.data.selected.station_id, 'base-a'); assert.equal(h.p.data.history[0].created_at_display, '2026-10-19 15:14 北京时间')
})

test('缺基地时区或bootstrap不属当前公司时明确用UTC，不默用纽约手机时区', async () => {
  for (const options of [{ zones: {} }, { zones: { 'base-a': 'UNKNOWN' } }, { company: 'company-b' }]) {
    const h = await historyTimeScene({ ...options, intl: newYorkHost })
    assert.equal(h.p.data.history[0].created_at_display, '2026-10-19 07:14 协调世界时')
  }
})

test('历史时间或已配置时区无效时提示待核对，保留raw而不猜手机时间', async () => {
  for (const options of [{ raw: 'not-a-time' }, { zones: { 'base-a': 'Invalid/Station' } }]) {
    const h = await historyTimeScene({ ...options, intl: newYorkHost })
    assert.equal(h.p.data.history[0].created_at_display, '时间待核对')
  }
})

test('Intl缺失或没有formatToParts时历史时间待核对，原始值仍在视图字段', async () => {
  const noParts = { DateTimeFormat: function () { return { resolvedOptions: () => ({ timeZone: 'America/New_York' }) } } }
  for (const intl of [null, noParts]) {
    const h = await historyTimeScene({ intl })
    assert.equal(h.p.data.history[0].created_at_display, '时间待核对'); assert.equal(h.p.data.history[0].created_at, '2026-10-19T07:14:13.619520+00:00')
  }
})
