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

// 鱼池状态文字：有危险说“N 项危险”，否则有注意说“N 项注意”，都没有说“正常”；tone 给样式取色。
function poolStatus(pool = {}) {
  const danger = Number(pool.danger) || 0, warn = Number(pool.warn) || 0
  if (danger > 0) return { text: danger + ' 项危险', tone: 'crit' }
  if (warn > 0) return { text: warn + ' 项注意', tone: 'warn' }
  return { text: '正常', tone: 'muted' }
}
// 鱼池列表排序：有危险的在前，再有注意的，再正常的；同档保持接口顺序（稳定排序，不改原数组）。
function poolRank(pool = {}) { return (Number(pool.danger) || 0) > 0 ? 0 : (Number(pool.warn) || 0) > 0 ? 1 : 2 }
function sortPools(pools) {
  const list = Array.isArray(pools) ? pools : []
  return list.map((pool, index) => ({ pool, index, rank: poolRank(pool) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(x => x.pool)
}
// 按池名包含匹配：忽略首尾空格和大小写；搜索词为空返回全部（新数组）。
function filterPools(pools, query) {
  const list = Array.isArray(pools) ? pools : []
  const q = String(query === undefined || query === null ? '' : query).trim().toLowerCase()
  if (!q) return list.slice()
  return list.filter(p => String((p && p.name) || '').toLowerCase().includes(q))
}
// 鱼池超过这个数量时，选择面板顶部才出现搜索框。
const POOL_SEARCH_THRESHOLD = 8

// 收起的指标组标题旁的摘要：按格子 tone 数 crit（危险）和 warn（注意）；都没有返回空串。
function groupAlertText(tiles) {
  const list = Array.isArray(tiles) ? tiles : []
  const crit = list.filter(t => t && t.tone === LEVELS.DANGER.tone).length
  const warn = list.filter(t => t && t.tone === LEVELS.WARN.tone).length
  const parts = []
  if (crit) parts.push(crit + ' 项危险')
  if (warn) parts.push(warn + ' 项注意')
  return parts.join(' · ')
}

// 病害风险提示区（看板的 disease_risks）：需留意最多显示 3 条，多的收进 rest（点“还有 N 条”展开）；
// 季节提醒合并成一行 seasonText。旧后端不返回或返回 null / 非对象时全空、has 为假，只剩“病害知识”入口。
// canOpen（有没有 iot.knowledge.read）不改这里的数据，只由组件决定能不能点进去。
const RISK_WATCH_LIMIT = 3
const EMPTY_RISKS = () => ({ watch: [], rest: [], moreWatch: 0, season: [], seasonText: '', note: '', has: false })
function riskView(risks, canOpen) {
  if (!risks || typeof risks !== 'object' || Array.isArray(risks)) return EMPTY_RISKS()
  const valid = x => x && typeof x === 'object' && x.entry
  const all = (Array.isArray(risks.watch) ? risks.watch : []).filter(valid).map(x => ({ entry: String(x.entry), name: x.name || '', text: x.text || '' }))
  const season = (Array.isArray(risks.season) ? risks.season : []).filter(valid).map(x => ({ entry: String(x.entry), name: x.name || '' }))
  const watch = all.slice(0, RISK_WATCH_LIMIT), rest = all.slice(RISK_WATCH_LIMIT)
  const temp = risks.temp_text !== undefined && risks.temp_text !== null && risks.temp_text !== '' ? String(risks.temp_text) : ''
  const seasonText = !season.length ? '' : watch.length ? '当前水温处于另外 ' + season.length + ' 种病害的高发温度段' : temp ? '当前水温 ' + temp + '℃，处于 ' + season.length + ' 种病害的高发温度段' : '当前水温处于 ' + season.length + ' 种病害的高发温度段'
  return { watch, rest, moreWatch: rest.length, season, seasonText, note: typeof risks.note === 'string' ? risks.note : '', has: watch.length > 0 || season.length > 0 }
}

module.exports = { api, levelView, tileView, boardView, recallPoolFrom, rememberPool, recallPool, GROUP_HINTS, poolStatus, sortPools, filterPools, POOL_SEARCH_THRESHOLD, groupAlertText, riskView, RISK_WATCH_LIMIT }
