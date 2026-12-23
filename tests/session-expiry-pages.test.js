const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const flush = () => new Promise(resolve => setImmediate(resolve))

function fixture() {
  const store = new Map(), pending = [], routes = [], state = { fail: null, defer: null, company: 'A' }
  const unit = () => ({ unit_id: 'pond-' + state.company, station_id: 'base-' + state.company, name: '塘' + state.company })
  function response(resource) {
    const c = state.company, selected = unit()
    if (resource === '/overview') return { units: { items: [selected] }, modules: {} }
    if (resource.endsWith('/workspace')) return { unit: selected, quantity: { count: c === 'A' ? '111' : '222' }, current_cycle: { cycle_id: 'cycle-' + c, state: 'OPEN' }, source_batches: [{ batch_id: 'batch-' + c }], source_intakes: [{ intake_id: 'intake-' + c, supplier_name: '来源' + c }] }
    if (resource.endsWith('/source-intakes')) return { source_intakes: [{ intake_id: 'intake-' + c, supplier_name: '来源' + c }], source_context: { state: 'KNOWN' } }
    if (resource === '/stations') return { items: [{ station_id: selected.station_id, name: '基地' + c }] }
    if (resource === '/units') return { items: [selected] }
    if (resource === '/groups') return { items: [{ group_id: 'group-' + c, name: '管理组' + c, station_id: selected.station_id }] }
    if (resource === '/warehouses') return { items: [{ warehouse_id: 'warehouse-' + c, name: '仓库' + c }] }
    if (resource === '/feed-lots') return { items: [{ lot_id: 'lot-' + c, lot_number: '料号' + c }] }
    if (resource === '/material-issues') return { items: [{ line_id: 'issue-' + c, recipient_unit_id: selected.unit_id, lot_id: 'lot-' + c, quantity_kg: '100' }] }
    if (resource === '/material-destination-summary') return { items: [{ issue_line_id: 'issue-' + c, unit_id: selected.unit_id, issued_kg: '100', unused_kg: '40' }] }
    if (/^\/records\/[^/]+$/.test(resource)) return { record: { record_id: 'record-' + c, current_version: 1 }, current_revision: { operation: 'CREATE', occurred_at: '2026-10-01T00:00:00Z' }, payload: { event_type: 'OBSERVATION', unit_id: selected.unit_id, note: '远端备注' + c }, allowed_actions: ['CORRECT'], source_intakes: [{ intake_id: 'intake-' + c }], source_context: { state: 'KNOWN' } }
    if (resource.endsWith('/revisions')) return { items: [{ revision_id: 'revision-' + c, reason: '更正原因' + c }] }
    if (resource === '/counting-jobs') return { items: Array.from({ length: 20 }, (_, i) => ({ job_id: i ? 'job-' + c + i : 'job-' + c, state: 'SUCCEEDED' })), total: 40 }
    if (resource.startsWith('/counting-jobs/')) return { job_id: 'job-' + c, state: 'SUCCEEDED', result: { count: 999 }, output_asset_id: 'asset-' + c }
    if (resource === '/document-jobs') return { items: Array.from({ length: 20 }, (_, i) => ({ job_id: i ? 'document-' + c + i : 'document-' + c, name: '资料' + c, state: 'SUCCEEDED' })), total: 40 }
    if (resource.startsWith('/document-jobs/')) return { job_id: 'document-' + c, state: 'SUCCEEDED', result_asset_id: 'asset-' + c }
    if (resource.endsWith('/access-url')) return { url: '/private/' + c }
    if (resource === '/me') return { user_id: 'farmer', display_name: '远端姓名' + c, version: 1 }
    if (resource === '/batches') return { items: [{ batch_id: 'batch-' + c, batch_code: '批次' + c }] }
    if (resource.startsWith('/batches/') && resource.endsWith('/trace')) return { batch: { batch_id: 'batch-' + c, batch_code: '批次' + c }, cycles: [] }
    if (resource === '/production/events') return { items: [{ record_id: 'record-' + c, note: '远端记录' + c }] }
    return { items: [] }
  }
  const wx = {
    getStorageSync: key => store.get(key),
    setStorageSync: (key, value) => store.set(key, structuredClone(value)),
    navigateTo() {},
    reLaunch(options) { routes.push(options.url); throw new Error('模拟导航失败，当前页面仍可见') },
    request(options) {
      const url = new URL(options.url), resource = url.pathname.replace(/^.*\/organizations\/[^/]+/, '').replace(/^\/api\/iot\/farm\/v1/, '')
      if (state.defer && state.defer(resource, options.method)) { pending.push(options); return }
      queueMicrotask(() => options.success(state.fail && state.fail(resource, options.method)
        ? { statusCode: 401, data: { error: { reason_code: 'AUTH_REQUIRED', message: '当前会话失效' } } }
        : { statusCode: 200, data: { data: response(resource) } }))
    }
  }
  const filename = path.join(root, 'miniprogram/services/farm.js'), loaded = { exports: {} }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module: loaded, exports: loaded.exports, wx, require: name => name === '../config' ? { apiBaseUrl: 'https://farm.invalid/api/iot/farm/v1' } : require(path.resolve(path.dirname(filename), name)) })
  const f = loaded.exports
  f.session.login({ user: { user_id: 'farmer', display_name: '会话姓名' }, access_token: 'identity' })
  function company(name) {
    state.company = name
    f.session.select({ access_token: 'company-' + name }, { organization_id: 'company-' + name, name: '公司' + name })
    f.session.save('bootstrap', { member: { permissions: ['production.read', 'production.observation', 'inventory.read', 'inventory.issue', 'records.correct', 'counting.read', 'structure.station.read', 'structure.group.read', 'structure.unit.read'] }, units: [unit()], stations: [{ station_id: unit().station_id, name: '基地' + name, business_timezone: 'Asia/Shanghai' }] })
    f.setUnit(unit())
  }
  company('A')
  f.queue.add({ path: '/photos', kind: 'photo', payload: { note: '原始现场命令' }, files: [{ local_path: '/persistent/original.jpg' }] })
  f.session.save('expiry-audit-draft', { note: '原始本机草稿' })
  const keys = ['queue:v1', 'expiry-audit-draft'].map(key => f.session.key(key)), original = keys.map(key => JSON.stringify(store.get(key)))
  function page(route) {
    const filename = path.join(root, 'miniprogram/pages', route, 'index.js'); let page
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: value => { page = value }, wx, require: name => name.endsWith('/farm') ? f : require(path.resolve(path.dirname(filename), name)) })
    page.data = structuredClone(page.data)
    page.setData = values => {
      for (const [key, value] of Object.entries(values)) {
        const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let parent = page.data
        for (const part of parts.slice(0, -1)) { parent[part] ??= {}; parent = parent[part] }
        parent[parts.at(-1)] = value
      }
    }
    if (page.onLoad) page.onLoad(route === 'unit' ? { unit_id: unit().unit_id } : route === 'edit' ? { id: 'record-A' } : { type: 'OBSERVATION' })
    return page
  }
  return { f, state, pending, routes, page, company, protect(name) { const key = f.session.key(name); assert(store.has(key), name + ' 应已存在本机'); keys.push(key); original.push(JSON.stringify(store.get(key))) }, unchanged() { keys.forEach((key, i) => assert.equal(JSON.stringify(store.get(key)), original[i], '不能改原命令、原件或持久草稿')) } }
}

