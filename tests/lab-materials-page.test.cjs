// 资质与检测资料：分类、归属与提示文案（主流程）
const assert = require('node:assert/strict'), test = require('node:test')
const { farm, page, pick } = require('./production-page-harness')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const DOC = id(1), ASSET = id(2), GEN = id(3), UNIT = id(4), STATION = id(5), SAMPLE = id(6), JOB = id(7)
const emptySample = () => ({ institution: null, report_number: null, sample_number: null, sample_matrix: null, species_name: null, sampled_at: null, sample_date: null, report_date: null, sampling_location: null })
const permissions = (company = true) => ({ can_read: true, can_generate: false, can_download: true, can_read_lab: true, can_edit_lab: true, can_read_standards: false, can_configure_standards: false, can_edit_company_lab: company })
const STATION2 = id(8)
const options = (company, stations) => ({ permissions: permissions(company), ...(stations ? { station_options: stations } : {}), unit_options: [{ unit_id: UNIT, station_id: STATION, can_generate: false, can_edit_lab: true, code: 'P1', name: '1号塘', base_name: '东湖基地', business_timezone: 'Asia/Shanghai', timezone_version: 1 }], batch_options: [] })
function detail(extra = {}, samples) {
  return { document: { document_id: DOC, current_version: 1 }, is_historical: false, can_open_original: true, permissions: { can_read_lab: true, can_edit_lab: true, can_edit_document: true, can_edit_any_sample: true },
    version: { schema_version: 2, document_id: DOC, version: 1, asset_id: ASSET, asset: { asset_id: ASSET, content_type: 'application/pdf', filename: '原件.pdf', byte_size: 10, sha256: 'a'.repeat(64) }, source: { generation: GEN }, filename: '原件.pdf', title: '资料', status: 'ACTIVE', samples: samples || [{ sample_id: SAMPLE, unit_id: UNIT, batch_id: null, sample: emptySample(), results: [], can_edit: true }], ...extra },
    extraction_job: null }
}
async function open(route, fx, query, platform = {}) {
  const p = page(route, fx.f, { getNetworkType: o => o.success({ networkType: 'wifi' }), ...platform })
  p.onLoad(query); await p.onShow(); await wait(0)
  assert.equal(p.data.error || '', '', '页面读取：' + p.data.error)
  return p
}

test('新资料选“资质证照”：不显示样本，保存体样本为空并带分类与公司归属', async () => {
  const fx = farm(path => { if (path === '/quality-report-options') return options(true); throw Error('意外请求 ' + path) })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, {})
  assert.equal(p.data.showSamples, true, '默认检测报告'); assert.equal(p.data.scopeLevel, 'COMPANY', '从“我的”进入默认公司')
  p.category({ currentTarget: { dataset: { code: 'QUALIFICATION' } } })
  assert.equal(p.data.showSamples, false); assert.equal(p.data.category, 'QUALIFICATION')
  Object.assign(p.data, { title: '营业执照', assetId: ASSET })
  p.retry = () => {}
  await p.save()
  assert.equal(p.data.error || '', '')
  const body = p.command.body
  assert.equal(body.category, 'QUALIFICATION'); assert.deepEqual(body.samples, []); assert.equal(body.scope_level, 'COMPANY')
  assert.deepEqual(body.station_ids, []); assert.deepEqual(body.unit_ids, []); assert.equal(body.valid_until, null)
})

test('没有公司权限时不出现“公司”，从塘口页进入默认本塘；手选分类后选文件不再改分类', async () => {
  const fx = farm(path => { if (path === '/quality-report-options') return options(false); throw Error('意外请求 ' + path) })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, { unit_id: UNIT })
  assert.deepEqual(p.data.scopeLevels.map(r => r.code), ['UNIT'], '旧后端没有基地写权限信息：不显示基地')
  assert.equal(p.data.scopeLevel, 'UNIT'); assert.deepEqual(p.data.scopeUnitIds, [UNIT])
  require('../miniprogram/services/lab-v2').guessFromFile(p, '营业执照.pdf')
  assert.equal(p.data.category, 'QUALIFICATION', '未手选时按文件名猜')
  p.category({ currentTarget: { dataset: { code: 'OTHER' } } })
  require('../miniprogram/services/lab-v2').guessFromFile(p, '水质检测报告.pdf')
  assert.equal(p.data.category, 'OTHER', '手选后不再自动改')
})

