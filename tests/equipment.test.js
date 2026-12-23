const test = require('node:test'), assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { farm, page, deferred, failure, offline } = require('./production-page-harness')
const permissions = ['read', 'register', 'deploy', 'transfer', 'correct', 'void', 'review', 'control_pause', 'control_reconfirm'].map(value => 'collection.' + value)
const expected = [{ kind: 'GATEWAY', id: 'box-a', version: 2 }]
const deployment = { station_id: 'base-a', station_name: '青禾基地', unit_id: 'pond-a', unit_name: '原塘', unit_code: '0034', business_timezone: 'Asia/Shanghai' }
const gateway = { kind: 'GATEWAY', equipment_id: 'box-a', name: '青禾盒子', managed: true, version: 2, expected, current_deployment: deployment, business_timezone: 'Asia/Shanghai', technical_sync: { status: 'WAITING_DEVICE' }, control: { state: 'PAUSED', confirmation_snapshot: { generation: 3, deployment_version: 2, unit_id: 'pond-a', equipment_set_hash: 'a'.repeat(64) } }, allowed_actions: ['REGISTER', 'DEPLOY', 'CONTROL_PAUSE', 'CONTROL_RECONFIRM'] }
const sensor = { kind: 'SENSOR', equipment_id: 'sensor-a', name: '水质探头', managed: true, expected: [...expected, { kind: 'SENSOR', id: 'sensor-a', version: 4 }], current_deployment: deployment, current_installation: { gateway_id: 'box-a', resolution_state: 'RESOLVED', channel_instance_ids: ['ci-temperature', 'ci-oxygen'] }, channels: [{ channel_instance_id: 'ci-temperature', gateway_id: 'box-a', channel_key: 'temperature', metric_code: 41201 }, { channel_instance_id: 'ci-oxygen', gateway_id: 'box-a', channel_key: 'oxygen', metric_code: 41206 }], allowed_actions: ['TRANSFER'] }
const change = { change_id: 'change-a', source_id: 'box-a', change_kind: 'DEPLOY', revision: 1, expected, name: '移动登记', occurred_at: '2026-10-18T23:30:00Z', received_at: '2026-10-19T00:00:00Z', business_timezone: 'Asia/Shanghai', review_status: 'PENDING', reason: '现场换塘', allowed_actions: ['CORRECT', 'VOID', 'REVIEW'] }
const units = [{ unit_id: 'pond-b', station_id: 'base-b', station_name: '山川基地', code: '0034', name: '同号目标塘', area_value: '18.000', area_unit: '亩' }]
const gateways = [{ gateway_id: 'box-b', name: '山川盒子', version: 7, config_revision: 8, buses: [{ bus_id: 'rs485-1' }], current_deployment: { ...deployment, station_id: 'base-b', station_name: '山川基地', unit_id: 'pond-b', unit_name: '同号目标塘' } }]
const receipt = { receipt_id: 'receipt-a', change_id: 'change-a', record_id: 'record-a', revision: 1, business_effect: 'POSTED', review_status: 'PENDING', resources: [{ kind: 'GATEWAY', id: 'box-a', version: 3 }], technical_sync: { 'box-a': { status: 'WAITING_DEVICE' } }, control: { 'box-a': { state: 'PAUSED' } } }
const click = (id, field = 'id') => ({ currentTarget: { dataset: { [field]: id } } })
const input = (field, value) => ({ currentTarget: { dataset: { field } }, detail: { value } })
function scene(custom, codes = permissions, configured = true) {
  const h = farm((route, method, body) => {
    const overridden = custom ? custom(route, method, body) : undefined; if (overridden !== undefined) return overridden
    const parsed = new URL('https://test.invalid' + route)
    if (route === '/bootstrap') return { organization: { organization_id: h.f.session.snapshot().organizationId }, member: { permissions: codes }, capabilities: { collection: configured } }
    if (route.startsWith('/collection/equipment?')) return { items: [parsed.searchParams.get('kind') === 'SENSOR' ? sensor : gateway], has_more: false, next_cursor: null }
    if (route === '/collection/equipment/gateways/box-a') return gateway
    if (route === '/collection/equipment/sensors/sensor-a') return sensor
    if (route.startsWith('/collection/changes?')) return { items: [change], has_more: false }
    if (route === '/collection/changes/change-a') return change
    if (route.startsWith('/collection/options?')) {
      const kind = parsed.searchParams.get('kind'), sourceId = parsed.searchParams.get('source_id'), selected = kind === 'TRANSFER' ? sensor : kind === 'CORRECT' || kind === 'VOID' || kind === 'REVIEW' ? change : gateway
      if (!sourceId) return { kind, sources: [{ ...selected, source_id: selected.source_id || selected.equipment_id }] }
      return { kind, source_id: sourceId, expected: selected.expected, source: { ...selected, config_revision: 5, registration_candidates: [{ technical_asset_id: 'legacy-asset', name: '现场多参数探头', bus_id: 'rs485-1', modbus_address: 2, channel_count: 2, registration_state: 'NEW', physical_asset_id: null, expected: [] }] }, units, gateways, change }
    }
    if (method === 'POST') { const resources = body.expected.map(row => ({ ...row, version: row.version + 1 })); if (route.endsWith('/registrations') && !body.physical_asset_id) resources.push({ kind: 'SENSOR', id: 'registered-sensor', version: 1 }); const boxes = resources.filter(row => row.kind === 'GATEWAY'); return { ...receipt, resources, technical_sync: Object.fromEntries(boxes.map(row => [row.id, { status: 'WAITING_DEVICE' }])), control: Object.fromEntries(boxes.map(row => [row.id, { state: 'PAUSED' }])) } }
    throw new Error('unexpected test route ' + route)
  })
  h.f.setUnit({ unit_id: 'kept-work-unit' }); h.f.queue.add({ path: '/production/events', payload: { note: 'kept offline' } })
  const queue = JSON.stringify(h.f.queue.list()), p = page('equipment', h.f); p.onLoad({})
  return { ...h, p, unchanged() { assert.equal(h.f.selectedUnit().unit_id, 'kept-work-unit'); assert.equal(JSON.stringify(h.f.queue.list()), queue) } }
}
const rows = p => p.list().rows, shown = p => p.data[p.data.view === 'CHANGES' ? 'changes' : 'devices'].items
async function open(h, kind = 'GATEWAY') { const view = kind === 'CHANGES' ? kind : 'DEVICES'; if (h.p.data.view !== view) await h.p.tab(click(view, 'view')); await h.p.open(click(kind === 'GATEWAY' ? 'box-a' : kind === 'SENSOR' ? 'sensor-a' : 'change-a')) }
async function start(h, action) { await h.p.start(click(action, 'action')); h.p.input(input('reason', '现场核对后登记')) }
function pick(p, kind, index = 0) { p.picker(click(kind, 'kind')); const event = { currentTarget: { dataset: { ticket: p.data.pickerTicket, index } } }; p.choosePicker(event); p.confirmPicker(event) }
async function deploy(h) { await open(h); await start(h, 'DEPLOY'); pick(h.p, 'station'); pick(h.p, 'target') }
async function wait(check) { for (let i = 0; i < 100 && !check(); i++) await Promise.resolve(); assert(check()) }

