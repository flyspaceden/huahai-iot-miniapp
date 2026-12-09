// AI 拍照识别：接口请求（约定 §3）+ Job 整理成页面数据（约定 §4）+ 轮询节奏（约定 §5）。
// 纯函数模块，不引用 wx、不读 config；页面经 clock 取时间和定时器，测试可替换。
// 可能性只给文字标签，接口多给的置信度、百分比、模型名等字段一律不放进页面数据。
const speciesKnowledge = require('./species-knowledge')
const { displayError } = require('./labels')
const aiDenial = require('./ai-denial')

const DISCLAIMER = 'AI 识别结果仅供参考，请结合现场检查确认'
const MAX_IMAGES = 3
const NOTE_MAX = 200
const NAME_MAX = 60
const MAX_BYTES = 20000000
const POLL_TIMEOUT_TEXT = '仍在识别，可稍后在识别记录里查看'

const PENDING_STATES = ['QUEUED', 'RUNNING']
const LIKELIHOOD = { HIGH: '可能性较高', MEDIUM: '可能性中等', LOW: '可能性较低' }
const LIKELIHOOD_LABELS = Object.values(LIKELIHOOD)
const OUTCOME_TEXT = { NO_MATCH: '库里没有匹配的', UNCLEAR: '照片看不清或不像病害照片，建议重拍' }
const IMAGE_KIND = { PHONE_PHOTO: '手机照片', MICROSCOPE: '显微照片', UNKNOWN: '看不出' }
const VERDICT = { CORRECT: '说对了', WRONG: '说错了' }
const ERROR_TEXT = {
  KB_RECOGNITION_DISABLED: 'AI 识别暂未开放',
  KB_RECOGNITION_UNIT_NOT_FOUND: '这个塘现在看不到了，请重新选择',
  KB_RECOGNITION_SPECIES_INVALID: '品种无效，请重新选择',
  KB_RECOGNITION_ASSET_INVALID: '照片未通过校验，请重新选择照片',
  KB_RECOGNITION_NOTE_TOO_LONG: '备注不能超过 200 字',
  KB_RECOGNITION_NOT_REVIEWABLE: '这条记录还不能判断',
  KB_RECOGNITION_ANSWER_INVALID: '所选答案无效，请重新选择',
  KB_RECOGNITION_PLATFORM_READONLY: '平台账号只能查看和判断，不能发起识别',
  // 同一幂等编号内容不同：页面提示后要换一个新的幂等编号再提交
  COMMAND_PAYLOAD_CONFLICT: '这次提交和上一次内容不一致，请重试',
  NETWORK_ERROR: '网络不通，照片还在页面上，联网后再试',
}

// 识别进程被 AI 会员拒绝而结束的任务：后台存 KB_RECOGNITION_AI_* 码，message 给的就是 labels.js 里这三个码的兜底文字
// （认任务上的 error_code；只有任务根本没带 error_code 字段的旧数据才按 message 认）
const aiDenialText = code => displayError({ reason_code: code })
const AI_DENIAL_MESSAGES = aiDenial.CODES.map(aiDenialText)

const list = value => Array.isArray(value) ? value : []
const str = value => typeof value === 'string' ? value : ''
const obj = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
const enc = encodeURIComponent

// 页面一律经它取时间和定时器
const clock = { now: () => Date.now(), later: (fn, ms) => setTimeout(fn, ms), cancel: id => clearTimeout(id) }

// 本地权限码只决定要不要请求配置；显示什么以配置里的 caps 为准
function mayAsk(permissions) {
  const p = obj(permissions)
  return p['kb_recognition.create'] === true || p['kb_recognition.review'] === true
}

// 配置；旧后端没有这个接口（404）时返回 null
async function getConfig(api) {
  let result
  try { result = await api.get('/kb-recognition/config') } catch (error) { if (error && error.status === 404) return null; throw error }
  const data = obj(result), caps = obj(data.caps)
  const max = Number.isInteger(data.max_images) && data.max_images > 0 ? Math.min(data.max_images, MAX_IMAGES) : MAX_IMAGES
  return {
    enabled: data.enabled === true,
    maxImages: max,
    species: list(data.species).filter(item => item && typeof item.key === 'string' && item.key && typeof item.name === 'string' && item.name).map(item => ({ key: item.key, name: item.name })),
    disclaimer: str(data.disclaimer) || DISCLAIMER,
    caps: { create: caps.create === true, review: caps.review === true },
  }
}