test('旧资料（无分类）按检测报告渲染；EGRESS_WAIT 提示改为手工填写且不显示错误原文', async () => {
  const old = detail(); old.document.category = 'QUALIFICATION'; old.document.scope_level = 'COMPANY'; old.extraction_job = { job_id: JOB, document_id: DOC, status: 'PENDING', phase: 'QUEUED', error_code: 'EGRESS_WAIT', error: '图片识别服务尚未准备好，原件已保留；可按原件手工填写', is_current_source: true, source_asset_id: ASSET, source_generation: GEN, candidates: [{ candidate_id: 'c1', fields: {}, evidence: {} }], issues: [] }
  const fx = farm(path => { if (path === '/quality-report-options') return options(true); if (path === '/lab-documents/' + DOC) return old; throw Error('意外请求 ' + path) })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, { id: DOC })
  assert.equal(p.data.category, 'LAB_REPORT', '只看版本，不退回资料本身'); assert.equal(p.data.showSamples, true)
  assert.equal(p.data.jobLabel, '需对照原件手工填写'); assert.equal(p.data.jobError, '')
})

test('资质证照详情（样本为空）能打开，不读识别任务', async () => {
  const doc = detail({ category: 'QUALIFICATION', scope_level: 'STATION', station_ids: [STATION], unit_ids: [], valid_until: '2020-01-01' }, [])
  const fx = farm(path => { if (path === '/quality-report-options') return options(true); if (path === '/lab-documents/' + DOC) return doc; throw Error('意外请求 ' + path) })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, { id: DOC })
  assert.equal(p.data.showSamples, false); assert.equal(p.data.extractionJob, null)
  assert.equal(p.v2Rows.length, 1, '留一个空白样本行，改回检测报告可直接填写')
  assert.equal(p.data.scopeLevel, 'STATION'); assert.equal(p.data.scopeLabel, '基地 · 东湖基地'); assert.equal(p.data.validUntilExpired, true)
})

test('列表：页签切换后请求带分类，行带分类与归属标签', async () => {
  const fx = farm(path => {
    if (path === '/quality-report-options') return options(true)
    if (path.startsWith('/lab-documents?')) return { items: [{ document_id: DOC, title: '营业执照', unit_id: null, batch_id: null, current_version: 1, status: 'ACTIVE', category: 'QUALIFICATION', scope_level: 'COMPANY', station_ids: [], valid_until: '2020-01-01' }, { document_id: id(9), title: '旧检测', unit_id: UNIT, batch_id: null, current_version: 2, status: 'ACTIVE' }], has_more: false, next_cursor: null, permissions: permissions(true) }
    throw Error('意外请求 ' + path)
  })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials', fx, {})
  assert.deepEqual(Array.from(p.data.labs.items, r => [r.categoryLabel, r.scopeLabel, r.dueLabel]), [['资质证照', '公司', '已过期'], ['检测报告', '本塘', '']])
  const pickOne = values => p.changeList({ currentTarget: { dataset: { list: 'labs' } }, detail: { type: 'pick', values } })
  await pickOne({ category: 'QUALIFICATION' })
  assert.match(fx.requests.at(-1).path, /[?&]category=QUALIFICATION/)
  await pickOne({ scope_level: 'STATION', expiry: 'soon' })
  assert.match(fx.requests.at(-1).path, /category=QUALIFICATION/); assert.match(fx.requests.at(-1).path, /expiry=soon/)
  assert.match(fx.requests.at(-1).path, /scope_level=STATION/)
})

