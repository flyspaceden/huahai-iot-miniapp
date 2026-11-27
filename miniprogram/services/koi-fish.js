// 锦鲤“我的鱼”：鱼档案接口封装 + 列表显示换算。路径不带 /organizations/，由 services/api.js 自动加公司前缀。
const enc = encodeURIComponent

// 小程序端先拦住超过 20MB 的照片（后端同口径）。
const MAX_PHOTO_BYTES = 20000000

// 查询串：空值不带；一个参数都没有时不加“?”。
function qs(f, values) { const text = f.query(values); return text === '?' ? '' : text }

const api = {
  options: f => f.api.get('/koi/fish-options'),
  // 分批读：offset 从 0 起，每批 limit 条（后端缺省 50、最多 100）；返回 next_offset 为 null 表示没有下一批了。
  list: (f, { status, unitId, variety, q, offset, limit } = {}) => f.api.get('/koi/fish' + qs(f, {
    status: status || '', unit_id: unitId || '', variety: variety || '', q: q || '',
    offset: Number.isInteger(offset) && offset >= 0 ? offset : '', limit: Number.isInteger(limit) && limit > 0 ? limit : '',
  })),
  create: (f, body) => f.api.post('/koi/fish', body),
  detail: (f, id) => f.api.get('/koi/fish/' + enc(id)),
  updateProfile: (f, id, body) => f.api.post('/koi/fish/' + enc(id) + '/profile', body),
  move: (f, id, body) => f.api.post('/koi/fish/' + enc(id) + '/moves', body),
  setStatus: (f, id, body) => f.api.post('/koi/fish/' + enc(id) + '/status', body),
  addShow: (f, id, body) => f.api.post('/koi/fish/' + enc(id) + '/shows', body),
  // 作废同一条记录重试时应传同一个 commandId，保证不重复作废。
  voidShow: (f, showId, commandId) => f.api.post('/koi/fish-shows/' + enc(showId) + '/voids', { command_id: commandId || f.uuid() }),
  voidPhoto: (f, photoId, commandId) => f.api.post('/koi/fish-photos/' + enc(photoId) + '/voids', { command_id: commandId || f.uuid() }),
  setLength: (f, photoId, body) => f.api.post('/koi/fish-photos/' + enc(photoId) + '/length', body),
  // body 含 command_id、confirm_code（这条鱼的编号）。
  deleteFish: (f, id, body) => f.api.post('/koi/fish/' + enc(id) + '/deletion', body),
}

// 离线队列提交鱼照片用的路径。
const photoPath = fishId => '/koi/fish/' + enc(fishId) + '/photos'

const SEX_LABELS = { MALE: '雄', FEMALE: '雌' }
const present = v => v !== undefined && v !== null && v !== ''
// 体长：48.0 显示 48，30.5 显示 30.5。
const cmText = v => { const n = Number(v); return present(v) && Number.isFinite(n) ? String(n) + ' cm' : '' }

// 卡片第二行：“2025 年生 · 雌 · 1号锦鲤池 · 体长 48 cm”，缺哪项省哪项；鱼池已停用时池名后加“（已停用）”。
function fishLine(row = {}) {
  const parts = []
  if (present(row.birth_year)) parts.push(row.birth_year + ' 年生')
  if (SEX_LABELS[row.sex]) parts.push(SEX_LABELS[row.sex])
  if (present(row.unit_name)) parts.push(row.unit_name + (row.unit_active === false ? '（已停用）' : ''))
  const length = cmText(row.latest_length_cm)
  if (length) parts.push('体长 ' + length)
  return parts.join(' · ')
}

// 卡片标题：“K-012 · 紅白”。
function fishTitle(row = {}) { return [row.code, row.variety_label].filter(present).join(' · ') }

// 成长记录里一张照片的说明：拍摄年月（北京时间）+ 体长。
function photoCaption(photo = {}) {
  const time = Date.parse(photo.taken_at || '')
  let date = ''
  if (Number.isFinite(time)) { const d = new Date(time + 8 * 3600 * 1000); date = d.getUTCFullYear() + '/' + String(d.getUTCMonth() + 1).padStart(2, '0') }
  return { date, note: cmText(photo.length_cm) }
}

// 显示用的图：有小图用小图，没有用原图。
function thumbOf(photo) { return (photo && (photo.thumb_asset_id || photo.asset_id)) || '' }

// 鱼列表的鱼池筛选按公司记住（照 services/koi.js 的 rememberPool / recallPool）；品种不记。
const fishPoolKey = orgId => 'koi:fish-pool:' + orgId
function storage() { return typeof wx !== 'undefined' && wx && typeof wx.getStorageSync === 'function' ? wx : null }
function rememberFishPool(orgId, unitId) {
  const s = storage()
  if (!s || !orgId) return
  try { s.setStorageSync(fishPoolKey(orgId), unitId || '') } catch (_) { /* 记不住只影响下次默认鱼池，不影响当前显示。 */ }
}
// 只读记下的值（不核对是否还在选项里）；核对由 checkFishPool 做。
function savedFishPool(orgId) {
  const s = storage()
  if (!s || !orgId) return ''
  try { return s.getStorageSync(fishPoolKey(orgId)) || '' } catch (_) { return '' }
}
// 记下的鱼池不在当前选项里（停用或移出负责范围）：回到“全部鱼池”并清掉记忆。
function checkFishPool(orgId, unitId, pools) {
  if (!unitId) return ''
  if ((Array.isArray(pools) ? pools : []).some(p => p && p.unit_id === unitId)) return unitId
  rememberFishPool(orgId, '')
  return ''
}

// 鱼的视频：时长上限 30 秒、单个文件 20MB、每条鱼最多 10 段有效视频、手机里待上传视频合计 100MB。
const MAX_VIDEO_SECONDS = 30
const MAX_VIDEO_BYTES = 20000000
const VIDEO_LIMIT = 10
const PENDING_VIDEO_LIMIT_BYTES = 100 * 1024 * 1024

// 时长显示：18 → "0:18"。
function durationText(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0')
}

// 离线队列里的一段鱼视频：登记到某条鱼的 photoPath，且 media_kind 是 VIDEO。
const PHOTO_PATH = /^\/koi\/fish\/[^/]+\/photos$/
function isVideoItem(item) {
  return !!item && item.kind === 'record' && typeof item.path === 'string' && PHOTO_PATH.test(item.path) && !!item.payload && item.payload.media_kind === 'VIDEO'
}

// 手机里还没同步的视频项（视频 + 封面）文件大小合计。
function pendingVideoBytes(items) {
  return (Array.isArray(items) ? items : []).filter(item => isVideoItem(item) && item.state !== 'SYNCED')
    .reduce((sum, item) => sum + (Array.isArray(item.files) ? item.files : []).reduce((n, file) => n + (Number(file && file.size) || 0), 0), 0)
}

module.exports = { api, photoPath, fishLine, fishTitle, photoCaption, thumbOf, MAX_PHOTO_BYTES, rememberFishPool, savedFishPool, checkFishPool, MAX_VIDEO_SECONDS, MAX_VIDEO_BYTES, VIDEO_LIMIT, PENDING_VIDEO_LIMIT_BYTES, durationText, isVideoItem, pendingVideoBytes }