// 发起识别；unitId 为空、备注为空时不放进请求体
function createJob(api, { clientJobId, speciesKey, assetIds, unitId, note } = {}) {
  const body = { client_job_id: clientJobId, species_key: speciesKey, asset_ids: list(assetIds).slice() }
  if (unitId) body.unit_id = unitId
  const text = str(note).trim()
  if (text) body.note = text
  return api.post('/kb-recognition-jobs', body)
}

const FILTERS = { mine: 'scope=mine', all: 'scope=all', pending: 'scope=all&state=SUCCEEDED&reviewed=no' }
async function listJobs(api, { filter = 'mine', cursor } = {}) {
  let query = (FILTERS[filter] || FILTERS.mine) + '&limit=20'
  if (cursor) query += '&cursor=' + enc(cursor)
  const result = obj(await api.get('/kb-recognition-jobs?' + query))
  return { items: list(result.items).filter(item => item && typeof item === 'object'), nextCursor: str(result.next_cursor) || null }
}

const getJob = (api, jobId) => api.get('/kb-recognition-jobs/' + enc(jobId))
const retryJob = (api, jobId, clientJobId) => api.post('/kb-recognition-jobs/' + enc(jobId) + '/retry', { client_job_id: clientJobId })
function reviewJob(api, jobId, { clientCommandId, verdict, answer } = {}) {
  const body = { client_command_id: clientCommandId, verdict }
  if (answer) body.answer = answer
  return api.post('/kb-recognition-jobs/' + enc(jobId) + '/reviews', body)
}

// 排队中、识别中都算等待；RUNNING 回到 QUEUED（自动换后备模型）仍是等待，继续轮询
const isPending = job => !!job && PENDING_STATES.includes(job.state)
// 前 60 秒每 1 秒、之后每 3 秒、满 180 秒停止（null）
function pollDelay(elapsedMs) {
  if (elapsedMs < 60000) return 1000
  if (elapsedMs < 180000) return 3000
  return null
}

// 按 UTC+8 固定换算，不依赖机器时区
function formatTime(iso) {
  const ms = typeof iso === 'string' && iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms + 8 * 3600 * 1000), pad = n => String(n).padStart(2, '0')
  return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

function detailRoute(speciesKey, entryId) {
  if (speciesKey === 'fish') return '/pages/knowledge/pathogen?id=' + enc(entryId)
  if (speciesKey === 'koi') return '/koi/disease/detail/index?id=' + enc(entryId)
  return '/pages/knowledge/species?species=' + enc(speciesKey) + '&id=' + enc(entryId)
}

// 可能性标签：只认三个文字标签；接口给的标签不认识时按 likelihood 换算，仍不认识就丢掉该候选
function likelihoodLabel(item) {
  const label = str(item.likelihood_label)
  if (LIKELIHOOD_LABELS.includes(label)) return label
  return LIKELIHOOD[item.likelihood] || ''
}

function candidateView(item) {
  const speciesKey = str(item.species_key), entryId = str(item.entry_id), label = likelihoodLabel(item)
  if (!speciesKey || !entryId || !label) return null
  const detailAvailable = item.detail_available === true
  return { key: speciesKey + ':' + entryId, speciesKey, entryId, name: str(item.name) || entryId, latin: str(item.latin), likelihoodLabel: label,
    reason: str(item.reason), thumb: str(item.thumb), detailAvailable, route: detailAvailable ? detailRoute(speciesKey, entryId) : '' }
}

function answerText(answer) {
  const a = obj(answer)
  if (a.type === 'ENTRY') return str(a.name) || str(a.entry_id)
  if (a.type === 'NOT_IN_LIBRARY') return str(a.name) ? '库里没有：' + a.name : '库里没有'
  if (a.type === 'UNCLEAR') return '照片看不清'
  return ''
}

function reviewView(review) {
  if (!review || typeof review !== 'object') return null
  const name = str(review.reviewer_name), time = formatTime(review.reviewed_at)
  const who = review.reviewer_origin === 'PLATFORM' ? '平台专家 ' + name : name
  return { verdictText: VERDICT[review.verdict] || '', answerText: answerText(review.answer), whoText: time ? who + ' · ' + time : who }
}

function byText(createdBy) {
  const c = obj(createdBy)
  return c.is_me === true ? '我' : str(c.name)
}