test('注册入口、原生时间组件和独立权限，保持当前作业及生产队列', async () => {
  const h = scene(); await h.p.reload(); await open(h); assert.equal(h.p.data.selected.placeLabel, '青禾基地 / 0034 / 原塘'); assert.equal(h.p.data.selected.syncLabel, '等待设备同步'); assert.equal(h.p.data.selected.controlLabel, '控制关系已暂停'); h.unchanged()
  const app = require('../miniprogram/app.json'); assert.equal(app.pages.filter(route => route === 'pages/equipment/index').length, 1)
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/equipment/index.wxml'), 'utf8'); assert.match(wxml, /<record-time/); assert.match(wxml, /目标盒所属塘/)
})
test('capability关闭或无权限不读设备、不发送写操作', async () => {
  for (const h of [scene(null, []), scene(null, permissions, false)]) { await h.p.reload(); await h.p.submit(); assert.equal(h.p.data.available, false); assert.equal(h.requests.length, 1); h.unchanged() }
})
test('只读查看本次登记指标，无动作权限不显示登记动作', async () => {
  const h = scene(null, ['collection.read']); await h.p.reload(); await open(h, 'SENSOR'); assert.deepEqual(Array.from(h.p.data.outputs, row => row.label), ['水温', '溶解氧']); assert.equal(h.p.data.actionButtons.length, 0); await start(h, 'TRANSFER'); await h.p.submit(); assert(!h.requests.some(r => r.method === 'POST'))
})
test('整盒同公司跨基地用稳定塘ID、源CAS、实际时间和原因，不提交station或当前作业', async () => {
  const h = scene(); await h.p.reload(); await deploy(h); await h.p.timeChange({ detail: { value: '2026-10-19T08:00:00+08:00' } }); pick(h.p, 'station'); pick(h.p, 'target'); await h.p.submit()
  const sent = h.requests.find(r => r.method === 'POST'); assert.equal(sent.path, '/collection/gateways/box-a/deployment-moves'); assert.equal(sent.body.target_unit_id, 'pond-b'); assert.equal(sent.body.occurred_at, '2026-10-19T08:00:00+08:00'); assert.deepEqual(sent.body.expected, expected); assert(!('station_id' in sent.body)); assert.equal(h.p.data.receipt.businessLabel, '已登记'); assert.equal(h.p.data.receipt.states[0].syncLabel, '等待设备同步'); h.unchanged()
})
test('选目标塘：按数字排，输入名字找不把面积算进去，点“确定”的就是标出来的那口', async () => {
  const many = [30, 2, 23, 12, ...Array.from({ length: 12 }, (_, i) => 40 + i)].map(n => ({ ...units[0], unit_id: 'pond-' + n, code: '', name: n + '号塘', area_value: n === 23 ? '12.300' : '18.000' }))
  const h = scene(route => route.startsWith('/collection/options?') && route.includes('source_id') ? { kind: 'DEPLOY', source_id: 'box-a', expected, source: gateway, units: many, gateways } : undefined)
  await h.p.reload(); await open(h); await start(h, 'DEPLOY'); pick(h.p, 'station'); h.p.picker(click('target', 'kind'))
  const names = () => h.p.data.pickerShown.map(row => row.label.split(' / ')[1]), dataset = { ticket: h.p.data.pickerTicket }
  assert.deepEqual(names().slice(0, 4), ['2号塘', '12号塘', '23号塘', '30号塘'])
  h.p.findPicker({ currentTarget: { dataset }, detail: { value: '12' } }); assert.deepEqual(names(), ['12号塘'])
  h.p.confirmPicker({ currentTarget: { dataset } }); assert.equal(h.p.data.form.targetId, 'pond-12'); h.unchanged()
})
test('实物注册只交已选配置证据，不伪造UUID或通道，不自动注册', async () => {
  const h = scene(); await h.p.reload(); await open(h); await start(h, 'REGISTER'); assert.equal(h.requests.filter(r => r.method === 'POST').length, 0); await h.p.submit(); assert.match(h.p.data.error, /探头/); pick(h.p, 'candidate'); await h.p.submit()
  const body = h.requests.find(r => r.method === 'POST').body; assert.equal(body.gateway_id, 'box-a'); assert.equal(body.config_revision, 5); assert.equal(body.technical_asset_id, 'legacy-asset'); assert(!('physical_asset_id' in body)); assert(!('channels' in body)); assert(!('confirmed' in body))
})
test('换盒整支探头提交源目标配置与三资源CAS，目标塘由盒继承', async () => {
  const h = scene(); await h.p.reload(); await open(h, 'SENSOR'); await start(h, 'TRANSFER'); pick(h.p, 'target'); pick(h.p, 'bus'); h.p.input(input('address', '9')); await h.p.submit()
  const body = h.requests.find(r => r.method === 'POST').body; assert.equal(body.target_gateway_id, 'box-b'); assert.equal(body.source_config_revision, 5); assert.equal(body.target_config_revision, 8); assert.equal(body.target_bus_id, 'rs485-1'); assert.equal(body.target_modbus_address, 9); assert.deepEqual(body.expected, [...sensor.expected, { kind: 'GATEWAY', id: 'box-b', version: 7 }]); assert(!('target_unit_id' in body)); assert(!('channel_ids' in body)); h.unchanged()
})
test('地址冲突由后端拒绝，前端先拒范围外地址，未选总线不可提交', async () => {
  const h = scene(); await h.p.reload(); await open(h, 'SENSOR'); await start(h, 'TRANSFER'); pick(h.p, 'target'); h.p.input(input('address', '248')); await h.p.submit(); assert(!h.requests.some(r => r.method === 'POST')); pick(h.p, 'bus'); h.p.input(input('address', '0')); await h.p.submit(); assert(!h.requests.some(r => r.method === 'POST'))
})
test('更正与撤销复核使用准确变更ID，复核不重复提交原移动', async () => {
  for (const action of ['CORRECT', 'VOID', 'REVIEW']) {
    const h = scene(); await h.p.reload(); await open(h, 'CHANGES'); await start(h, action); if (action === 'CORRECT') { pick(h.p, 'station'); pick(h.p, 'target') } await h.p.submit()
    const sent = h.requests.find(r => r.method === 'POST'); assert.equal(sent.path, '/collection/changes/change-a/' + ({ CORRECT: 'corrections', VOID: 'voids', REVIEW: 'reviews' })[action]); assert.deepEqual(sent.body.expected, expected); if (action === 'REVIEW') assert.equal(sent.body.decision, 'VERIFIED'); if (action !== 'CORRECT') assert(!('target_unit_id' in sent.body)); h.unchanged()
  }
})
test('控制重新确认仅回传服务端snapshot，登记不冒充设备停机或现场执行', async () => {
  const h = scene(); await h.p.reload(); await open(h); await start(h, 'CONTROL_RECONFIRM'); await h.p.submit(); const body = h.requests.find(r => r.method === 'POST').body; assert.equal(body.generation, 3); assert.equal(body.deployment_version, 2); assert.equal(body.unit_id, 'pond-a'); assert.equal(body.equipment_set_hash, 'a'.repeat(64)); assert(!('execute' in body)); h.unchanged()
})
test('未知保存冻结同命令，重进只GET，确认先读收据且不重复POST', async () => {
  let attempts = 0; const h = scene((route, method) => { if (method === 'POST') { attempts++; throw offline() } if (route.startsWith('/sync/receipts/')) return receipt }); await h.p.reload(); await deploy(h); await h.p.submit(); assert.equal(h.p.data.pending, true); const command = h.f.session.load('collection-command-v1', null); assert.equal(command.attempted, true); await h.p.reload(); assert.equal(attempts, 1); await h.p.retry(); assert.equal(attempts, 1); assert.equal(h.p.data.pending, false); h.unchanged()
})
test('收据404仅显式重放原冻结body，双击不会另造命令', async () => {
  let attempts = 0; const held = deferred(), h = scene((route, method) => { if (method === 'POST') return ++attempts === 1 ? Promise.reject(offline()) : held.promise; if (route.startsWith('/sync/receipts/')) throw failure('RESOURCE_NOT_FOUND', 404) }); await h.p.reload(); await deploy(h); await h.p.submit(); const retry = h.p.retry(), duplicate = h.p.retry(); await wait(() => attempts === 2); held.resolve(receipt); await Promise.all([retry, duplicate]); const posts = h.requests.filter(r => r.method === 'POST'); assert.equal(posts.length, 2); assert.deepEqual(posts[0].body, posts[1].body)
})
test('409停止并保留输入，不用新版本偷偷重发旧草稿', async () => {
  const h = scene((_, method) => method === 'POST' ? Promise.reject(failure('VERSION_CONFLICT', 409)) : undefined); await h.p.reload(); await deploy(h); await h.p.submit(); assert.equal(h.p.data.pending, false); assert.equal(h.p.data.optionsReady, false); assert.equal(h.p.data.form.reason, '现场核对后登记'); assert.match(h.p.data.error, /重新读取/); await h.p.submit(); assert.equal(h.requests.filter(r => r.method === 'POST').length, 1)
})
test('公司切换而页面未reload也不能使用旧选择发新公司请求', async () => {
  const h = scene(); await h.p.reload(); await deploy(h); h.f.session.select({}, { organization_id: 'company-b' }); await h.p.submit(); await h.p.open(click('box-a')); assert(!h.requests.some(r => r.method === 'POST')); assert.equal(h.f.session.load('collection-command-v1', null), null)
})
test('迟到目录与options不覆盖新公司/新操作，隐藏卸载停止回写', async () => {
  const slow = deferred(), h = scene(route => route.startsWith('/collection/options?') ? slow.promise : undefined); await h.p.reload(); await open(h); const startPromise = start(h, 'DEPLOY'); await wait(() => h.requests.some(r => r.path.startsWith('/collection/options?'))); h.p.onHide(); slow.resolve({ kind: 'DEPLOY', source_id: 'box-a', source: gateway, expected, units, gateways }); await startPromise; assert.equal(h.p.data.optionsReady, false); assert.equal(h.p.data.loading, true); await h.p.onShow(); assert.equal(h.p.data.loading, false)
})
test('选项旧picker及源目标撤权不能落新值或发POST', async () => {
  const h = scene(); await h.p.reload(); await open(h); await start(h, 'DEPLOY'); h.p.picker(click('station', 'kind')); const old = { currentTarget: { dataset: { ticket: h.p.data.pickerTicket, index: 0 } } }; h.p.optionSequence++; h.p.confirmPicker(old); assert.equal(h.p.data.form.stationId, ''); h.respond(() => { throw failure() }); await h.p.loadOptions(); assert.equal(h.p.data.available, false); assert.equal(h.p.data.selected, null); await h.p.submit(); assert(!h.requests.some(r => r.method === 'POST'))
})
test('实际时间只用源基地zone，历史跨日，缺zone明确UTC，坏时间待核对', async () => {
  const h = scene(); await h.p.reload(); await open(h); await start(h, 'DEPLOY'); assert.equal(h.p.data.timeZone, 'Asia/Shanghai'); await h.p.cancelForm(); await open(h, 'CHANGES'); assert.equal(h.p.data.selected.occurredLabel, '2026-10-19 07:30 北京时间'); const missing = scene(route => route.startsWith('/collection/changes?') ? { items: [{ ...change, business_timezone: '' }], has_more: false } : undefined); await missing.p.reload(); await missing.p.tab(click('CHANGES', 'view')); assert.match(shown(missing.p)[0].occurredLabel, /23:30 协调世界时/)
})
test('网络未知的迟到成功不清新公司pending，页面不自动补发安全动作', async () => {
  const held = deferred(), h = scene((_, method) => method === 'POST' ? held.promise : undefined); await h.p.reload(); await deploy(h); const saving = h.p.submit(); await wait(() => h.requests.some(r => r.method === 'POST')); h.f.session.select({}, { organization_id: 'company-b' }); await h.p.reload(); h.p.setData({ notice: '新公司自己的信息' }); held.resolve(receipt); await saving; assert.equal(h.p.data.notice, '新公司自己的信息'); assert.equal(h.f.session.load('collection-command-v1', null), null); assert.equal(h.requests.filter(r => r.method === 'POST').length, 1)
})
test('八种action-only全部只走最小options，静态回执不偷读设备或历史', async () => {
  for (const action of ['REGISTER', 'DEPLOY', 'TRANSFER', 'CORRECT', 'VOID', 'REVIEW', 'CONTROL_PAUSE', 'CONTROL_RECONFIRM']) {
    const permission = { REGISTER: 'register', DEPLOY: 'deploy', TRANSFER: 'transfer', CORRECT: 'correct', VOID: 'void', REVIEW: 'review', CONTROL_PAUSE: 'control_pause', CONTROL_RECONFIRM: 'control_reconfirm' }[action]
    const h = scene(null, ['collection.' + permission]); await h.p.reload(); assert.equal(h.p.data.canRead, false); assert.equal(h.p.data.sourceAction, action); await h.p.open(click(shown(h.p)[0].rowId)); await start(h, action)
    if (action === 'REGISTER') pick(h.p, 'candidate')
    if (action === 'DEPLOY' || action === 'CORRECT') { pick(h.p, 'station'); pick(h.p, 'target') }
    if (action === 'TRANSFER') { pick(h.p, 'target'); pick(h.p, 'bus'); h.p.input(input('address', '7')) }
    await h.p.submit(); assert.equal(h.p.data.pending, false); assert(h.p.data.receipt, action + ': ' + h.p.data.error)
    assert(!h.requests.some(row => row.method === 'GET' && /\/collection\/(equipment|changes)/.test(row.path))); h.unchanged()
  }
})
test('动作only unknown重进不自动POST，原命令只查自己的收据', async () => {
  let posts = 0; const h = scene((route, method) => { if (method === 'POST') { posts++; throw offline() } if (route.startsWith('/sync/receipts/')) return receipt }, ['collection.deploy']); await h.p.reload(); await h.p.open(click('box-a')); await start(h, 'DEPLOY'); pick(h.p, 'station'); pick(h.p, 'target'); await h.p.submit(); await h.p.reload(); assert.equal(posts, 1); await h.p.retry(); assert.equal(posts, 1); assert(!h.requests.some(row => /\/collection\/(equipment|changes)/.test(row.path))); h.unchanged()
})
test('控制回投快照取本次options，不用详情旧generation', async () => {
  const h = scene(route => route.startsWith('/collection/options?') ? { kind: 'CONTROL_RECONFIRM', source_id: 'box-a', expected, units: [], gateways: [], source: { ...gateway, control: { ...gateway.control, confirmation_snapshot: { ...gateway.control.confirmation_snapshot, generation: 9 } } } } : undefined); await h.p.reload(); await open(h); await start(h, 'CONTROL_RECONFIRM'); await h.p.submit(); assert.equal(h.requests.find(row => row.method === 'POST').body.generation, 9)
})
test('坏原命令记录fail closed，不自动遗忘未知请求再造移动', async () => {
  const h = scene(); h.f.session.save('collection-command-v1', { invalid: true }); await h.p.reload(); assert.equal(h.p.data.pending, true); assert.equal(h.p.data.canRetry, false); assert.match(h.p.data.notice, /无法校验/); await h.p.open(click('box-a')); await h.p.submit(); assert(!h.requests.some(row => row.method === 'POST'))
})
test('更正过去换盒保原源配置与旧目标CAS，完整选新盒及新地址', async () => {
  const oldExpected = [...sensor.expected, { kind: 'GATEWAY', id: 'old-target', version: 6 }], original = { ...change, change_kind: 'TRANSFER', source_id: 'sensor-a', expected: oldExpected }
  const h = scene(route => route.startsWith('/collection/changes?') ? { items: [original], has_more: false } : route === '/collection/changes/change-a' ? original : route.startsWith('/collection/options?') ? { kind: 'CORRECT', source_id: 'sensor-a', expected: oldExpected, source: { ...sensor, gateway_id: 'box-a', config_revision: 3 }, change: original, units: [], gateways } : undefined)
  await h.p.reload(); await open(h, 'CHANGES'); await start(h, 'CORRECT'); assert.equal(h.p.data.showTransfer, true); pick(h.p, 'target'); pick(h.p, 'bus'); h.p.input(input('address', '12')); await h.p.submit(); const body = h.requests.find(row => row.method === 'POST').body
  assert.equal(body.source_config_revision, 3); assert.equal(body.target_config_revision, 8); assert.equal(body.target_modbus_address, 12); assert.deepEqual(body.expected, [...oldExpected, { kind: 'GATEWAY', id: 'box-b', version: 7 }]); assert(!('physical_asset_id' in body))
})
test('超8资源的options拒绝，保持合同上限而不删CAS凑数', async () => {
  const h = scene(route => route.startsWith('/collection/options?') ? { kind: 'DEPLOY', source_id: 'box-a', source: gateway, expected: Array.from({ length: 9 }, (_, i) => ({ kind: 'GATEWAY', id: 'box-' + i, version: 1 })), units, gateways } : undefined); await h.p.reload(); await open(h); await start(h, 'DEPLOY'); assert.equal(h.p.data.optionsReady, false); assert.match(h.p.data.error, /完整读取/); await h.p.submit(); assert(!h.requests.some(row => row.method === 'POST'))
})
test('取消正在读取的表单会结算loading，迟到options不恢复旧表单', async () => {
  const held = deferred(), h = scene(route => route.startsWith('/collection/options?') ? held.promise : undefined); await h.p.reload(); await open(h); const reading = start(h, 'DEPLOY'); await wait(() => h.requests.some(row => row.path.startsWith('/collection/options?'))); h.p.cancelForm(); assert.equal(h.p.data.loading, false); held.resolve({ kind: 'DEPLOY', source_id: 'box-a', source: gateway, expected, units, gateways }); await reading; assert.equal(h.p.data.operation, ''); assert.equal(h.p.data.optionsReady, false); assert.equal(h.p.data.loading, false)
})
test('点开详情从头看、表单滚到眼前，都等真实setData回调，迟到/隐藏/换公司不滚动', async () => {
  const callbacks = [], scrolls = [], h = scene(); const set = h.p.setData; h.p.setData = (data, callback) => { set(data); if (callback) callbacks.push(callback) }
  // 原生API仅记录调用，不进行界面操作。
  const filename = path.join(__dirname, '../miniprogram/pages/equipment/index.js'), vm = require('node:vm'); let p
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: value => { p = value }, wx: { pageScrollTo: value => scrolls.push(value) }, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  p.data = structuredClone(p.data); p.setData = (data, callback) => { Object.assign(p.data, data); if (callback) callbacks.push(callback) }; p.onLoad({}); await p.reload(); await p.open(click('box-a')); assert.equal(scrolls.length, 0); callbacks.splice(0).forEach(fn => fn()); assert.equal(scrolls[0].scrollTop, 0); assert.equal(p.data.detailOpen, true); await p.start(click('DEPLOY', 'action')); p.onHide(); callbacks.splice(0).forEach(fn => fn()); assert.equal(scrolls.length, 1)
})
test('写回执逐盒保留不同配置/控制状态，不用单个APPLIED覆盖另一盒待同步', async () => {
  const mixed = { ...receipt, resources: [...receipt.resources, { kind: 'GATEWAY', id: 'box-b', version: 8 }, { kind: 'SENSOR', id: 'sensor-a', version: 5 }], technical_sync: { 'box-a': { status: 'WAITING_DEVICE' }, 'box-b': { status: 'APPLIED' } }, control: { 'box-a': { state: 'PAUSED' }, 'box-b': { state: 'RECONFIRMED' } } }
  const h = scene((_, method) => method === 'POST' ? mixed : undefined); await h.p.reload(); await open(h, 'SENSOR'); await start(h, 'TRANSFER'); pick(h.p, 'target'); pick(h.p, 'bus'); h.p.input(input('address', '9')); await h.p.submit(); assert.equal(h.p.data.receipt.states.length, 2); assert.equal(h.p.data.receipt.states[0].syncLabel, '等待设备同步'); assert.equal(h.p.data.receipt.states[1].syncLabel, '设备已应用'); assert.equal(h.p.data.receipt.states[0].controlLabel, '控制关系已暂停'); assert.equal(h.p.data.receipt.states[1].controlLabel, '控制关系已确认')
})
test('缺盒状态或响应混入其他盒不能当已保存，保原命令核查', async () => {
  const h = scene((_, method) => method === 'POST' ? { ...receipt, technical_sync: { 'foreign-box': { status: 'APPLIED' } } } : undefined); await h.p.reload(); await deploy(h); await h.p.submit(); assert.equal(h.p.data.pending, true); assert.equal(h.p.data.receipt, null); assert.match(h.p.data.error, /尚未确认/)
})
test('换盒回执遗漏目标资源即使源状态完整也不能当成功', async () => {
  const h = scene((_, method) => method === 'POST' ? receipt : undefined); await h.p.reload(); await open(h, 'SENSOR'); await start(h, 'TRANSFER'); pick(h.p, 'target'); pick(h.p, 'bus'); h.p.input(input('address', '9')); await h.p.submit(); assert.equal(h.p.data.pending, true); assert.equal(h.p.data.receipt, null); assert.match(h.p.data.error, /尚未确认/)
})

