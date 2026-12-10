// AI 额度细线：本周已用百分比 → 颜色和长度；点细线弹出的说明文字；60 秒内各页面共用一次总览请求。
// 只显示百分比，不显示点数和金额。用完一次 AI 功能后调 invalidate()，下一次显示时重新读取。
// 平台管理员身份（IAM_COOKIE）、保险公司人员、没选公司时不读也不显示；读不到（失败、404、percent 为空）同样不显示，不报错。
const ms = require('./membership')

const TTL = 60000
const TITLE = '本周 AI 额度'
const RESET_TEXT = '每周一 00:00 重置'
const PAUSED_TEXT = '本周 AI 已暂停，下周一自动恢复，也可以加量。'
const OVERVIEW_ROUTE = ms.OVERVIEW_URL.replace(/^\//, '')

// 颜色分界写死：<50 绿、≥50 黄、≥80 橙、≥90 红（用完时整条红）
function toneOf(percent) {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return ''
  return percent >= 90 ? 'red' : percent >= 80 ? 'orange' : percent >= 50 ? 'yellow' : 'green'
}

// 能不能显示：要有账号和公司；平台管理员身份、保险公司人员不显示
function eligible(scope) {
  return !!(scope && scope.userId && scope.organizationId && scope.authMode !== 'IAM_COOKIE' && !scope.insurer)
}

// 总览接口 → 细线和“我的”页卡片要的样子。百分比沿用 AI 会员页的取整和上下限；到期日按“最后一天”显示
function summaryView(data) {
  const d = data || {}, v = ms.overviewView(d)
  const percent = d.unavailable === true ? null : v.percent
  return {
    status: v.status, statusText: v.status ? v.statusText : '',
    percent, tone: toneOf(percent), width: percent === null ? 0 : percent, used: percent !== null && percent >= 100,
    expiresText: v.status && v.status !== 'NONE' ? ms.lastDayText(d.expires_at) : '',
    resetsText: ms.dateText(d.resets_at),
  }
}

// 细线是否显示：有有效权益（percent 不为空）才显示
const showBar = view => !!view && view.percent !== null

// 点细线弹出的说明
function modalContent(view) {
  const v = view || {}
  const lines = ['本周已用 ' + v.percent + '%', RESET_TEXT + (v.resetsText ? '（下次 ' + v.resetsText + '）' : '')]
  if (v.statusText) lines.push('状态：' + v.statusText + (v.expiresText ? '，到期日 ' + v.expiresText : ''))
  if (v.used) lines.push(PAUSED_TEXT)
  return lines.join('\n')
}

// “我的”页卡片：状态 + 本周已用 x% + 同色细条；未开通只写“未开通”；读不到时保持原来的说明文字
function cardView(view) {
  if (!view) return { ready: false, statusText: '', percentText: '', tone: '', width: 0, showBar: false }
  const bar = showBar(view)
  return { ready: true, statusText: view.status === 'NONE' ? '未开通' : view.statusText, percentText: bar ? '本周已用 ' + view.percent + '%' : '', tone: view.tone, width: view.width, showBar: bar }
}

// 去 AI 会员页；已经在会员页就不再叠一层
function openOverview(platform = wx) {
  const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
  const top = pages[pages.length - 1]
  if (top && top.route === OVERVIEW_ROUTE) return
  platform.navigateTo({ url: ms.OVERVIEW_URL, fail: () => platform.redirectTo({ url: ms.OVERVIEW_URL }) })
}

// 缓存：同一账号 + 公司 60 秒内共用一次请求（请求中的也共用）；失败也记 60 秒，免得每个页面都重试
function createStore({ fetch, scope, now = () => Date.now() }) {
  let entry = null
  const listeners = new Set()
  const keyOf = s => [s.authMode, s.userId, s.organizationId].join(':')
  const notify = () => { for (const listener of [...listeners]) { try { listener() } catch (_) { /* 某个页面出错不影响其他页面 */ } } }
  const fresh = key => !!entry && entry.key === key && (entry.pending || now() - entry.at < TTL)
  // 已经读到、还在 60 秒内的结果；没有返回 undefined（不能显示时返回 null）
  function peek() {
    const s = scope()
    if (!eligible(s)) return null
    return fresh(keyOf(s)) && !entry.pending ? entry.view : undefined
  }
  function load() {
    const s = scope()
    if (!eligible(s)) return Promise.resolve(null)
    const key = keyOf(s)
    if (fresh(key)) return entry.promise
    const current = entry = { key, at: now(), pending: true, view: null }
    current.promise = Promise.resolve().then(fetch).then(summaryView, () => null).then(view => {
      current.view = view; current.pending = false; current.at = now()
      return view
    })
    return current.promise
  }
  // 用完一次 AI 功能、从 AI 会员页返回：丢掉缓存，通知正在显示的细线重新读取
  function invalidate() { entry = null; notify() }
  // AI 会员页自己读到的总览直接放进缓存，免得再请求一次
  function prime(data) {
    const s = scope()
    if (!eligible(s)) return
    const view = summaryView(data)
    entry = { key: keyOf(s), at: now(), pending: false, view, promise: Promise.resolve(view) }
    notify()
  }
  function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) }
  return { peek, load, invalidate, prime, subscribe }
}

// 全局共用一份缓存（模块只加载一次，主包和分包页面都拿到同一个）。f 是 services/farm
let shared = null, sharedFarm = null
function store(f) {
  if (!shared || sharedFarm !== f) {
    sharedFarm = f
    shared = createStore({
      fetch: () => ms.fetchOverview(f),
      scope: () => {
        const s = f.session.snapshot()
        return typeof f.session.companyReady !== 'function' || f.session.companyReady(s) ? s : {}
      },
    })
  }
  return shared
}
// 页面里用完 AI 功能后调；还没有细线读过就没有缓存，什么也不做（不加载 farm）
function invalidate() { if (shared) shared.invalidate() }
function prime(data) { if (shared) shared.prime(data) }

module.exports = { TTL, TITLE, RESET_TEXT, PAUSED_TEXT, toneOf, eligible, summaryView, showBar, modalContent, cardView, openOverview, createStore, store, invalidate, prime }