test('基地候选只列有基地级写权限的基地；无公司权限时默认基地', async () => {
  const fx = farm(path => { if (path === '/quality-report-options') return options(false, [{ station_id: STATION, base_name: '东湖基地', can_edit_lab: true }, { station_id: STATION2, base_name: '西湖基地', can_edit_lab: false }]); throw Error('意外请求 ' + path) })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, {})
  assert.equal(p.data.scopeLevel, 'STATION'); assert.deepEqual(p.data.scopeLevels.map(r => r.code), ['STATION', 'UNIT'])
  assert.deepEqual(p.data.scopeRows.items.map(r => r.name), ['东湖基地'])
})

test('非检测报告首次提交被拒（403）：转存失败记录、清掉待办、保留填写并提示改选', async () => {
  const fx = farm((path, method) => {
    if (path === '/quality-report-options') return options(true)
    if (path === '/lab-documents' && method === 'POST') throw Object.assign(Error('没有此范围的写权限'), { status: 403, reason_code: 'SCOPE_FORBIDDEN' })
    throw Error('意外请求 ' + path)
  })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, {})
  p.category({ currentTarget: { dataset: { code: 'OTHER' } } })
  Object.assign(p.data, { title: '合同', assetId: ASSET })
  await p.save(); await wait(0)
  const commandId = fx.requests.find(r => r.method === 'POST').body.client_command_id
  assert.equal(p.data.pending, false); assert.equal(p.command, null)
  const stored = key => fx.stored.get('farm:page-user:company-a:' + key)
  assert.equal(stored('lab-document-command:new') ?? null, null, '不留永远重试的待办')
  assert.equal(stored('lab-save-rejected-command:' + commandId).status, 403)
  assert.equal(p.data.error, '无权上传该归属的资料，请改选'); assert.equal(p.data.title, '合同')
})

test('选文件猜分类：样本已填写时不改，只提示；样本为空时改并提示', async () => {
  const v2 = require('../miniprogram/services/lab-v2')
  const fx = farm(path => { if (path === '/quality-report-options') return options(true); throw Error('意外请求 ' + path) })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, {})
  p.data.sample.report_number = 'R-1' // 页面上正在填写的样本
  v2.guessFromFile(p, '营业执照.pdf')
  assert.equal(p.data.category, 'LAB_REPORT'); assert.equal(p.data.notice, '按文件名看像资质证照，如需请手动切换')
  p.v2Rows[0].sample.report_number = null; p.data.sample.report_number = null
  v2.guessFromFile(p, '营业执照.pdf')
  assert.equal(p.data.category, 'QUALIFICATION'); assert.match(p.data.notice, /资质证照/)
})

// —— 地块：检测资料可以关联地块，养殖报告只列塘口 ——
const FIELD = id(10)
const typedOptions = () => { const o = options(true); o.unit_options = [{ ...o.unit_options[0], unit_type: 'POND' }, { unit_id: FIELD, station_id: STATION, can_generate: false, can_edit_lab: true, code: null, name: '荔枝一区', base_name: '东湖基地', business_timezone: 'Asia/Shanghai', timezone_version: 1, unit_type: 'FIELD' }]; return o }

test('上传页：样本可选地块，选项带类型；归属全是地块写“地块”，没选写“塘口或地块”', async () => {
  const fx = farm(path => { if (path === '/quality-report-options') return typedOptions(); throw Error('意外请求 ' + path) })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, {})
  assert.deepEqual(p.data.units.map(r => r.choiceLabel), ['塘口 · 东湖基地 / 1号塘', '地块 · 东湖基地 / 荔枝一区'])
  p.unit(pick(1)); assert.equal(p.data.unitId, FIELD)
  p.category({ currentTarget: { dataset: { code: 'OTHER' } } })
  p.scopeLevel({ currentTarget: { dataset: { code: 'UNIT' } } })
  p.pickScope({ detail: { value: [] } })
  assert.equal(p.data.scopeLevels.find(r => r.code === 'UNIT').name, '塘口或地块')
  p.pickScope({ detail: { value: [FIELD] } })
  assert.equal(p.data.scopeLevels.find(r => r.code === 'UNIT').name, '地块'); assert.match(p.data.scopeLabel, /^地块 · /)
  p.pickScope({ detail: { value: [UNIT, FIELD] } })
  assert.match(p.data.scopeLabel, /^塘口和地块 · /)
})