const configuredCandidates = [
  { technical_asset_id: 'target-existing', name: '现场目标探头', bus_id: 'rs485-1', modbus_address: 19, channel_count: 2, physical_asset_id: null, registration_state: 'NEW', expected: [] },
  { technical_asset_id: 'foreign-existing', name: '别人已登记的探头', bus_id: 'rs485-1', modbus_address: 20, channel_count: 2, physical_asset_id: 'other-sensor', registration_state: 'ASSIGNED', expected: [] }
]
function existingScene(custom, source = sensor, original) {
  return scene((route, method, body) => {
    const value = custom ? custom(route, method, body) : undefined; if (value !== undefined) return value
    if (original && route.startsWith('/collection/changes?')) return { items: [original], has_more: false }
    if (original && route === '/collection/changes/change-a') return original
    if (route.startsWith('/collection/options?') && new URL('https://test.invalid' + route).searchParams.get('source_id')) return { kind: original ? 'CORRECT' : 'TRANSFER', source_id: 'sensor-a', expected: original ? original.expected : sensor.expected, source: { ...source, config_revision: 5 }, change: original, gateways: [{ ...gateways[0], registration_candidates: structuredClone(configuredCandidates) }], units: [] }
  })
}
async function existingTransfer(h) { await h.p.reload(); await open(h, 'SENSOR'); await start(h, 'TRANSFER'); pick(h.p, 'target'); h.p.targetMode(click('EXISTING', 'mode')); pick(h.p, 'targetCandidate') }
test('目标已配必须明确选这支，地址只读，完整ref随原命令提交且不自动匹配', async () => {
  const h = existingScene(); await h.p.reload(); await open(h, 'SENSOR'); await start(h, 'TRANSFER'); pick(h.p, 'target'); assert.equal(h.p.data.form.targetCandidate, ''); h.p.targetMode(click('EXISTING', 'mode')); await h.p.submit(); assert(!h.requests.some(row => row.method === 'POST')); h.p.picker(click('targetCandidate', 'kind')); assert.equal(h.p.data.pickerRows.length, 1); assert.equal(h.p.data.pickerRows[0].value, 'target-existing'); h.p.confirmPicker({ currentTarget: { dataset: { ticket: h.p.data.pickerTicket } } }); h.p.input(input('address', '7')); assert.equal(h.p.data.form.address, '19'); h.p.picker(click('bus', 'kind')); assert.equal(h.p.data.pickerOpen, false); await h.p.submit(); const body = h.requests.find(row => row.method === 'POST').body; assert.equal(body.target_technical_asset_id, 'target-existing'); assert.equal(body.target_bus_id, 'rs485-1'); assert.equal(body.target_modbus_address, 19); h.unchanged()
})
test('退回新配置或换目标盒清除原技术ref，不夹带已配身份', async () => {
  const h = existingScene(); await existingTransfer(h); h.p.targetMode(click('NEW', 'mode')); pick(h.p, 'bus'); h.p.input(input('address', '6')); await h.p.submit(); assert(!('target_technical_asset_id' in h.requests.find(row => row.method === 'POST').body))
})
test('目标已配unknown只显式重放同一ref/body，不因重读候选另发命令', async () => {
  let posts = 0; const h = existingScene((route, method) => { if (method === 'POST' && ++posts === 1) throw failure('NETWORK', 0); if (route.startsWith('/sync/receipts/')) throw failure('RESOURCE_NOT_FOUND', 404) }); await existingTransfer(h); await h.p.submit(); await h.p.retry(); const sent = h.requests.filter(row => row.method === 'POST'); assert.equal(sent.length, 2); assert.deepEqual(sent[0].body, sent[1].body); assert.equal(sent[1].body.target_technical_asset_id, 'target-existing')
})
test('已配目标更正从fresh options保留原ref和实际接线，纯时间改动不重造配置', async () => {
  const original = { ...change, source_id: 'sensor-a', change_kind: 'TRANSFER', expected: [...sensor.expected, { kind: 'GATEWAY', id: 'box-b', version: 7 }], target_gateway_id: 'box-b', target_technical_asset_id: 'target-existing' }, h = existingScene(null, sensor, original); await h.p.reload(); await open(h, 'CHANGES'); await start(h, 'CORRECT'); assert.equal(h.p.data.form.targetMode, 'EXISTING'); await h.p.timeChange({ detail: { value: '2026-10-19T08:00:00+08:00' } }); assert.equal(h.p.data.form.targetCandidate, 'target-existing'); await h.p.submit(); const sent = h.requests.find(row => row.method === 'POST'); assert.match(sent.path, /corrections$/); assert.equal(sent.body.target_technical_asset_id, 'target-existing'); assert.equal(sent.body.target_modbus_address, 19)
})
test('恢复已撤销登记明确使用原实物UUID和候选双CAS，成功不要求新增UUID', async () => {
  const candidate = { ...configuredCandidates[0], technical_asset_id: 'legacy-asset', registration_state: 'RESTORABLE', physical_asset_id: 'original-sensor', expected: [...expected, { kind: 'SENSOR', id: 'original-sensor', version: 6 }] }, h = scene(route => route.startsWith('/collection/options?') ? { kind: 'REGISTER', source_id: 'box-a', expected, source: { ...gateway, config_revision: 5, registration_candidates: [candidate, { ...candidate, technical_asset_id: 'occupied', registration_state: 'ASSIGNED' }] }, gateways: [], units: [] } : undefined); await h.p.reload(); await open(h); await start(h, 'REGISTER'); h.p.picker(click('candidate', 'kind')); assert.equal(h.p.data.pickerRows.length, 1); assert.match(h.p.data.pickerRows[0].label, /恢复原实物/); h.p.confirmPicker({ currentTarget: { dataset: { ticket: h.p.data.pickerTicket } } }); await h.p.submit(); const body = h.requests.find(row => row.method === 'POST').body; assert.equal(body.physical_asset_id, 'original-sensor'); assert.deepEqual(body.expected, candidate.expected); assert.equal(h.p.data.pending, false); assert.equal(h.p.data.receipt.businessLabel, '已登记')
})
test('候选CAS与当前源冲突不能拼接旧版本提交', async () => {
  const h = existingScene(undefined, sensor); await existingTransfer(h); h.p.options.gateways[0].registration_candidates[0].expected = [{ kind: 'GATEWAY', id: 'box-a', version: 99 }]; await h.p.submit(); assert(!h.requests.some(row => row.method === 'POST')); assert.match(h.p.data.error, /版本已变化/)
})


