// 地块直接填土壤化验值：提交体和校验、失败重试同一编号、修改和停用、409、没权限和保险公司没有入口。只用内存替身。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const vm = require('node:vm')

const ROOT = path.resolve(__dirname, '../miniprogram')
const soil = require('../miniprogram/planting/soil-form')
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8')
const LIST = '/units/f1/soil-nutrient-entries'
const ENTRY = { entry_id: 'e1', unit_id: 'f1', version: 2, status: 'ACTIVE', sampled_on: '2026-12-18', n_value: '96', p_value: '18.5', k_value: null, institution: '示例检测中心' }

function open(handler, wxStub = {}) {
  let definition, n = 0
  const calls = [], scope = { userId: 'me', organizationId: 'org1', generation: 1 }
  const respond = async (method, p, data) => { calls.push({ method, path: p, data }); return handler(method, p, data) }
  const farm = {
    session: { snapshot: () => ({ ...scope }), load: (key, fallback) => key === 'bootstrap' ? { units: [{ unit_id: 'f1', name: '示例地块1号', unit_type: 'FIELD' }] } : fallback },
    requireCompany: () => true, displayError: e => e.message, uuid: () => 'cmd-' + (++n),
    api: { get: p => respond('GET', p), post: (p, d) => respond('POST', p, d), patch: (p, d) => respond('PATCH', p, d) },
  }
  global.Page = def => { definition = def }
  global.wx = { showToast() {}, stopPullDownRefresh() {}, ...wxStub }
  const target = path.join(ROOT, 'planting/soil/index.js'), original = Module._load
  Module._load = function (request, ...rest) { return /\/services\/farm$/.test(request) ? farm : original.call(this, request, ...rest) }
  try { delete require.cache[target]; require(target) } finally { Module._load = original }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)), setData(patch) { Object.assign(this.data, patch) } }
  page.onLoad({ unit_id: 'f1' })
  return { page, calls, scope, writes: () => calls.filter(c => c.method !== 'GET') }
}
const on = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } })

test('校验：至少一项、大于 0、不超过 10000、最多两位小数、日期不晚于北京今天', () => {
  const now = Date.parse('2026-12-20T17:00:00Z') // 北京 12-21 01:00
  const check = patch => () => soil.validate({ sampled_on: '2026-12-21', n_value: '96', ...patch }, now)
  assert.doesNotThrow(check({}))
  assert.doesNotThrow(check({ n_value: '10000' }))
  assert.throws(check({ n_value: ' ' }), /至少填一项/)
  assert.throws(check({ n_value: '0' }), /大于 0/)
  assert.throws(check({ n_value: '10000.01' }), /不能超过/)
  assert.throws(check({ n_value: '1.234' }), /两位小数/)
  assert.throws(check({ sampled_on: '2026-12-22' }), /不能晚于今天/)
})

test('新填：提交体对；网络失败再点用同一个编号；成功后清空并重读', async () => {
  let fail = true
  const t = open(method => {
    if (method === 'GET') return { items: [], can_edit: true }
    if (fail) { fail = false; throw Object.assign(new Error('网络不可用'), { reason_code: 'NETWORK_ERROR' }) }
    return ENTRY
  })
  await t.page.onShow()
  t.page.dayChange(on({}, '2026-12-18'))
  t.page.valueInput(on({ key: 'n_value' }, '96.0'))
  t.page.valueInput(on({ key: 'p_value' }, '18.5'))
  await t.page.submit()
  assert.match(t.page.data.error, /不会重复记录/)
  assert.equal(t.page.data.form.n_value, '96.0')
  await t.page.submit()
  const [first, second] = t.writes()
  assert.deepEqual(first, { method: 'POST', path: LIST, data: { client_command_id: 'cmd-1', sampled_on: '2026-12-18', n_value: '96', p_value: '18.5', k_value: null, institution: null } })
  assert.deepEqual(second, first)
  assert.deepEqual(t.calls.map(c => c.method), ['GET', 'POST', 'GET', 'POST', 'GET'], '结果不确定时也重读一次列表')
  assert.equal(t.page.data.form.n_value, ''); assert.equal(t.page.data.busy, '')
  assert.equal(t.calls.at(-1).method, 'GET')
})

