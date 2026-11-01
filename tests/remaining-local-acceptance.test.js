// 实际Page和服务经内存wx回调验收；不访问HTTP、数据库或外部提供方。
const assert = require('node:assert/strict')
const test = require('node:test')
const { farm, page, input } = require('./production-page-harness')

const unit = { unit_id: 'remaining-unit', station_id: 'remaining-base', group_id: 'remaining-group', name: '分组验收塘' }
const occurredAt = '2026-10-16T07:03:20.445000+00:00'
const extra = (key, value) => ({ currentTarget: { dataset: { key } }, detail: { value } })
const correction = (field, value) => input(field, value, 0)
const fields = [
  { key: 'memo', label: '现场说明', value_type: 'STRING' },
  { key: 'ph', label: '酸碱度', value_type: 'NUMBER', required: true, section: '水质' },
  { key: 'inspected', label: '已检查', value_type: 'BOOLEAN', required: true, section: '现场' },
  { key: 'rate', label: '参考系数', value_type: 'NUMBER', required: true, section: '现场' },
  { key: 'reference', label: '参考量', value_type: 'NUMBER', section: '水质', compute: { expression: 'rate * 2', scope: 'RECORD', inputs: [{ name: 'rate', source: 'EXTRA_VALUE', field_key: 'rate' }], precision: 3 } },
  { key: 'harvest_only', label: '捕捞附加量', value_type: 'NUMBER', required: true, section: '现场', event_types: ['HARVEST'] },
]
const originalTemplate = { template_id: 'remaining-template', version: 1, sections: ['现场', '水质'], fields, required_attachments: 0 }
const newTemplate = { ...originalTemplate, version: 2, sections: ['新版'], fields: [{ key: 'new_required', label: '新版必填', value_type: 'NUMBER', required: true, section: '新版' }] }
const values = { memo: '未归组的原说明', ph: '0', inspected: false, rate: '2' }

function snapshots(rate) {
  return { source_intakes: [], source_context: { state: 'KNOWN', business_timezone: 'Asia/Shanghai' }, calculation_snapshots: [{ field_key: 'reference', label: '参考量', scope: 'RECORD', calculated_value: rate === '3' ? '6.000' : rate === '2' ? '4.000' : null, error_code: ['2', '3'].includes(rate) ? null : 'FORMULA_INPUT_MISSING', corrected_value: null, formula_version: { template_version: 1 } }] }
}

function setup() {
  const state = { latest: 1, version: 3, previewBodies: [], writes: [] }
  let content = { event_type: 'MORTALITY', unit_id: unit.unit_id, cycle_id: 'remaining-cycle', occurred_at: occurredAt, count: '5', measurement_basis: 'REPORTED', note: '原现场记录', extra_values: structuredClone(values), template_ref: { template_id: originalTemplate.template_id, version: 1 }, calculation_corrections: [] }
  const detail = () => ({ record: { record_id: 'remaining-record', current_version: state.version }, current_revision: { operation: 'CREATE', occurred_at: content.occurred_at }, allowed_actions: ['CORRECT'], payload: structuredClone(content), ...snapshots(content.extra_values.rate) })
  const h = farm((url, method, body) => {
    if (method === 'POST' && url.endsWith('/calculate')) {
      state.previewBodies.push(structuredClone(body))
      return snapshots(body.extra_values.rate)
    }
    if (method === 'POST') {
      state.writes.push({ path: url, body: structuredClone(body) })
      if (url.endsWith('/corrections')) { content = structuredClone(body.production); state.version += 1 }
      return { record_id: url.endsWith('/corrections') ? 'remaining-record' : body.record_id, revision: state.version, revision_id: 'remaining-revision-' + state.version, effect_status: 'POSTED', review_status: 'PENDING' }
    }
    if (url.endsWith('/workspace')) return { unit, current_cycle: { cycle_id: 'remaining-cycle' }, source_batches: [], source_context: { state: 'KNOWN' }, quantity: { count: '500' } }
    if (url === '/templates') return { items: [{ template_id: originalTemplate.template_id, name: '分组模板', status: 'ACTIVE', current_version: state.latest }] }
    if (url === '/templates/remaining-template/versions') return { items: [originalTemplate, newTemplate] }
    if (url === '/records/remaining-record') return detail()
    return { items: [] }
  })
  const boot = h.f.session.load('bootstrap')
  h.f.session.save('bootstrap', { ...boot, stations: [{ station_id: unit.station_id, name: '分组基地', business_timezone: 'Asia/Shanghai' }], business_timezones: { [unit.station_id]: 'Asia/Shanghai' }, groups: [{ group_id: unit.group_id, station_id: unit.station_id, name: '分组管理组' }], units: [unit] })
  h.f.setUnit(unit)
  return { ...h, state }
}

