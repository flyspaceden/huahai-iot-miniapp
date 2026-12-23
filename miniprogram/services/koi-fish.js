// 锦鲤“我的鱼”：鱼档案接口封装 + 列表显示换算。路径不带 /organizations/，由 services/api.js 自动加公司前缀。
const enc = encodeURIComponent

// 小程序端先拦住超过 20MB 的照片（后端同口径）。
const MAX_PHOTO_BYTES = 20000000

// 查询串：空值不带；一个参数都没有时不加“?”。
function qs(f, values) { const text = f.query(values); return text === '?' ? '' : text }

const api = {
  options: f => f.api.get('/koi/fish-options'),
  // 分批读：offset 从 0 起，每批 limit 条（后端缺省 50、最多 100）；返回 next_offset 为 null 表示没有下一批了。
  list: (f, { status, unitId, variety, q, sort, offset, limit } = {}) => f.api.get('/koi/fish' + qs(f, {
    status: status || '', unit_id: unitId || '', variety: variety || '', q: q || '', sort: sort || '',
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
  // 品相评分：发起（重试同一次发起沿用同一个 commandId）和读最新结果。
  requestScore: (f, photoId, commandId) => f.api.post('/koi/fish-photos/' + enc(photoId) + '/scores', { command_id: commandId || f.uuid() }),
  score: (f, photoId) => f.api.get('/koi/fish-photos/' + enc(photoId) + '/score'),
}

// 品相评分结果页。
const SCORE_PAGE = '/koi/fish/score/index'
// 还在排队或正在评。
function scorePending(score) { return !!score && (score.state === 'QUEUED' || score.state === 'RUNNING') }
// 照片角标：82 分 / 评分中 / 没法评分 / 评分失败；没评过为空。
function scoreBadge(score) {
  if (!score) return ''
  if (score.state === 'SUCCEEDED') return present(score.score) ? score.score + ' 分' : ''
  if (scorePending(score)) return '评分中'
  if (score.state === 'REJECTED') return '没法评分'
  if (score.state === 'FAILED') return '评分失败'
  return ''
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

// 手机里还要上传的视频项（视频 + 封面）文件大小合计：已同步和需要核对（不会再上传）的不算。
function pendingVideoBytes(items) {
  return (Array.isArray(items) ? items : []).filter(item => isVideoItem(item) && item.state !== 'SYNCED' && item.state !== 'NEEDS_ATTENTION')
    .reduce((sum, item) => sum + (Array.isArray(item.files) ? item.files : []).reduce((n, file) => n + (Number(file && file.size) || 0), 0), 0)
}

// 删本机文件：saveFile 存的用 removeSavedFile，失败再试 unlink；都失败就算了（不影响队列）。
function removeLocal(platform, filePath) {
  let fs
  try { fs = platform && platform.getFileSystemManager && platform.getFileSystemManager() } catch (_) { return }
  if (!fs || !filePath) return
  const unlink = () => { try { if (fs.unlinkSync) fs.unlinkSync(filePath) } catch (_) {} }
  try {
    if (typeof fs.removeSavedFile === 'function') fs.removeSavedFile({ filePath, fail: unlink })
    else unlink()
  } catch (_) { unlink() }
}

// 已同步的视频项：删掉手机里的视频和封面，队列项里标记 released 并去掉 local_path（照片项不动）。
// 队列写入会通知订阅者（详情页会再调这里），用 releasing 防重入。返回本次释放的项数。
let releasing = false
function releaseSyncedVideos(queue, platform) {
  if (releasing || !queue) return 0
  releasing = true
  let count = 0
  try {
    let items
    try { items = queue.list() } catch (_) { return 0 }
    for (const item of items) {
      if (!isVideoItem(item) || item.state !== 'SYNCED' || !Array.isArray(item.files)) continue
      if (!item.files.some(file => file && !file.released)) continue
      const files = item.files.map(file => {
        if (!file || file.released) return file
        removeLocal(platform, file.local_path)
        const kept = { ...file, released: true }
        delete kept.local_path
        return kept
      })
      try { queue.update(item.id, { files }); count++ } catch (_) {}
    }
  } finally { releasing = false }
  return count
}

// 同步页：删除一段“需要核对”的本机视频——先从队列移除，再删手机里的视频和封面。只认视频项。
function discardFailedVideo(queue, platform, id) {
  const item = queue.list().find(x => x.id === id)
  if (!item || !isVideoItem(item) || item.state !== 'NEEDS_ATTENTION') throw new Error('只能删除上传失败的本机视频')
  queue.remove(id)
  for (const file of item.files || []) if (file && !file.released) removeLocal(platform, file.local_path)
}

module.exports = { api, SCORE_PAGE, scoreBadge, scorePending, photoPath, fishLine, fishTitle, photoCaption, thumbOf, MAX_PHOTO_BYTES, rememberFishPool, savedFishPool, checkFishPool, MAX_VIDEO_SECONDS, MAX_VIDEO_BYTES, VIDEO_LIMIT, PENDING_VIDEO_LIMIT_BYTES, durationText, isVideoItem, pendingVideoBytes, releaseSyncedVideos, discardFailedVideo }