test('128字符技术ref和点冒号总线不走UUID语法，非法slash排除，提交原值', async () => {
  const technical = 'probe.a:1' + ':'.repeat(119), bus = 'rs485:1.' + 'b'.repeat(120), candidate = { ...configuredCandidates[0], technical_asset_id: technical, bus_id: bus }, h = existingScene(route => route.startsWith('/collection/options?') ? { kind: 'TRANSFER', source_id: 'sensor-a', expected: sensor.expected, source: { ...sensor, config_revision: 5 }, units: [], gateways: [{ ...gateways[0], buses: [{ bus_id: bus }], registration_candidates: [candidate, { ...candidate, technical_asset_id: 'probe/invalid' }] }] } : undefined); assert.equal(technical.length, 128); assert.equal(bus.length, 128); await h.p.reload(); await open(h, 'SENSOR'); await start(h, 'TRANSFER'); pick(h.p, 'target'); h.p.targetMode(click('EXISTING', 'mode')); h.p.picker(click('targetCandidate', 'kind')); assert.equal(h.p.data.pickerRows.length, 1); h.p.confirmPicker({ currentTarget: { dataset: { ticket: h.p.data.pickerTicket } } }); await h.p.submit(); const sent = h.requests.find(row => row.method === 'POST'); assert(sent, h.p.data.error); const body = sent.body; assert.equal(body.target_technical_asset_id, technical); assert.equal(body.target_bus_id, bus)
})
test('REGISTER保留合法probe.a:1技术ref，不按UUID误滤或自动合并实物', async () => {
  const candidate = { ...configuredCandidates[0], technical_asset_id: 'probe.a:1', bus_id: 'rs485:1' }, h = scene(route => route.startsWith('/collection/options?') ? { kind: 'REGISTER', source_id: 'box-a', expected, source: { ...gateway, config_revision: 5, registration_candidates: [candidate, { ...candidate, technical_asset_id: 'probe/invalid' }] }, gateways: [], units: [] } : undefined); await h.p.reload(); await open(h); await start(h, 'REGISTER'); h.p.picker(click('candidate', 'kind')); assert.equal(h.p.data.pickerRows.length, 1); h.p.confirmPicker({ currentTarget: { dataset: { ticket: h.p.data.pickerTicket } } }); await h.p.submit(); const body = h.requests.find(row => row.method === 'POST').body; assert.equal(body.technical_asset_id, 'probe.a:1'); assert(!('physical_asset_id' in body))
})

