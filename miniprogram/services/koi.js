// 锦鲤鱼池：接口封装 + 看板显示换算。路径不带 /organizations/，由 services/api.js 自动加公司前缀。
const enc = encodeURIComponent

const api = {
  pools: f => f.api.get('/koi/pools'),
  board: (f, unitId) => f.api.get('/units/' + enc(unitId) + '/koi/board'),
  indicator: (f, unitId, key, range) => f.api.get('/units/' + enc(unitId) + '/koi/indicators/' + enc(key) + f.query({ range: range || '1d' })),
  submitManual: (f, unitId, body) => f.api.post('/units/' + enc(unitId) + '/koi/manual-readings', body),
  manualList: (f, unitId, indicator, limit = 20) => f.api.get('/units/' + enc(unitId) + '/koi/manual-readings' + f.query({ indicator: indicator || '', limit })),
  // 作废同一条记录重试时应传同一个 commandId，保证不重复作废。
  voidManual: (f, readingId, commandId) => f.api.post('/koi/manual-readings/' + enc(readingId) + '/voids', { command_id: commandId || f.uuid() }),
}

const LEVELS = { GREAT: { text: '优秀', tone: 'ok' }, OK: { text: '正常', tone: 'info' }, WARN: { text: '注意', tone: 'warn' }, DANGER: { text: '危险', tone: 'crit' } }
function levelView(level) { return { ...(LEVELS[level] || { text: '', tone: 'muted' }) } }

// 一个指标格子：只有 state==='OK' 才显示读数和档位；其他状态显示“—”和后端给的状态文字。
function tileView(item = {}) {
  const ok = item.state === 'OK', level = levelView(ok ? item.level : null)
  const value = item.value_text !== undefined && item.value_text !== null && item.value_text !== '' ? String(item.value_text) : item.value !== undefined && item.value !== null ? String(item.value) : '—'
  return {
    key: item.key || '',
    name: item.name || '',
    unit: item.unit || '',
    valueText: ok ? value : '—',
    pillText: ok ? (level.text || '不评级') : (item.state_text || ''),
    tone: level.tone,
    hint: item.source === 'MANUAL' ? '手工' : '',
  }
}

// 每组标题右边的小字说明。
const GROUP_HINTS = { core: '探头自动监测', important: '装了探头就有读数', stability: '系统自动算', manual: '试剂盒测完填数' }

// 摘要生成时间按北京时间显示“时:分”。
function clockText(value) {
  const time = Date.parse(value || '')
  if (!Number.isFinite(time)) return ''
  const d = new Date(time + 8 * 3600 * 1000), pad = n => String(n).padStart(2, '0')
  return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes())
}

// 摘要还没有时的说明：核心指标一个探头读数都没有（还没接探头）时说明摘要要等接上探头，否则照常说“还没生成”
const SUMMARY_PENDING = '今天的摘要还没生成'
const SUMMARY_NEEDS_PROBE = '每天 6 点后生成，接上探头才有'
function boardView(board = {}) {
  const s = board.summary
  const core = (board.groups || []).find(g => g && g.key === 'core') || {}
  const probed = (core.items || []).some(i => i && i.source === 'PROBE')
  return {
    summaryHint: s && s.text ? '' : (probed ? SUMMARY_PENDING : SUMMARY_NEEDS_PROBE),
    groups: (board.groups || []).map(g => ({ key: g.key, title: g.title || '', hint: GROUP_HINTS[g.key] || '', tiles: (g.items || []).map(tileView) })),
    summary: s && s.text ? { text: s.text, ai: s.source === 'AI', timeText: clockText(s.generated_at), date: s.date || '' } : null,
    // 提示条：WARN/DANGER 用警示色；OK 级（如低温越冬提醒）不算故障，用蓝色
    notices: (board.notices || []).map(n => ({ key: n.key, text: n.text || '', tone: n.level === 'DANGER' ? 'crit' : n.level === 'WARN' ? 'warn' : 'info' })),
  }
}

// 记住上次看的鱼池；记的鱼池不在列表里就取第一个，列表为空返回 null。
function recallPoolFrom(savedUnitId, pools) {
  const list = Array.isArray(pools) ? pools : []
  if (!list.length) return null
  return list.some(p => p.unit_id === savedUnitId) ? savedUnitId : list[0].unit_id
}
const poolKey = orgId => 'koi:pool:' + orgId
function storage() { return typeof wx !== 'undefined' && wx && typeof wx.getStorageSync === 'function' ? wx : null }
function rememberPool(orgId, unitId) {
  const s = storage()
  if (!s || !orgId) return
  try { s.setStorageSync(poolKey(orgId), unitId) } catch (_) { /* 记不住只影响下次默认鱼池，不影响当前显示。 */ }
}
function recallPool(orgId, pools) {
  const s = storage()
  let saved = null
  if (s && orgId) { try { saved = s.getStorageSync(poolKey(orgId)) || null } catch (_) { saved = null } }
  return recallPoolFrom(saved, pools)
}

module.exports = { api, levelView, tileView, boardView, recallPoolFrom, rememberPool, recallPool, GROUP_HINTS }