const cases = [
  { name: '塘工作台', route: 'unit', fail: p => p.endsWith('/workspace'), assert: p => assert.equal(p.data.workspace.quantity, undefined) },
  { name: '饲料领用', route: 'feed', fail: p => p === '/warehouses', assert: p => assert.equal(p.data.where.items.length, 0) },
  { name: '作业更正', route: 'edit', fail: p => p === '/records/record-A', assert: p => { assert.equal(p.data.detail, null); assert.equal(p.data.history.length, 0); assert.equal(p.data.sourceIntakes.length, 0) } },
  { name: '现场作业', route: 'daily', fail: p => p.endsWith('/workspace'), assert: p => { assert.equal(p.data.workspace.quantity, undefined); assert.equal(p.data.batches.length, 0); assert.equal(p.data.sourceIntakes.length, 0) } },
  { name: '生产范围', route: 'daily/context', fail: p => p === '/units', assert: p => { assert.equal(p.data.list.items.length, 0); assert.equal(p.stations.length, 0) } },
  { name: '点数分页', route: 'aiPoints', initial: 'reloadJobs', action: 'onReachBottom', fail: p => p === '/counting-jobs', assert: p => { assert.equal(p.data.list.items.length, 0); assert.equal(p.data.list.foot.text, '') } },
  { name: '文档分页', route: 'pdfMerge/history', action: 'onReachBottom', fail: p => p === '/document-jobs', assert: p => { assert.equal(p.data.list.items.length, 0); assert.equal(p.data.list.foot.text, '') } },
  { name: '个人资料保存', route: 'user', action: 'save', fail: (p, m) => p === '/me' && m === 'PATCH', assert: p => { assert.equal(Object.keys(p.data.me).length, 0); assert.equal(p.data.profileReady, false); assert.equal(p.data.saving, false) } }
]