for (const stage of ['reload', 'more', 'open', 'options', 'retry', 'write']) test(stage + '真实API 401已logout仍清当前读副本和锁，保原公司队列及原command', async () => {
  let reject = false
  const h = scene((route, method) => {
    const target = stage === 'reload' ? route === '/bootstrap' : stage === 'more' ? route.startsWith('/collection/changes?') : stage === 'open' ? route === '/collection/equipment/gateways/box-a' : stage === 'options' ? route.startsWith('/collection/options?') : stage === 'write' ? method === 'POST' : route.startsWith('/sync/receipts/')
    if (reject && target) throw failure('AUTH_REQUIRED', 401)
    if (stage === 'retry' && method === 'POST') throw offline()
  })
  await h.p.reload(); await open(h)
  if (stage === 'retry') { await start(h, 'DEPLOY'); pick(h.p, 'station'); pick(h.p, 'target'); await h.p.submit(); assert.equal(h.p.data.pending, true) }
  if (stage === 'write') { await start(h, 'DEPLOY'); pick(h.p, 'station'); pick(h.p, 'target') }
  const queueKey = 'farm:page-user:company-a:queue:v1', commandKey = 'farm:page-user:company-a:collection-command-v1', queue = JSON.stringify(h.stored.get(queueKey)), command = JSON.stringify(h.stored.get(commandKey)); reject = true
  if (stage === 'reload') await h.p.reload()
  else if (stage === 'more') { h.p.leaveDetail(); await h.p.tab(click('CHANGES', 'view')) }
  else if (stage === 'open') await h.p.open(click('box-a'))
  else if (stage === 'options') await h.p.start(click('DEPLOY', 'action'))
  else if (stage === 'write') await h.p.submit()
  else await h.p.retry()
  assert.equal(h.f.session.snapshot().userId, ''); assert.equal(h.p.data.available, false); assert.equal(h.p.data.canRead, false); assert.equal(rows(h.p).length, 0); assert.equal(shown(h.p).length, 0); assert.equal(h.p.data.detailOpen, false); assert.equal(h.p.data.selected, null); assert.equal(Object.keys(h.p.data.permissions).length, 0); assert.equal(h.p.data.loading, false); assert.equal(h.p.data.detailLoading, false); assert.equal(h.p.data.saving, false); assert.equal(h.p.data.canRetry, false); assert.equal(JSON.stringify(h.stored.get(queueKey)), queue); if (stage === 'write') { assert.equal(h.stored.get(commandKey).attempted, true); assert.equal(h.p.data.pending, true) } else assert.equal(JSON.stringify(h.stored.get(commandKey)), command)
})
for (const next of ['company', 'login', 'sequence', 'hidden']) test('迟到options401不清新' + next + '上下文或显示旧设备', async () => {
  const late = deferred(); let pending = false; const h = scene(route => pending && route.startsWith('/collection/options?') ? late.promise : undefined); await h.p.reload(); await open(h); pending = true; const operation = h.p.start(click('DEPLOY', 'action')); await wait(() => h.p.data.loading)
  pending = false
  if (next === 'company') h.f.session.select({}, { organization_id: 'company-b', name: '测试公司B' })
  if (next === 'login') { h.f.session.login({ user: { user_id: 'page-user' }, access_token: 'new-token' }); h.f.session.select({}, { organization_id: 'company-a', name: '测试公司A' }) }
  if (next === 'hidden') h.p.onHide()
  else await h.p.reload()
  const sequence = h.p.sequence, available = h.p.data.available, count = rows(h.p).length; late.reject(failure('AUTH_REQUIRED', 401)); await operation
  assert.equal(h.p.sequence, sequence); assert.equal(h.p.data.available, available); assert.equal(rows(h.p).length, count); assert.equal(h.f.session.snapshot().userId, next === 'sequence' || next === 'hidden' ? '' : 'page-user')
})

