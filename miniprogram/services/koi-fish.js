// 锦鲤“我的鱼”：鱼档案接口封装 + 列表显示换算。路径不带 /organizations/，由 services/api.js 自动加公司前缀。
const enc = encodeURIComponent

// 小程序端先拦住超过 20MB 的照片（后端同口径）。
const MAX_PHOTO_BYTES = 20000000

// 查询串：空值不带；一个参数都没有时不加“?”。
function qs(f, values) { const text = f.query(values); return text === '?' ? '' : text }

const api = {
  options: f => f.api.get('/koi/fish-options'),
  list: (f, { status, unitId, q } = {}) => f.api.get('/koi/fish' + qs(f, { status: status || '', unit_id: unitId || '', q: q || '' })),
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

module.exports = { api, photoPath, fishLine, fishTitle, photoCaption, thumbOf, MAX_PHOTO_BYTES }