test('新填结果不确定、重读也失败：保留输入和原来的提示', async () => {
  let down = false
  const t = open(() => { if (down) throw Object.assign(new Error('服务暂不可用'), { status: 503 }); return { items: [], can_edit: true } })
  await t.page.onShow()
  t.page.valueInput(on({ key: 'n_value' }, '96'))
  down = true
  await t.page.submit()
  assert.match(t.page.data.error, /不会重复记录/)
  assert.equal(t.page.data.loadError, '服务暂不可用')
  assert.equal(t.page.data.form.n_value, '96'); assert.equal(t.page.data.canEdit, true); assert.equal(t.page.data.busy, '')
})

test('保存进行中输入框和日期都禁用', () => {
  const controls = read('planting/soil/index.wxml').match(/<(?:input|picker) [^>]*>/g)
  assert.equal(controls.length, 3)
  for (const tag of controls) assert.match(tag, /disabled="\{\{!!busy\}\}"/)
})

test('连续两次 409：没动过的项一直跟最新值，两人改了同一项时写明改成多少', async () => {
  const versions = [ENTRY, { ...ENTRY, version: 3, n_value: '90' }, { ...ENTRY, version: 4, n_value: '91', k_value: '100' }]
  let at = 0
  const t = open((method, p, data) => {
    if (method === 'GET') return { items: [versions[at]], can_edit: true }
    if (at < 2) { at++; throw Object.assign(new Error('版本冲突'), { status: 409, reason_code: 'VERSION_CONFLICT' }) }
    return { ...versions[at], version: 5 }
  })
  await t.page.onShow()
  t.page.edit(on({ id: 'e1' }))
  t.page.valueInput(on({ key: 'k_value' }, '112'))
  await t.page.submit()
  assert.match(t.page.data.error, /已换成最新内容/)
  await t.page.submit()
  assert.equal(t.page.data.error, '速效钾已被改成 100，请核对后再保存')
  await t.page.submit()
  assert.deepEqual(t.writes().map(c => [c.data.expected_version, c.data.n_value, c.data.k_value]), [[2, '96', '112'], [3, '90', '112'], [4, '91', '112']])
})

test('修改带 expected_version；409 重读、保留自己动过的项，核对后再存用新版本号', async () => {
  let row = ENTRY
  const t = open((method, p, data) => {
    if (method === 'GET') return { items: [row], can_edit: true }
    if (data.expected_version !== 3) { row = { ...ENTRY, version: 3, n_value: '90' }; throw Object.assign(new Error('版本冲突'), { status: 409, reason_code: 'VERSION_CONFLICT' }) }
    return { ...row, version: 4 }
  })
  await t.page.onShow()
  assert.deepEqual(t.page.data.items[0].cells.map(c => c.text), ['96', '18.5', '未检'])
  t.page.edit(on({ id: 'e1' }))
  t.page.valueInput(on({ key: 'k_value' }, '112'))
  await t.page.submit()
  assert.deepEqual(t.writes()[0], { method: 'PATCH', path: LIST + '/e1', data: { client_command_id: 'cmd-1', expected_version: 2, sampled_on: '2026-12-18', n_value: '96', p_value: '18.5', k_value: '112', institution: '示例检测中心', status: 'ACTIVE' } })
  assert.match(t.page.data.error, /刚被改过/)
  assert.equal(t.page.data.form.k_value, '112'); assert.equal(t.page.data.items[0].n_value, '90')
  await t.page.submit()
  assert.equal(t.writes()[1].data.expected_version, 3)
  assert.equal(t.writes()[1].data.n_value, '90', '别人改的氮不能被盖回旧值')
  assert.equal(t.writes()[1].data.k_value, '112')
  assert.equal(t.writes()[1].data.client_command_id, 'cmd-2')
  assert.equal(t.page.data.editing, null)
})

test('停用要确认一次，恢复直接提交', async () => {
  let row = ENTRY, answer = false
  const t = open((method, p, data) => {
    if (method === 'PATCH') row = { ...row, version: row.version + 1, status: data.status }
    return method === 'GET' ? { items: [row], can_edit: true } : row
  }, { showModal: o => o.success({ confirm: answer }) })
  await t.page.onShow()
  await t.page.toggle(on({ id: 'e1' }))
  assert.equal(t.writes().length, 0)
  answer = true
  await t.page.toggle(on({ id: 'e1' }))
  assert.equal(t.page.data.items[0].inactive, true)
  await t.page.toggle(on({ id: 'e1' }))
  assert.deepEqual(t.writes().map(c => [c.data.status, c.data.expected_version, c.data.n_value]), [['INACTIVE', 2, '96'], ['ACTIVE', 3, '96']])
})