const timelineDiscrepancy = { state: 'NEEDS_REVIEW', reason_codes: ['COLLECTION_SOURCE_TIMELINE_CONFLICT'], change_ids: ['change-a'] }
const disputedSensor = { ...sensor, discrepancy: timelineDiscrepancy, current_deployment: null, current_installation: { gateway_id: 'box-a', resolution_state: 'UNPROVEN' }, control: { state: 'PAUSED' } }
test('来源冲突显示待核且不猜塘，用户才读取相关记录，使用既有更正入口', async () => {
  const h = scene(route => route === '/collection/equipment/sensors/sensor-a' ? disputedSensor : route === '/collection/changes/change-a' ? { ...change, discrepancy: timelineDiscrepancy } : undefined); await h.p.reload(); await open(h, 'SENSOR'); assert.equal(h.p.data.discrepancyReview, true); assert.equal(h.p.data.selected.placeLabel, '归属待核对'); assert.equal(h.p.data.selected.controlLabel, '控制关系已暂停'); assert(!h.requests.some(row => row.path === '/collection/changes/change-a')); await h.p.open(click('change-a', 'change')); assert.equal(h.p.data.selected.change_id, 'change-a'); assert(h.p.data.actionButtons.some(row => row.key === 'CORRECT')); assert(!h.requests.some(row => row.method === 'POST'))
})
test('read只看关联记录，action-only只通过options见待核且不读历史', async () => {
  const h = scene(route => route === '/collection/equipment/sensors/sensor-a' ? disputedSensor : undefined, ['collection.read']); await h.p.reload(); await open(h, 'SENSOR'); assert.match(h.p.data.relatedChanges[0].label, /查看关联记录/); assert(!h.p.data.actionButtons.some(row => row.key === 'CORRECT'))
  const action = scene(route => route.startsWith('/collection/options?') && new URL('https://test.invalid' + route).searchParams.get('source_id') ? { kind: 'TRANSFER', source_id: 'sensor-a', expected: sensor.expected, source: { ...disputedSensor, config_revision: 5 }, gateways, units: [] } : undefined, ['collection.transfer']); await action.p.reload(); await action.p.open(click('sensor-a')); await start(action, 'TRANSFER'); assert.equal(action.p.data.discrepancyReview, true); assert.equal(action.p.data.relatedChanges.length, 0); await action.p.open(click('change-a', 'change')); assert(!action.requests.some(row => /\/collection\/(equipment|changes)/.test(row.path)))
})
test('旧来源关联记录迟到不污染新公司，禁止任意外部change id读取', async () => {
  const late = deferred(), h = scene(route => route === '/collection/equipment/sensors/sensor-a' ? disputedSensor : route === '/collection/changes/change-a' ? late.promise : undefined); await h.p.reload(); await open(h, 'SENSOR'); await h.p.open(click('foreign', 'change')); assert(!h.requests.some(row => row.path.includes('/changes/foreign'))); const read = h.p.open(click('change-a', 'change')); h.f.session.select({}, { organization_id: 'company-b', name: '测试公司B' }); await h.p.reload(); late.resolve({ ...change, discrepancy: timelineDiscrepancy }); await read; assert.equal(h.p.data.selected, null); assert.equal(h.p.data.discrepancyReview, false); assert(!h.requests.some(row => row.method === 'POST'))
})

