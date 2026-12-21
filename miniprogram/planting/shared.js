// 种植记录分包共用：类型名、提交体、显示换算；预警措施名和标题沿用主包 services/alerts（不复制）。
// 记录不能改，只能作废后重记；时间一律北京时间。
const { measuresFor, titleOf, MEASURE_LABELS } = require('../services/alerts')

// 与后端 planting_records.TYPE_LABELS 一致（顺序即页面上的顺序）
const TYPES = [
  { code: 'FERTILIZE', label: '施肥' },
  { code: 'IRRIGATE', label: '灌溉' },
  { code: 'SPRAY', label: '打药' },
  { code: 'PRUNE', label: '修剪' },
  { code: 'HARVEST', label: '采收' },
  { code: 'PATROL', label: '巡园' },
]
const TYPE_LABELS = TYPES.reduce((all, t) => { all[t.code] = t.label; return all }, {})
const LIMITS = { note: 300, material_name: 30, material_amount: 20, photos: 9 }
const BACKFILL_DAYS = 30, FUTURE_SKEW_MS = 5 * 60000
const VOID_CONFIRM = '作废后不能恢复，保险公司和报告里都不会再显示这条记录'

// 只有施肥和打药能填“用了什么、用量”
const needsMaterial = type => type === 'FERTILIZE' || type === 'SPRAY'

const pad = n => String(n).padStart(2, '0')
const bj = ms => new Date(ms + 8 * 3600000)
// 北京时间的日期 / 时分（给 picker 用）
function dayOf(ms) { const d = bj(ms); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) }
function timeOf(ms) { const d = bj(ms); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) }
// 页面上选的北京时间 → 带时区的时间字符串（同一表单每次换算结果一样，重试时内容不变）
function occurredAt(day, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || '')) || !/^\d{2}:\d{2}$/.test(String(time || ''))) return ''
  return day + 'T' + time + ':00+08:00'
}
function display(value, now = Date.now()) {
  const t = Date.parse(value)
  if (!Number.isFinite(t)) return ''
  const d = bj(t), today = bj(now)
  const hm = pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes())
  const md = (d.getUTCMonth() + 1) + '月' + d.getUTCDate() + '日 ' + hm
  return d.getUTCFullYear() === today.getUTCFullYear() ? md : d.getUTCFullYear() + '年' + md
}

const trim = v => String(v === null || v === undefined ? '' : v).trim()
// 校验表单，不合格时抛出中文原因
function validate(form, now = Date.now()) {
  if (!TYPE_LABELS[form.record_type]) throw new Error('请选做了什么')
  const at = Date.parse(occurredAt(form.day, form.time))
  if (!Number.isFinite(at)) throw new Error('请选时间')
  if (at > now + FUTURE_SKEW_MS) throw new Error('时间不能晚于现在')
  if (at < now - BACKFILL_DAYS * 86400000) throw new Error('只能补记最近 30 天内的记录')
  if (trim(form.note).length > LIMITS.note) throw new Error('说明最多 ' + LIMITS.note + ' 字')
  if (needsMaterial(form.record_type)) {
    if (trim(form.material_name).length > LIMITS.material_name) throw new Error('“用了什么”最多 ' + LIMITS.material_name + ' 字')
    if (trim(form.material_amount).length > LIMITS.material_amount) throw new Error('“用量”最多 ' + LIMITS.material_amount + ' 字')
  }
  const photos = form.photo_ids || []
  if (photos.length > LIMITS.photos) throw new Error('照片最多 ' + LIMITS.photos + ' 张')
  if (new Set(photos).size !== photos.length) throw new Error('照片不能重复')
}

// 提交体：空白按没填；不是施肥 / 打药不带用料用量；occurred_at 用表单换算好的（day + time），或直接给的 occurred_at
function buildBody(form, clientCommandId) {
  const material = needsMaterial(form.record_type)
  const body = {
    client_command_id: clientCommandId,
    record_type: form.record_type,
    occurred_at: form.occurred_at || occurredAt(form.day, form.time),
    photo_ids: (form.photo_ids || []).slice(),
  }
  const note = trim(form.note)
  if (note) body.note = note
  if (material && trim(form.material_name)) body.material_name = trim(form.material_name)
  if (material && trim(form.material_amount)) body.material_amount = trim(form.material_amount)
  return body
}

// 同样内容重试时沿用同一个命令编号（网络断了再点不会记两条）；内容改了或成功、被明确拒绝后换新号。
// build 换成别的提交体也能用；target 是要改的那条记录（编号在路径里、不在提交体里时传），换了记录就换新号。
function commandHolder(uuid, build = buildBody) {
  let held = null
  return {
    body(form, target = '') {
      const draft = build(form, '')
      const key = target + JSON.stringify(draft)
      if (!held || held.key !== key) held = { key, id: uuid() }
      return { ...draft, client_command_id: held.id }
    },
    settle() { held = null },
    failed(error) { if (error && error.status && error.status < 500 && error.status !== 408) held = null },
  }
}

function recordView(row, now = Date.now()) {
  const photos = (row.photos || []).filter(p => p && p.photo_id)
  return {
    record_id: row.record_id,
    title: row.type_label || TYPE_LABELS[row.record_type] || '种植记录',
    timeText: display(row.occurred_at, now),
    note: row.note || '',
    materialText: [row.material_name, row.material_amount].filter(Boolean).join(' · '),
    photoIds: photos.map(p => p.photo_id),
    photoText: photos.length ? photos.length + ' 张照片' : '',
    recorder: row.recorder_name || '',
    voided: row.voided === true,
    // 能不能作废看后端的 can_void（本人或公司管理员、有记录权限、没作废）；旧接口没有这个字段时按没作废显示，后端把关
    canVoid: row.voided !== true && (row.can_void === undefined ? true : row.can_void === true),
  }
}

module.exports = { TYPES, TYPE_LABELS, LIMITS, VOID_CONFIRM, needsMaterial, measuresFor, titleOf, MEASURE_LABELS, dayOf, timeOf, occurredAt, display, validate, buildBody, commandHolder, recordView }