async function ready(h, scenario) {
  const p = h.page(scenario.route)
  await p[scenario.initial || 'reload'](); await flush()
  if (['unit', 'daily'].includes(scenario.route)) assert.equal(p.data.workspace.quantity.count, '111')
  if (scenario.route === 'feed') { await p.switchTab({ detail: { values: { tab: 'where' } } }); assert.equal(p.data.where.items.length, 1) }
  if (scenario.route === 'edit') assert.equal(p.data.detail.payload.note, '远端备注A')
  if (scenario.route === 'daily/context') assert.equal(p.data.list.items.length, 1)
  if (['aiPoints', 'pdfMerge/history'].includes(scenario.route)) assert.equal(p.data.list.items.length, 20)
  if (scenario.route === 'user') assert.equal(p.data.me.display_name, '远端姓名A')
  p.setData({ note: '未提交现场说明', reason: '未提交更正原因', files: [{ local_path: '/persistent/unsubmitted.jpg' }] })
  if (scenario.route === 'daily') { p.setData({ 'form.note': '未提交现场说明' }); p.onHide(); h.protect('draft:event:v2:pond-A::OBSERVATION') }
  if (scenario.route === 'user') p.setData({ nickname: '未提交昵称' })
  return p
}

for (const scenario of cases) {
  test(scenario.name + '当前401清远端页面，保留本机内容', async () => {
    const h = fixture(), p = await ready(h, scenario), local = JSON.stringify({ note: p.data.note, reason: p.data.reason, files: p.data.files, form: p.data.form, business: p.data.business, nickname: p.data.nickname })
    h.state.fail = scenario.fail
    await p[scenario.action || 'reload'](); await flush()
    assert.equal(h.f.session.snapshot().userId, '')
    scenario.assert(p)
    assert.equal(Object.keys(p.data.permissions || {}).length, 0)
    assert(!p.data.session || !p.data.session.userId)
    assert.equal(p.data.loading === true, false)
    assert.equal(JSON.stringify({ note: p.data.note, reason: p.data.reason, files: p.data.files, form: p.data.form, business: p.data.business, nickname: p.data.nickname }), local)
    assert.deepEqual(h.routes, ['/pages/login/index'])
    h.unchanged()
  })
  test(scenario.name + '旧A401不能清已切换B的页面', async () => {
    const h = fixture(), p = await ready(h, scenario)
    h.state.defer = scenario.fail
    const old = p[scenario.action || 'reload'](); await flush()
    assert.equal(h.pending.length, 1)
    h.company('B'); h.state.defer = null
    if (scenario.route === 'unit') p.readUnitId = 'pond-B'
    if (scenario.route === 'edit') p.id = 'record-B'
    await p[scenario.initial || 'reload'](); await flush()
    const before = JSON.stringify(p.data)
    h.pending[0].success({ statusCode: 401, data: { error: { reason_code: 'AUTH_REQUIRED', message: 'A旧会话失效' } } })
    await old; await flush()
    assert.equal(h.f.session.snapshot().organizationId, 'company-B')
    assert.equal(JSON.stringify(p.data), before)
    assert.deepEqual(h.routes, [])
    h.unchanged()
  })
}

