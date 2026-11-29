// 资质与检测资料：分类、归属与提示文案（主流程）
const assert = require('node:assert/strict'), test = require('node:test')
const { farm, page } = require('./production-page-harness')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const DOC = id(1), ASSET = id(2), GEN = id(3), UNIT = id(4), STATION = id(5), SAMPLE = id(6), JOB = id(7)
const emptySample = () => ({ institution: null, report_number: null, sample_number: null, sample_matrix: null, species_name: null, sampled_at: null, sample_date: null, report_date: null, sampling_location: null })
const permissions = (company = true) => ({ can_read: true, can_generate: false, can_download: true, can_read_lab: true, can_edit_lab: true, can_read_standards: false, can_configure_standards: false, can_edit_company_lab: company })
const options = company => ({ permissions: permissions(company), unit_options: [{ unit_id: UNIT, station_id: STATION, can_generate: false, can_edit_lab: true, code: 'P1', name: '1号塘', base_name: '东湖基地', business_timezone: 'Asia/Shanghai', timezone_version: 1 }], batch_options: [] })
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
  assert.deepEqual(p.data.scopeLevels.map(r => r.code), ['STATION', 'UNIT'])
  assert.equal(p.data.scopeLevel, 'UNIT'); assert.deepEqual(p.data.scopeUnitIds, [UNIT])
  require('../miniprogram/services/lab-v2').guessFromFile(p, '营业执照.pdf')
  assert.equal(p.data.category, 'QUALIFICATION', '未手选时按文件名猜')
  p.category({ currentTarget: { dataset: { code: 'OTHER' } } })
  require('../miniprogram/services/lab-v2').guessFromFile(p, '水质检测报告.pdf')
  assert.equal(p.data.category, 'OTHER', '手选后不再自动改')
})

test('旧资料（无分类）按检测报告渲染；EGRESS_WAIT 提示改为手工填写且不显示错误原文', async () => {
  const old = detail(); old.extraction_job = { job_id: JOB, document_id: DOC, status: 'PENDING', phase: 'QUEUED', error_code: 'EGRESS_WAIT', error: '图片识别服务尚未准备好，原件已保留；可按原件手工填写', is_current_source: true, source_asset_id: ASSET, source_generation: GEN, candidates: [{ candidate_id: 'c1', fields: {}, evidence: {} }], issues: [] }
  const fx = farm(path => { if (path === '/quality-report-options') return options(true); if (path === '/lab-documents/' + DOC) return old; throw Error('意外请求 ' + path) })
  fx.permissions(['lab.read', 'lab.edit'])
  const p = await open('reports/materials/edit', fx, { id: DOC })
  assert.equal(p.data.category, 'LAB_REPORT'); assert.equal(p.data.showSamples, true)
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
  assert.deepEqual(p.data.rows.map(r => [r.categoryLabel, r.scopeLabel, r.expired]), [['资质证照', '公司', true], ['检测报告', '本塘', false]])
  await p.category({ currentTarget: { dataset: { code: 'QUALIFICATION' } } })
  assert.match(fx.requests.at(-1).path, /[?&]category=QUALIFICATION/)
  await p.scopeLevel({ currentTarget: { dataset: { code: 'STATION' } } })
  assert.match(fx.requests.at(-1).path, /scope_level=STATION/)
})