test('归属勾塘：一次画二十口；搜索以后再勾，原来已选的还在；只看已选只列已选', async () => {
  const many = () => { const o = options(true); o.unit_options = Array.from({ length: 60 }, (_, i) => ({ ...o.unit_options[0], unit_id: id(100 + i), code: 'P' + (i + 1), name: (i + 1) + '号塘' })); o.unit_options.unshift({ ...o.unit_options[0], unit_id: id(99), code: 'F1', name: '1号地', unit_type: 'FIELD' }); return o }
  const fx = farm(path => { if (path === '/quality-report-options') return many(); throw Error('意外请求 ' + path) })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, {}), names = () => p.data.scopeRows.items.map(row => row.name.split(' · ').pop())
  const change = detail => p.changeList({ currentTarget: { dataset: { list: 'scopeList' } }, detail })
  p.category({ currentTarget: { dataset: { code: 'OTHER' } } }); p.scopeLevel({ currentTarget: { dataset: { code: 'UNIT' } } })
  assert.equal(names().length, 20); assert.deepEqual(names().slice(0, 3), ['1号塘', '2号塘', '3号塘'])
  assert.ok(!names().includes('1号地'), '地块排在塘口后面')
  p.pickScope({ detail: { value: [id(101)] } }); assert.equal(names()[1], '2号塘', '边勾边选，位置不动')
  p.moreScope(); assert.equal(names().length, 40)
  await change({ type: 'search', value: '58号' }); assert.deepEqual(names(), ['58号塘'])
  p.pickScope({ detail: { value: [id(157)] } }); assert.deepEqual(p.data.scopeUnitIds, [id(101), id(157)])
  await change({ type: 'clear' }); await change({ type: 'pick', values: { only: '1' } }); assert.deepEqual(names(), ['2号塘', '58号塘'])
  assert.equal(p.data.scopeLabel.split(' · ')[0], '塘')
})

test('旧单样本资料改成多样本后切到后台再回来，再改一次，归属名单还在', async () => {
  const old = () => ({ ...detail(), legacy_sample_id: SAMPLE, permissions: permissions(true), version: { document_id: DOC, version: 1, asset_id: ASSET, asset: { asset_id: ASSET, content_type: 'application/pdf', filename: '原件.pdf', byte_size: 10, sha256: 'a'.repeat(64) }, unit_id: UNIT, batch_id: null, title: '旧资料', status: 'ACTIVE', sample: emptySample(), results: [], created_at: '2026-01-01T00:00:00Z', reason: '首次登记' } })
  const fx = farm(path => { if (path === '/quality-report-options') return options(true); if (path.startsWith('/lab-documents/' + DOC)) return old(); throw Error('意外请求 ' + path) })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, { id: DOC })
  await p.v2Upgrade(); p.category({ currentTarget: { dataset: { code: 'OTHER' } } }); assert.equal(p.data.scopeRows.items.length, 1)
  p.onHide(); await p.onShow(); await wait(0); await p.v2Upgrade()
  assert.equal(p.data.scopeRows.items.length, 1); assert.deepEqual(p.data.scopeUnitIds, [UNIT])
})

test('列表：单元级资料全挂地块时归属写“地块”', async () => {
  const fx = farm(path => {
    if (path === '/quality-report-options') return typedOptions()
    if (path.startsWith('/lab-documents?')) return { items: [{ document_id: DOC, title: '土壤检测', unit_id: null, batch_id: null, current_version: 1, status: 'ACTIVE', category: 'OTHER', scope_level: 'UNIT', station_ids: [], unit_ids: [FIELD] }, { document_id: id(9), title: '水质', unit_id: UNIT, batch_id: null, current_version: 1, status: 'ACTIVE' }], has_more: false, next_cursor: null, permissions: permissions(true) }
    throw Error('意外请求 ' + path)
  })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials', fx, {})
  assert.deepEqual(Array.from(p.data.labs.items, r => r.scopeLabel), ['地块', '本塘'])
})