for (const [route, action, prepare] of [
  ['unit', 'reload', () => {}],
  ['daily/context', 'reload', () => {}],
  ['daily', 'refreshReference', () => {}],
  ['aiPoints', 'reload', p => { p.jobId = 'job-A' }],
  ['pdfMerge/history', 'download', () => {}],
  ['user', 'reload', () => {}]
]) test(route + '并行概况/签图/资料读取401同样清旧页面', async () => {
  const h = fixture(), p = await ready(h, cases.find(item => item.route === route)), localFiles = JSON.stringify(p.data.files)
  prepare(p)
  h.state.fail = resource => ['unit', 'daily/context'].includes(route) ? resource === '/overview' : route === 'user' ? resource === '/me' : route === 'daily' ? resource.endsWith('/source-intakes') : resource.endsWith('/access-url')
  await p[action]({ currentTarget: { dataset: { id: 'document-A' } } }); await flush()
  assert.equal(h.f.session.snapshot().userId, '')
  assert(!p.data.session || !p.data.session.userId)
  assert.equal(Object.keys(p.data.permissions || {}).length, 0)
  if (route === 'unit') assert.equal(p.data.workspace.quantity, undefined)
  if (route === 'daily/context') assert.equal(p.data.list.items.length, 0)
  if (route === 'daily') { assert.equal(p.data.sourceIntakes.length, 0); assert.equal(p.data.referenceLoading, false) }
  if (route === 'aiPoints') { assert.equal(p.data.job, null); assert.equal(p.data.annotatedUrl, '') }
  if (route === 'pdfMerge/history') { assert.equal(p.data.list.items.length, 0); assert.equal(p.data.downloadingId, '') }
  assert.equal(JSON.stringify(p.data.files), localFiles)
  h.unchanged()
})

test('daily模板读取401不被原current()吞掉，原模板引用与现场草稿保留', async () => {
  const h = fixture(), p = await ready(h, cases.find(item => item.route === 'daily'))
  p.setData({ selectedTemplate: { template_id: 'original-template', version: 1 }, sourceIntakes: [{ intake_id: 'remote-intake' }] })
  const form = JSON.stringify(p.data.form), files = JSON.stringify(p.data.files)
  h.state.fail = resource => resource === '/templates/original-template/versions'
  await p.loadTemplate({ template_id: 'original-template', current_version: 1 })
  assert.equal(h.f.session.snapshot().userId, '')
  assert.equal(p.data.selectedTemplate, null)
  assert.equal(p.data.sourceIntakes.length, 0)
  assert.equal(p.draftTemplateRef.template_id, 'original-template')
  assert.equal(JSON.stringify(p.data.form), form)
  assert.equal(JSON.stringify(p.data.files), files)
  h.unchanged()
})

for (const [route, name] of [['history', '历史列表'], ['batch/detail', '批次详情']]) test(name + '当前401结束加载并清旧页面身份', async () => {
  const h = fixture(), p = h.page(route)
  if (route === 'batch/detail') p.onLoad({ id: 'batch-A' })
  await p.reload()
  if (route === 'history') assert.equal(p.data.events.items.length, 1)
  else assert.equal(p.data.batch.batch_id, 'batch-A')
  h.state.fail = () => true
  await p.reload()
  assert.equal(h.f.session.snapshot().userId, '')
  if (route !== 'history') assert.equal(p.data.loading, false)
  assert.equal(Object.keys(p.data.session).length, 0)
  assert.equal(Object.keys(p.data.permissions).length, 0)
  assert.match(route === 'history' ? p.data.events.foot.text : p.data.error, /会话失效/)
  if (route === 'history') { assert.equal(p.data.batches.items.length, 0); assert.equal(p.data.events.items.length, 0) }
  else { assert.equal(Object.keys(p.data.batch).length, 0); assert.equal(p.data.cycles.length, 0); assert.equal(p.data.trace.length, 0) }
  h.unchanged()
})