// Job → 页面数据（只按白名单取字段）
function jobView(job) {
  const j = obj(job), result = j.state === 'SUCCEEDED' ? obj(j.result) : {}, caps = obj(j.caps)
  const pending = isPending(j), outcome = str(result.outcome)
  const deniedCode = pending ? '' : aiDenial.denialCode(j.error_code), message = str(j.message) || (deniedCode ? aiDenialText(deniedCode) : '')
  return {
    jobId: str(j.job_id),
    speciesKey: str(j.species_key), speciesName: str(j.species_name),
    unitName: str(j.unit_name), note: str(j.note),
    state: str(j.state), stateLabel: str(j.state_label) || '状态待核对', pending,
    message,
    // 被 AI 会员拒绝：结果页把这句话当标题，不显示“识别失败”
    aiDenied: !pending && j.state !== 'SUCCEEDED' && (!!deniedCode || (j.error_code === undefined && AI_DENIAL_MESSAGES.includes(message))),
    createdText: formatTime(j.created_at), byText: byText(j.created_by), retryOf: str(j.retry_of) || null,
    images: list(j.images).filter(item => item && typeof item.asset_id === 'string' && item.asset_id).map(item => ({ index: Number.isInteger(item.index) ? item.index : 0, assetId: item.asset_id })),
    outcome,
    imageKindLabel: IMAGE_KIND[result.image_kind] || '',
    candidates: outcome === 'CANDIDATES' ? list(result.candidates).filter(item => item && typeof item === 'object').map(candidateView).filter(Boolean) : [],
    outcomeText: OUTCOME_TEXT[outcome] || '',
    noMatchReason: str(result.no_match_reason),
    // 须报告疫病的黄框文字：只在有候选时显示，后端给什么显示什么
    reportNotice: outcome === 'CANDIDATES' ? str(result.report_notice) : '',
    review: reviewView(j.review),
    caps: { retry: caps.retry === true, review: caps.review === true },
  }
}

// 记录列表一行
function listRowView(job) {
  const v = jobView(job)
  let summary
  if (v.pending) summary = v.message || v.stateLabel
  else if (v.state === 'SUCCEEDED') summary = v.candidates.length ? v.candidates.map(item => item.name + '（' + item.likelihoodLabel + '）').join('、') : v.outcomeText || v.stateLabel
  else summary = v.message || v.stateLabel
  // 被 AI 会员拒绝的任务不写“识别失败”，摘要用后台的中文提示
  return { jobId: v.jobId, title: v.speciesName || v.speciesKey, stateLabel: v.aiDenied ? '' : v.stateLabel, aiDenied: v.aiDenied, summary, createdText: v.createdText, unitName: v.unitName, byText: v.byText,
    reviewTag: v.review ? v.review.verdictText : v.state === 'SUCCEEDED' ? '待判断' : '' }
}

// 判错时可选的条目：鱼类取 /knowledge 第一页的病原，锦鲤取锦鲤病害库，其他品种取品种详情
async function entryOptions(api, speciesKey) {
  if (speciesKey === 'fish') {
    const result = obj(await api.get('/knowledge')), pathogens = obj(result.pathogens)
    return list(pathogens.entries).filter(item => item && typeof item.id === 'string' && item.id && item.name).map(item => ({ entryId: item.id, name: String(item.name), sub: str(item.latin) }))
  }
  if (speciesKey === 'koi') {
    const result = obj(await api.get('/koi/disease-knowledge'))
    return list(result.entries).filter(item => item && typeof item.id === 'string' && item.id && typeof item.name === 'string' && item.name).map(item => ({ entryId: item.id, name: item.name, sub: str(item.latin) }))
  }
  const guide = await speciesKnowledge.fetch(api, speciesKey)
  return speciesKnowledge.listView(guide).entries.map(item => ({ entryId: item.id, name: item.name, sub: item.sub }))
}

// 判错答案；不合格时抛中文提示
function buildAnswer({ type, speciesKey, entryId, name } = {}) {
  if (type === 'ENTRY') {
    if (!str(speciesKey) || !str(entryId)) throw new Error('请选择一个条目')
    return { type: 'ENTRY', species_key: speciesKey, entry_id: entryId }
  }
  if (type === 'NOT_IN_LIBRARY') {
    const text = str(name).trim()
    if (!text || text.length > NAME_MAX) throw new Error('请填写名称（1～60 字）')
    return { type: 'NOT_IN_LIBRARY', name: text }
  }
  if (type === 'UNCLEAR') return { type: 'UNCLEAR' }
  throw new Error('请选择正确答案')
}

function errorText(error) {
  const code = error && typeof error === 'object' ? error.reason_code : ''
  if (code && Object.prototype.hasOwnProperty.call(ERROR_TEXT, code)) return ERROR_TEXT[code]
  return displayError(error)
}

module.exports = {
  DISCLAIMER, MAX_IMAGES, NOTE_MAX, NAME_MAX, MAX_BYTES, POLL_TIMEOUT_TEXT,
  clock, mayAsk, getConfig, createJob, listJobs, getJob, retryJob, reviewJob,
  isPending, pollDelay, jobView, listRowView, detailRoute, entryOptions, buildAnswer, errorText, formatTime,
}