test('生成养殖报告选塘只列塘口；没有单元类型的旧数据按塘口算', async () => {
  const o = typedOptions(); o.unit_options.push({ ...o.unit_options[0], unit_id: id(11), name: '旧塘', unit_type: undefined })
  const fx = farm(path => { if (path === '/quality-report-options') return o; if (path.startsWith('/quality-reports')) return { items: [], has_more: false, next_cursor: null }; return { items: [] } })
  fx.permissions(['reports.read', 'reports.generate', 'lab.read'])
  const p = page('reports', fx.f, { getNetworkType: x => x.success({ networkType: 'wifi' }) }); p.onLoad({}); await p.onShow(); await wait(0)
  assert.deepEqual(p.data.units.map(r => r.unit_id), [UNIT, id(11)])
  assert.deepEqual(p.data.units.map(r => r.choiceLabel), ['东湖基地 · 1号塘', '东湖基地 · 旧塘'], '只列塘口，不加“塘口 · ”前缀，沿用原来的写法')
})

test('地块化验缺日期被拒（422）：显示后端提示，保留填写', async () => {
  const message = '地块的土壤化验要填采样日期或报告日期'
  const fx = farm((path, method) => {
    if (path === '/quality-report-options') return typedOptions()
    if (path === '/lab-documents' && method === 'POST') throw Object.assign(Error(message), { status: 422, reason_code: 'VALIDATION_FAILED' })
    throw Error('意外请求 ' + path)
  })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, {})
  p.unit(pick(1)); assert.equal(p.data.unitId, FIELD)
  Object.assign(p.data, { title: '土壤化验单', assetId: ASSET })
  await p.save(); await wait(0)
  assert.ok(fx.requests.some(r => r.method === 'POST'), '已提交')
  assert.equal(p.data.error, message); assert.equal(p.data.title, '土壤化验单')
})

test('列表：触底接着读；从详情回来条件和条数都在；没有权限时清掉', async () => {
  let denied = false
  const doc = n => ({ document_id: id(100 + n), title: '证照' + n, unit_id: null, batch_id: null, current_version: 1, status: 'ACTIVE', category: 'QUALIFICATION', scope_level: 'COMPANY', station_ids: [], valid_until: null })
  const fx = farm(path => {
    if (path === '/quality-report-options') return options(true)
    if (denied) throw Object.assign(Error('没有权限'), { status: 403, reason_code: 'PERMISSION_DENIED' })
    const q = new URL('https://t.invalid' + path).searchParams, from = Number(q.get('offset')), limit = Number(q.get('limit'))
    return { items: Array.from({ length: Math.min(limit, 53 - from) }, (_, i) => doc(from + i)), total: 53, has_more: from + limit < 53, next_cursor: null, permissions: permissions(true) }
  })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials', fx, {})
  assert.match(fx.requests.at(-1).path, /sort=-created_at/); assert.equal(p.data.labs.items.length, 20)
  await p.onReachBottom(); assert.equal(p.data.labs.items.length, 40)
  await p.changeList({ currentTarget: { dataset: { list: 'labs' } }, detail: { type: 'search', value: '证照' } }); await p.onReachBottom()
  p.onHide(); const back = p.onShow(); assert.equal(p.data.labs.items.length, 40, '重读时旧的还在'); await back
  assert.equal(p.data.labs.items.length, 40); assert.match(fx.requests.at(-1).path, /limit=40&?/); assert.match(decodeURIComponent(fx.requests.at(-1).path), /q=证照/)
  assert.equal(p.data.labs.foot.text, '还有 13 份，往下滑接着看')
  denied = true; await p.labs.refresh(); assert.equal(p.data.listOn, false); assert.equal(p.data.labs.items.length, 0); assert.ok(p.data.error)
})