test('can_edit 为 false 只读；切公司或离开后迟到的响应不写进界面', async () => {
  const readonly = open(() => ({ items: [ENTRY], can_edit: false }))
  await readonly.page.onShow()
  assert.equal(readonly.page.data.items.length, 1)
  readonly.page.edit(on({ id: 'e1' })); await readonly.page.submit(); await readonly.page.toggle(on({ id: 'e1' }))
  assert.equal(readonly.page.data.editing, null); assert.equal(readonly.writes().length, 0)

  let release
  const late = open(() => new Promise(resolve => { release = resolve }))
  const pending = late.page.onShow()
  late.scope.organizationId = 'org2'; late.scope.generation = 2
  release({ items: [ENTRY], can_edit: true }); await pending
  assert.equal(late.page.data.items.length, 0); assert.equal(late.page.data.canEdit, false)

  const left = open(method => method === 'GET' ? { items: [], can_edit: true } : new Promise(resolve => { release = resolve }))
  await left.page.onShow()
  left.page.valueInput(on({ key: 'n_value' }, '96'))
  const saving = left.page.submit()
  left.page.onUnload()
  const before = JSON.stringify(left.page.data), requests = left.calls.length
  release(ENTRY); await saving
  assert.equal(JSON.stringify(left.page.data), before); assert.equal(left.calls.length, requests)
})

test('入口：卡片“填写”只跟 canEdit 走；地块详情只给 lab.edit；保险公司页没有', () => {
  let def
  vm.runInNewContext(read('components/soil-nutrients/index.js'), { Component: x => { def = x } })
  assert.equal(def.properties.canEdit.value, false)
  const fired = canEdit => { const events = []; def.methods.edit.call({ properties: { canEdit }, triggerEvent: name => events.push(name) }); return events }
  assert.deepEqual([fired(false), fired(true)], [[], ['edit']])
  // “填写”在标题行里，不在“有化验值”那一块里，没有数据或读取失败时也在
  const card = read('components/soil-nutrients/index.wxml')
  assert.match(card, /wx:if="\{\{canEdit\}\}" class="sn-edit"/)
  assert.ok(card.indexOf('sn-edit') < card.indexOf('value.available'))

  const tag = read('pages/unit/index.wxml').match(/<view [^>]*><soil-nutrients [^>]*>/)[0]
  assert.match(tag, /permissions\['lab\.read'\] \|\| permissions\['lab\.edit'\]/)
  assert.match(tag, /can-edit="\{\{permissions\['lab\.edit'\] === true\}\}"/)
  assert.doesNotMatch(read('insurer/unit/index.wxml') + read('insurer/unit/index.js'), /can-edit|bind:edit|planting\/soil/)
})

test('地块详情：只有 lab.edit 也读化验值并能去填写；只有 lab.read 点了不跳；返回时重读', async () => {
  const { farm, page } = require('./production-page-harness')
  const unit = { unit_id: 'f1', name: '示例地块1号', unit_type: 'FIELD' }
  const visit = async permission => {
    const h = farm(url => url.startsWith('/overview?') ? { units: { items: [] }, modules: {}, coverage: {} } : { available: false, items: [] })
    h.f.session.save('bootstrap', { member: { permissions: [permission] }, units: [unit] })
    const p = page('unit', h.f); p.onLoad({ unit_id: 'f1' })
    const reads = () => h.requests.filter(r => r.path === '/units/f1/soil-nutrients').length
    const settle = () => new Promise(resolve => setImmediate(resolve))
    await p.onShow(); await settle()
    assert.equal(p.data.fieldNutrients.empty, '还没有化验数据')
    p.editNutrients(); p.onHide(); await p.onShow(); await settle()
    assert.equal(reads(), 2)
    return h.routes
  }
  assert.deepEqual(await visit('lab.edit'), ['/planting/soil/index?unit_id=f1'])
  assert.deepEqual(await visit('lab.read'), [])
})
