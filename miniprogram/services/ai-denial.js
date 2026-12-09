// AI 功能被 AI 会员拒绝时的提示和入口（拍照识别、锦鲤评分、质量报告 AI 解读共用）。
// 同步拒绝是 HTTP 402，原因码 AI_NOT_ENTITLED / AI_EXPIRED / AI_QUOTA_EXHAUSTED；拍照识别任务上存的是加了 KB_RECOGNITION_ 前缀的同名码。
// 文字优先用后台回的中文 message，没有才用 labels.js 的兜底。是不是最高权限只看总览接口回的 can_manage：
// 读不到（失败、404、暂不可用）一律当普通成员。普通成员的入口只通往总览页（那里写着“由公司管理员办理”），不进办理页。
const membership = require('./membership')
const { displayError } = require('./labels')

const CODES = ['AI_NOT_ENTITLED', 'AI_EXPIRED', 'AI_QUOTA_EXHAUSTED']
const OVERVIEW_URL = '/membership/index/index'

// 原因码 → 三个 AI_* 之一；不是被拒就回空串
function denialCode(code) {
  const c = typeof code === 'string' ? code.replace(/^KB_RECOGNITION_/, '') : ''
  return CODES.includes(c) ? c : ''
}

// 当前账号能不能办理；只发总览这一个所有成员都能发的请求，出错当不能
async function canManage(f) {
  try { const data = await membership.fetchOverview(f); return !!data && data.can_manage === true } catch (_) { return false }
}

// 入口：最高权限去开通 / 续费 / 加量，普通成员“请联系公司管理员”→ 总览页
function entry(code, manage) {
  const e = membership.denialEntry(code, manage)
  if (!e) return null
  return { text: e.text, url: e.url || OVERVIEW_URL }
}

// 接口错误 → { message, entryText, entryUrl }；不是 AI 会员拒绝回 null（不发总览请求）
async function denialView(f, error) {
  const code = denialCode(error && error.reason_code)
  if (!code) return null
  const e = entry(code, await canManage(f))
  return { message: displayError(error), entryText: e.text, entryUrl: e.url }
}

module.exports = { CODES, OVERVIEW_URL, denialCode, canManage, entry, denialView }
