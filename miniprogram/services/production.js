const { actual: validTime } = require('./record-time')
const TYPES = [
  { code: 'FEED', name: '投喂' }, { code: 'MORTALITY', name: '死亡' },
  { code: 'STOCK', name: '放养／进栏／播种' }, { code: 'SUPPLEMENT', name: '补苗／补栏' },
  { code: 'TRANSFER', name: '分塘／转塘／混塘' }, { code: 'HARVEST', name: '分批捕捞／出栏／采收' },
  { code: 'CLOSE_CYCLE', name: '结束本轮' }, { code: 'OBSERVATION', name: '现场观察' }
]
function quantity(value, label, optional = false) {
  const text = String(value ?? '').trim()
  if (optional && !text) return null
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/.test(text) || Number(text) <= 0) throw new Error(label + '须大于零，最多三位小数')
  return text
}
function transferMeasures(line, label) {
  const { count: rawCount, weight_kg: rawWeight } = line || {}
  const count = quantity(rawCount, label + '尾数', true)
  const weight_kg = quantity(rawWeight, label + '重量', true)
  if (!count && !weight_kg) throw new Error(label + '至少填写尾数或重量')
  return { count, weight_kg }
}
function transferQuantitySummary(payload) {
  if (!payload.source) return ''
  const known = value => value !== null && value !== undefined && value !== ''
  const format = line => (known(line.count) ? line.count + ' 尾' : '尾数未知') +
    (known(line.weight_kg) ? ' · ' + line.weight_kg + ' 公斤' : '') +
    (line.measurement_basis === 'ESTIMATED' ? '（估算）' : '')
  const targets = Array.isArray(payload.destinations) ? payload.destinations.filter(Boolean) : []
  return '转出：' + format(payload.source) +
    (targets.length ? '；各塘转入：' + targets.map(format).join('、') : '')
}
function buildEvent(form, context, commandId) {
  const payload = { client_command_id: commandId, record_id: context.recordId, occurred_at: validTime(form.occurred_at), event_type: form.event_type, unit_id: context.unit.unit_id, measurement_basis: form.measurement_basis, note: form.note || '', extra_values: form.extra_values || {} }
  if (form.calculation_corrections && form.calculation_corrections.length) payload.calculation_corrections = form.calculation_corrections.map(value=>({...value}))
  if (context.cycleId) payload.cycle_id = context.cycleId
  if (['STOCK', 'SUPPLEMENT', 'HARVEST', 'MORTALITY'].includes(form.event_type)) {
    payload.count = quantity(form.count, '本次数量', true)
    payload.weight_kg = quantity(form.weight_kg, '人工重量', true)
    if (!payload.count && !payload.weight_kg) throw new Error('请填写本次数量或人工重量')
  }
  if (['STOCK', 'SUPPLEMENT'].includes(form.event_type) && form.alert_standard_id) payload.alert_standard_id = form.alert_standard_id
  if (form.event_type === 'STOCK') {
    if (!form.species_id) throw new Error('请选择物种')
    payload.species_id = form.species_id; payload.batch_id = context.batchId
    payload.supplier_name = form.supplier_name || null; payload.source_reference = form.source_reference || null
  }
  if (form.event_type === 'SUPPLEMENT') {
    if (!form.batch_id) throw new Error('请选择本次补苗对应的原批次')
    payload.batch_id = form.batch_id; payload.supplier_name = form.supplier_name || null; payload.source_reference = form.source_reference || null
  }
  if (form.event_type === 'TRANSFER') {
    if (!context.cycleId) throw new Error('先选择来源塘期')
    payload.source = { cycle_id: context.cycleId, ...transferMeasures(form, '转出塘'), measurement_basis: form.measurement_basis }
    if (!form.destinations.length) throw new Error('至少添加一个目标单元')
    if (new Set(form.destinations.map(line => line.unit_id)).size !== form.destinations.length) throw new Error('同一口塘只能添加一次')
    payload.destinations = form.destinations.map(line => {
      const unit = context.units.find(u => u.unit_id === line.unit_id)
      if (!unit || unit.station_id !== context.unit.station_id || unit.unit_id === context.unit.unit_id) throw new Error('只支持同基地内获授权的其他目标单元')
      return { unit_id: line.unit_id, ...transferMeasures(line, unit.name || '转入塘'), measurement_basis: form.measurement_basis }
    })
  }
  if (form.event_type === 'FEED') {
    if (!form.feeds.length) throw new Error('请选择饲料批号及原领用来源')
    payload.feeds = form.feeds.map(line => ({ issue_line_id: line.issue_line_id, source_binding_revision_id: line.source_binding_revision_id, ...(line.allocation_id ? { allocation_id: line.allocation_id, allocation_revision_id: line.allocation_revision_id } : {}), lot_id: line.lot_id, quantity_kg: quantity(line.quantity_kg, '实际投喂公斤') }))
  }
  if (form.event_type !== 'STOCK' && !context.cycleId && !['OBSERVATION', 'FEED'].includes(form.event_type)) throw new Error('当前没有可用塘期；请先记录本期新放养或选择历史轮次')
  return payload
}
module.exports = { TYPES, quantity, buildEvent, transferMeasures, transferQuantitySummary }
