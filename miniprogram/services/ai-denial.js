// AI 功能被 AI 会员拒绝时的提示和入口（拍照识别、锦鲤评分、质量报告 AI 解读共用）。
// 同步拒绝是 HTTP 402，原因码 AI_NOT_ENTITLED / AI_EXPIRED / AI_QUOTA_EXHAUSTED；拍照识别任务上存的是加了 KB_RECOGNITION_ 前缀的同名码。
// 文字优先用后台回的中文 message，没有才用 labels.js 的兜底。是不是最高权限只看总览接口回的 can_manage：
// 读不到（失败、404、暂不可用）一律当普通成员。普通成员的入口只通往总览页（那里写着“由公司管理员办理”），不进办理页。
const membership = require('./membership')
const { displayError } = require('./labels')

const CODES = ['AI_NOT_ENTITLED', 'AI_EXPIRED', 'AI_QUOTA_EXHAUSTED']
const OVERVIEW_URL = membership.OVERVIEW_URL
// 402 没带中文 message 时 api.js 给的通用文字；遇到它改用按原因码的中文
const GENERIC_MESSAGE = '服务请求失败，请稍后重试'

// 原因码 → 三个 AI_* 之一；不是被拒就回空串
function denialCode(code) {
  const c = typeof code === 'string' ? code.replace(/^KB_RECOGNITION_/, '') : ''
  return CODES.includes(c) ? c : ''
}

// 读一次总览：{ manage, status }；只发这一个所有成员都能发的请求，出错当普通成员、状态未知
async function overview(f) {
  try {
    const data = await membership.fetchOverview(f)
    return { manage: !!data && data.can_manage === true, status: data && typeof data.status === 'string' ? data.status : '' }
  } catch (_) { return { manage: false, status: '' } }
}
// 当前账号能不能办理
async function canManage(f) { return (await overview(f)).manage }

// 入口：最高权限按会员状态去开通 / 加塘 / 加量，普通成员“请联系公司管理员”→ 总览页
function entry(code, manage, status) {
  const e = membership.denialEntry(code, manage, status)
  if (!e) return null
  return { text: e.text, url: e.url || OVERVIEW_URL }
}

// 被拒时显示的文字：后台的中文 message；只有通用兜底时用按原因码的中文
function denialMessage(error, code) {
  const message = error && typeof error.message === 'string' ? error.message : ''
  return message === GENERIC_MESSAGE ? displayError({ reason_code: code }) : displayError(error)
}

// 接口错误 → { message, entryText, entryUrl }；不是 AI 会员拒绝回 null（不发总览请求）
async function denialView(f, error) {
  const code = denialCode(error && error.reason_code)
  if (!code) return null
  const o = await overview(f), e = entry(code, o.manage, o.status)
  return { message: denialMessage(error, code), entryText: e.text, entryUrl: e.url }
}

module.exports = { CODES, OVERVIEW_URL, denialCode, overview, canManage, entry, denialView }