const pendingRow = { event_id: 'event-a', observed_at: '2026-10-18T23:30:00Z', received_at: '2026-10-18T23:30:01Z', gateway_id: 'box-a', physical_asset_id: 'sensor-a', channel_id: 'channel.temp:1', metric_code: 41201, metric_name: '水温', unit: '℃', value_text: '7.23', source_type: 'DEVICE', data_truth: 'RAW', quality_flags: { quality: 'GOOD', calibration_state: 'UNVERIFIED', control_eligible: false }, resolution_state: 'UNPROVEN', collection_reason: 'COLLECTION_SOURCE_TIMELINE_CONFLICT', related_change_ids: ['change-a'], read_only: true }
const pendingPageResult = { items: [pendingRow], has_more: false, next_cursor: null, time_from: '2026-10-12T00:00:00+00:00', time_to: '2026-10-19T00:00:00+00:00' }
function pendingScene(custom, codes = [...permissions, 'iot.telemetry.read']) { return scene((route, method, body) => route.includes('/pending-readings') ? custom ? custom(route, method, body) : pendingPageResult : undefined, codes) }
test('待核读数双权且必须显式查看，不进入塘生产、保原值和源基地时区', async () => {
  for (const codes of [permissions, ['iot.telemetry.read', 'collection.transfer']]) { const h = pendingScene(null, codes); await h.p.reload(); if (h.p.data.canRead) await open(h, 'SENSOR'); else await h.p.open(click('sensor-a')); await h.p.readPending(); assert(!h.requests.some(row => row.path.includes('/pending-readings'))); assert.equal(h.p.data.canPendingReadings, false) }
  const h = pendingScene(); await h.p.reload(); await open(h, 'SENSOR'); assert(!h.requests.some(row => row.path.includes('/pending-readings'))); await h.p.readPending(); assert.equal(h.p.data.readingsRows[0].value_text, '7.23'); assert.equal(h.p.data.readingsRows[0].valueLabel, '7.23℃'); assert.equal(h.p.data.readingsRows[0].observedLabel, '2026-10-19 07:30 北京时间'); assert.equal(h.p.data.readingsRows[0].read_only, true); assert(!h.requests.some(row => row.method === 'POST')); h.unchanged()
})
test('待核翻页固定使用服务端UTC窗，改窗不自动GET，超过31天先拒绝', async () => {
  const h = pendingScene(route => ({ ...pendingPageResult, items: [{ ...pendingRow, event_id: route.includes('cursor=next') ? 'event-b' : 'event-a' }], has_more: !route.includes('cursor=next'), next_cursor: route.includes('cursor=next') ? null : 'next' })); await h.p.reload(); await open(h, 'SENSOR'); await h.p.readPending(); await h.p.readPending({ currentTarget: { dataset: { more: true } } }); const sent = h.requests.filter(row => row.path.includes('/pending-readings')); assert.equal(sent.length, 2); const q = new URL('https://test.invalid' + sent[1].path).searchParams; assert.equal(q.get('time_from'), pendingPageResult.time_from); assert.equal(q.get('time_to'), pendingPageResult.time_to); assert.equal(h.p.data.readingsRows.length, 2); h.p.readingTime({ currentTarget: { dataset: { field: 'readingsFrom' } }, detail: { value: '2026-08-01T00:00:00Z' } }); assert.equal(h.p.data.readingsRows.length, 0); assert.equal(h.requests.filter(row => row.path.includes('/pending-readings')).length, 2); await h.p.readPending(); assert.match(h.p.data.readingsError, /31天/); assert.equal(h.requests.filter(row => row.path.includes('/pending-readings')).length, 2)
})
for (const status of [401, 403]) test('待核读取真实' + status + '清副本/锁且不动旧队列', async () => {
  let denied = false; const h = pendingScene(() => { if (denied) throw failure(status === 401 ? 'AUTH_REQUIRED' : 'SCOPE_FORBIDDEN', status); return pendingPageResult }); await h.p.reload(); await open(h, 'SENSOR'); await h.p.readPending(); const queue = JSON.stringify(h.stored.get('farm:page-user:company-a:queue:v1')); denied = true; await h.p.readPending(); assert.equal(h.p.data.readingsRows.length, 0); assert.equal(h.p.data.readingsLoading, false); assert.equal(h.p.data.available, false); assert.equal(h.p.data.selected, null); assert.equal(JSON.stringify(h.stored.get('farm:page-user:company-a:queue:v1')), queue)
})
test('待核读数迟到不能进新公司、换探头清副本，失去遥测权不读取', async () => {
  const late = deferred(), h = pendingScene(() => late.promise); await h.p.reload(); await open(h, 'SENSOR'); const request = h.p.readPending(); h.f.session.select({}, { organization_id: 'company-b', name: '测试公司B' }); await h.p.reload(); late.resolve(pendingPageResult); await request; assert.equal(h.p.data.readingsRows.length, 0); assert.equal(h.p.data.readingsOpen, false); assert.equal(h.p.data.selected, null)
})
test('待核响应外实物/可控制/错误归属或时间窗漂移不能展示为有效待核读数', async () => {
  for (const wrong of [{ ...pendingRow, physical_asset_id: 'other-sensor' }, { ...pendingRow, read_only: false }, { ...pendingRow, quality_flags: { ...pendingRow.quality_flags, control_eligible: true } }, { ...pendingRow, resolution_state: 'RESOLVED' }]) { const h = pendingScene(() => ({ ...pendingPageResult, items: [wrong] })); await h.p.reload(); await open(h, 'SENSOR'); await h.p.readPending(); assert.equal(h.p.data.readingsRows.length, 0); assert.match(h.p.data.readingsError, /未完整读取/); assert(!h.requests.some(row => row.method === 'POST')) }
  let count = 0; const h = pendingScene(() => ++count === 1 ? { ...pendingPageResult, has_more: true, next_cursor: 'next' } : { ...pendingPageResult, items: [{ ...pendingRow, event_id: 'event-b' }], time_from: '2026-10-11T00:00:00+00:00' }); await h.p.reload(); await open(h, 'SENSOR'); await h.p.readPending(); await h.p.readPending({ currentTarget: { dataset: { more: true } } }); assert.equal(h.p.data.readingsRows.length, 1); assert.match(h.p.data.readingsError, /未完整读取/)
})


test('更正后显式重读空待核结果清旧值，不自动查历史/写动作', async () => {
  let count = 0; const h = pendingScene(() => ({ ...pendingPageResult, items: ++count === 1 ? [pendingRow] : [] })); await h.p.reload(); await open(h, 'SENSOR'); await h.p.readPending(); assert.equal(h.p.data.readingsRows.length, 1); await h.p.readPending(); assert.equal(h.p.data.readingsRows.length, 0); assert(h.p.data.readingsWindow); assert(!h.requests.some(row => /history|production|telemetry/.test(row.path) || row.method === 'POST')); h.unchanged()
})


test('真实API409 CURSOR_INVALID清旧数值/游标，不清业务草稿/队列或另发写入', async () => {
  let count = 0; const h = pendingScene(() => { if (++count > 1) throw failure('CURSOR_INVALID', 409); return { ...pendingPageResult, has_more: true, next_cursor: 'next' } }); await h.p.reload(); await open(h, 'SENSOR'); await start(h, 'TRANSFER'); h.p.input(input('reason', '尚未提交的现场说明')); await h.p.readPending(); await h.p.readPending({ currentTarget: { dataset: { more: true } } }); assert.equal(h.p.data.readingsRows.length, 0); assert.equal(h.p.data.readingsCursor, ''); assert.equal(h.p.data.readingsWindow, null); assert.match(h.p.data.readingsError, /移接登记已变化/); assert.equal(h.p.data.form.reason, '尚未提交的现场说明'); assert.equal(h.p.data.selected.equipment_id, 'sensor-a'); assert(!h.requests.some(row => row.method === 'POST')); h.unchanged()
})


