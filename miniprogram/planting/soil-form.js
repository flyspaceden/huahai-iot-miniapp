// 土壤化验值填写页的校验、提交体和列表显示；最终以后端校验为准。
const { dayOf } = require('./shared')

const FIELDS = [
  { key: 'n_value', label: '碱解氮' },
  { key: 'p_value', label: '有效磷' },
  { key: 'k_value', label: '速效钾' },
]
const MIN_DAY = '2000-01-01', MAX_VALUE = 10000, MAX_INSTITUTION = 80
const NUMBER = /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/

const trim = v => String(v === null || v === undefined ? '' : v).trim()
// 数字键盘可能留下“96.”“05”这样的写法，提交前化成去掉尾零的字符串；空白当没填
const amount = v => { const text = trim(v); return text ? String(Number(text)) : null }

// 校验表单，不合格时抛出中文原因
function validate(form, now = Date.now()) {
  const day = trim(form.sampled_on)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('请选采样日期')
  if (day > dayOf(now)) throw new Error('采样日期不能晚于今天')
  if (day < MIN_DAY) throw new Error('采样日期不能早于 2000 年')
  const filled = FIELDS.filter(field => trim(form[field.key]))
  if (!filled.length) throw new Error('氮、磷、钾至少填一项')
  for (const { key, label } of filled) {
    const text = trim(form[key])
    if (!NUMBER.test(text)) throw new Error(label + '请填数字，最多两位小数')
    if (!(Number(text) > 0)) throw new Error(label + '要大于 0，没检出就留空')
    if (Number(text) > MAX_VALUE) throw new Error(label + '不能超过 ' + MAX_VALUE)
  }
  if (trim(form.institution).length > MAX_INSTITUTION) throw new Error('检测机构最多 ' + MAX_INSTITUTION + ' 字')
}

// 提交体：带 version 的是改已有的一条（整条给全，含状态），不带的是新填
function buildBody(form, clientCommandId) {
  const body = { client_command_id: clientCommandId }
  if (form.version) body.expected_version = form.version
  body.sampled_on = trim(form.sampled_on)
  for (const { key } of FIELDS) body[key] = amount(form[key])
  body.institution = trim(form.institution) || null
  if (form.version) body.status = form.status
  return body
}

function entryView(row) {
  return {
    entry_id: row.entry_id,
    version: row.version,
    status: row.status,
    sampled_on: row.sampled_on,
    n_value: row.n_value, p_value: row.p_value, k_value: row.k_value,
    institution: row.institution || '',
    inactive: row.status === 'INACTIVE',
    cells: FIELDS.map(({ key, label }) => ({ key, label, text: trim(row[key]) || '未检' })),
  }
}

// 一条记录里能改的几项，化成表单用的字符串
const formOf = row => ({ sampled_on: row.sampled_on, n_value: row.n_value || '', p_value: row.p_value || '', k_value: row.k_value || '', institution: row.institution || '' })

const MERGE_FIELDS = [{ key: 'sampled_on', label: '采样日期' }, ...FIELDS, { key: 'institution', label: '检测机构' }]
const isAmount = key => FIELDS.some(field => field.key === key)
const same = (key, a, b) => isAmount(key) ? amount(a) === amount(b) : trim(a) === trim(b)
// 别人先改过：自己没动过的项换成最新值，动过的保留自己的输入。
// form 现在的表单、base 点“修改”时的原始值、latest 最新值；changed 写明两人都改了、又不一样的项。
function merge(form, base, latest) {
  const merged = {}, changed = []
  for (const { key, label } of MERGE_FIELDS) {
    const touched = !same(key, form[key], base[key])
    merged[key] = touched ? form[key] : latest[key]
    if (touched && !same(key, latest[key], base[key]) && !same(key, latest[key], form[key])) changed.push(trim(latest[key]) ? label + '已被改成 ' + trim(latest[key]) : label + '已被清空')
  }
  return { form: merged, changed }
}

module.exports = { FIELDS, MIN_DAY, MAX_INSTITUTION, validate, buildBody, entryView, formOf, merge }