function manualView(rows) {
  return Array.from(rows, row => [row.key, row.sectionHeading])
}

test('daily实际Page按公司模板分组，零值/false和参考校正不替换现场数量', async () => {
  const h = setup(), p = page('daily', h.f)
  p.onLoad({ type: 'MORTALITY' }); await p.reload()
  assert.deepEqual(manualView(p.data.dynamicFields), [['inspected', '现场'], ['rate', ''], ['ph', '水质'], ['memo', '']])
  assert.deepEqual(Array.from(p.data.computedFields, row => row.key), ['reference'])
  for (const [key, value] of Object.entries(values)) p.extra(extra(key, value))
  p.input(input('count', '5')); p.input(input('occurred_at', occurredAt))
  await p.refreshReference()
  assert.equal(p.data.calculationSnapshots[0].calculated_value, '4.000')
  p.referenceCorrection(correction('corrected_value', '0'))
  await p.submit()
  assert.equal(h.f.queue.list().length, 0, '缺校正原因不得产生业务命令')
  assert.match(p.data.error, /原因/)
  p.referenceCorrection(correction('reason', '仅校正参考量'))
  await p.submit()
  assert.equal(h.state.writes.length, 1)
  const saved = h.state.writes[0].body
  assert.equal(saved.count, '5'); assert.equal(saved.occurred_at, occurredAt)
  assert.deepEqual(saved.extra_values, values)
  assert.deepEqual(saved.template_ref, { template_id: 'remaining-template', version: 1 })
  assert.deepEqual(saved.calculation_corrections, [{ field_key: 'reference', intake_id: null, corrected_value: '0', reason: '仅校正参考量' }])
  assert(!Object.hasOwn(saved.extra_values, 'reference')); assert(!Object.hasOwn(saved.extra_values, 'harvest_only'))
  assert.equal(h.f.queue.list()[0].state, 'SYNCED')
})

test('daily重开未提交分组草稿保原版本，后台新版不覆盖旧字段或false', async () => {
  const h = setup(), p = page('daily', h.f)
  p.onLoad({ type: 'MORTALITY' }); await p.reload()
  for (const [key, value] of Object.entries(values)) p.extra(extra(key, value))
  p.input(input('occurred_at', occurredAt)); p.onHide()
  h.state.latest = 2
  const reopened = page('daily', h.f)
  reopened.onLoad({ type: 'MORTALITY' }); await reopened.reload()
  assert.equal(reopened.data.selectedTemplate.version, 1)
  assert.deepEqual(manualView(reopened.data.dynamicFields), [['inspected', '现场'], ['rate', ''], ['ph', '水质'], ['memo', '']])
  assert.equal(reopened.data.form.extra_values.inspected, false); assert.equal(reopened.data.form.extra_values.ph, '0')
  assert.equal(reopened.data.form.occurred_at, occurredAt)
  assert.equal(h.state.writes.length, 0); assert.equal(h.f.queue.list().length, 0)
})

test('edit实际Page使用原分组版本，更正参考/输入只产生一笔完整更正', async () => {
  const h = setup(), p = page('edit', h.f)
  h.state.latest = 2; p.id = 'remaining-record'; await p.reload()
  assert.equal(p.data.template.version, 1)
  assert.deepEqual(manualView(p.data.extraFields), [['inspected', '现场'], ['rate', ''], ['ph', '水质'], ['memo', '']])
  p.extra(extra('rate', '3')); p.input(input('reason', '校正现场参考输入'))
  await p.refreshReference()
  assert.equal(p.data.calculationSnapshots[0].calculated_value, '6.000')
  assert.equal(h.state.previewBodies.at(-1).version, 1)
  assert.equal(h.state.previewBodies.at(-1).occurred_at, occurredAt)
  p.referenceCorrection(correction('corrected_value', '0')); await p.correct()
  assert.equal(h.f.queue.list().length, 0); assert.match(p.data.error, /原因/)
  p.referenceCorrection(correction('reason', '保留计算值，另记参考校正'))
  await p.correct()
  assert.equal(h.state.writes.length, 1)
  const saved = h.state.writes[0]
  assert.equal(saved.path, '/records/remaining-record/corrections'); assert.equal(saved.body.expected_version, 3)
  assert.equal(saved.body.production.count, '5'); assert.equal(saved.body.production.occurred_at, occurredAt)
  assert.equal(saved.body.production.template_ref.version, 1)
  assert.deepEqual(saved.body.production.extra_values, { ...values, rate: '3' })
  assert.equal(saved.body.production.calculation_corrections[0].corrected_value, '0')
  assert.equal(h.f.queue.list().length, 1); assert.equal(h.f.queue.list()[0].state, 'SYNCED')
})