test('换盒四条历史CI只显示当前安装引用的两项，原始历史保留', async () => {
  const current = { ...sensor, current_installation: { gateway_id: 'box-b', resolution_state: 'RESOLVED', channel_instance_ids: ['ci-target-oxygen', 'ci-target-temperature'] }, channels: [...sensor.channels, { channel_instance_id: 'ci-target-temperature', gateway_id: 'box-b', channel_key: 'temperature', metric_code: 41201, predecessor_id: 'ci-temperature' }, { channel_instance_id: 'ci-target-oxygen', gateway_id: 'box-b', channel_key: 'oxygen', metric_code: 41206, predecessor_id: 'ci-oxygen' }] }
  const before = JSON.stringify(current), h = scene(route => route === '/collection/equipment/sensors/sensor-a' ? current : undefined)
  await h.p.reload(); await open(h, 'SENSOR')
  assert.deepEqual(Array.from(h.p.data.outputs, row => [row.id, row.label]), [['ci-target-oxygen', '溶解氧'], ['ci-target-temperature', '水温']]); assert.equal(h.p.rawSelected.channels.length, 4); assert.equal(JSON.stringify(current), before); h.unchanged(); assert(!h.requests.some(row => row.method === 'POST'))
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/equipment/index.wxml'), 'utf8'); assert.match(wxml, /本次登记指标/); assert.match(wxml, /wx:for="{{outputs}}" wx:key="id"/)
})
test('没有当前安装或来源有冲突不把历史指标冒作当前，盒子也不推断', async () => {
  const cases = [{ ...sensor, current_installation: null }, { ...sensor, current_installation: { gateway_id: 'box-a', resolution_state: 'RESOLVED' } }, { ...sensor, current_installation: { ...sensor.current_installation, resolution_state: 'UNPROVEN' } }, { ...sensor, discrepancy: { state: 'NEEDS_REVIEW', reason_codes: ['COLLECTION_SOURCE_TIMELINE_CONFLICT'], change_ids: ['change-a'] } }, { ...gateway, channels: sensor.channels }]
  for (const value of cases) { const h = scene(route => route === '/collection/equipment/' + (value.kind === 'SENSOR' ? 'sensors/sensor-a' : 'gateways/box-a') ? value : undefined); await h.p.reload(); await open(h, value.kind); assert.equal(h.p.data.outputs.length, 0); h.unchanged() }
})
test('同一metric的不同真实输出按CI分别显示，不能按名称或metric合并', async () => {
  const value = { ...sensor, channels: sensor.channels.map((row, index) => ({ ...row, channel_key: index ? 'lower-temperature' : 'upper-temperature', metric_code: 41201 })) }, h = scene(route => route === '/collection/equipment/sensors/sensor-a' ? value : undefined)
  await h.p.reload(); await open(h, 'SENSOR'); assert.deepEqual(Array.from(h.p.data.outputs, row => [row.id, row.label]), [['ci-temperature', '水温'], ['ci-oxygen', '水温']]); assert.equal(h.p.rawSelected.channels.length, 2)
})
test('CONFIG_SAVE后继和新增输出保留历史，不自行取最新替换登记锚点', async () => {
  const value = { ...sensor, technical_sync: { status: 'WAITING_DEVICE' }, channels: [...sensor.channels, { ...sensor.channels[0], channel_instance_id: 'ci-successor', predecessor_id: 'ci-temperature', creation_basis: 'CONFIG_SAVE', config_revision: 8, metric_name: '配置后继水温' }, { channel_instance_id: 'ci-new-output', gateway_id: 'box-a', channel_key: 'ph', metric_code: 41202, creation_basis: 'CONFIG_SAVE', config_revision: 8 }] }, before = JSON.stringify(value), h = scene(route => route === '/collection/equipment/sensors/sensor-a' ? value : undefined)
  await h.p.reload(); await open(h, 'SENSOR'); assert.deepEqual(Array.from(h.p.data.outputs, row => row.label), ['水温', '溶解氧']); assert.equal(h.p.rawSelected.channels.length, 4); assert.equal(JSON.stringify(value), before); assert.equal(h.p.data.selected.syncLabel, '等待设备同步')
})
test('登记引用不完整、重复或指向别盒时不展示部分猜测的指标摘要', async () => {
  const cases = [{ ...sensor, channels: sensor.channels.slice(0, 1) }, { ...sensor, channels: sensor.channels.map(row => ({ ...row, gateway_id: 'box-b' })) }, { ...sensor, channels: [...sensor.channels, sensor.channels[0]] }, { ...sensor, current_installation: { ...sensor.current_installation, channel_instance_ids: ['ci-temperature', 'ci-temperature'] } }]
  for (const value of cases) { const h = scene(route => route === '/collection/equipment/sensors/sensor-a' ? value : undefined); await h.p.reload(); await open(h, 'SENSOR'); assert.equal(h.p.data.outputs.length, 0); h.unchanged() }
})

test('设备和移动记录分两个标签：读全了再筛，返回停在原来那一行，切出去再回来表单还在', async () => {
  const many = Array.from({ length: 230 }, (_, i) => ({ ...gateway, equipment_id: 'box-' + i, name: (i + 1) + ' 号盒', current_deployment: { ...deployment, station_id: i % 2 ? 'base-b' : 'base-a', station_name: i % 2 ? '山川基地' : '青禾基地' } }))
  const h = scene(route => {
    const url = new URL('https://test.invalid' + route), id = url.pathname.split('/').pop()
    if (url.pathname === '/collection/equipment') { if (url.searchParams.get('kind') === 'SENSOR') return { items: [sensor], has_more: false }; const from = Number(url.searchParams.get('cursor') || 0); return { items: many.slice(from, from + 200), has_more: from === 0, next_cursor: from === 0 ? '200' : null } }
    if (url.pathname.startsWith('/collection/equipment/gateways/')) return many.find(row => row.equipment_id === id)
  })
  const change = detail => h.p.changeList({ currentTarget: { dataset: { list: 'devices' } }, detail })
  await h.p.reload(); assert.equal(rows(h.p).length, 231); assert.equal(shown(h.p).length, 20); assert.equal(shown(h.p)[1].name, '2 号盒')
  h.p.onReachBottom(); assert.equal(shown(h.p).length, 40)
  h.p.onPageScroll({ scrollTop: 900 }); await h.p.open(click('box-30')); h.p.onPageScroll({ scrollTop: 0 }); h.p.onReachBottom()
  assert.equal(h.p.listTop, 900); await start(h, 'DEPLOY'); h.p.onHide(); await h.p.onShow(); assert.equal(h.p.data.form.reason, '现场核对后登记'); assert.equal(h.p.data.operation, 'DEPLOY')
  h.p.leaveDetail(); assert.equal(h.p.data.detailOpen, false); assert.equal(shown(h.p).length, 40)
  await change({ type: 'search', value: '229号' }); assert.deepEqual(Array.from(shown(h.p), row => row.rowId), ['box-228'], '没画出来的也搜得到')
  await change({ type: 'clear' }); await change({ type: 'pick', values: { station: 'base-b' } }); assert.equal(h.p.devices.matched.length, 115)
  await h.p.tab(click('CHANGES', 'view')); assert.equal(shown(h.p)[0].name, '整盒换塘'); await h.p.tab(click('DEVICES', 'view')); assert.equal(h.p.devices.matched.length, 115, '切回来条件还在')
})
