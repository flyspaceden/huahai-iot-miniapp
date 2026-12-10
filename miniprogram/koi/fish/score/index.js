// 锦鲤品相评分结果页：只读一张照片的最新评分；排队或评分中每 3 秒读一次，离开页面停止，连续约 5 分钟仍未完成就停下提示。
// 参数：photo_id。第一次发起评分在鱼档案页做；这里只有“重试 / 按新体长重新评分 / 用新模型重新评分”会重新发起。
// 每次读取记下账号/公司快照和序号，页面切走或又发起新读取时丢弃旧结果；AUTH_REQUIRED 交给 f.error。
// 每个按钮各用一个命令编号：失败后再点沿用同一个（后端据此去重），成功后清掉，下次点用新的。
// 重新发起被 AI 会员拒绝（402 AI_*）：显示后台的中文提示和入口（denial），不显示通用报错。
const f = require('../../../services/farm')
const fish = require('../../../services/koi-fish')
const { displayError } = require('../../../services/labels')
const aiDenial = require('../../../services/ai-denial')
const quota = require('../../../services/quota-bar')

const POLL_MS = 3000
// 5 分钟 ÷ 3 秒：连续读这么多次仍未完成就停下。
const MAX_POLLS = 100
const PENDING_TEXT = '正在评分，大约需要 1 分钟，可以先离开，回来再看'
const WAIT_TEXT = '还在排队，稍后回来看'
// 排队/评分中但评分服务暂停（available=false）：不说“大约 1 分钟”，任务留在队里，恢复后继续。
const PAUSED_TEXT = '评分服务暂停，恢复后会继续评分'
const BAND_LABELS = { TOP10: '前 10%', TOP25: '前 25%', TOP50: '前 50%', REST: '后 50%' }
const present = v => v !== undefined && v !== null && v !== ''

// 拍摄日期（北京时间）：2026-11-01。
function dateText(value) {
  const time = Date.parse(value || '')
  if (!Number.isFinite(time)) return ''
  const d = new Date(time + 8 * 3600 * 1000)
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0')
}

// 接口返回（照片信息 + 最新评分）→ 页面数据。
function view(env = {}) {
  const s = env.score || null
  const state = s ? s.state || '' : 'NONE'
  const canAct = env.can_manage === true && env.available === true
  const done = state === 'SUCCEEDED'
  // 已出结果（成功、没法评分、失败）才看体长和模型是否过时；可重新评分的只有成功和没法评分。
  const finished = done || state === 'REJECTED' || state === 'FAILED'
  const rescorable = done || state === 'REJECTED'
  const band = s ? s.band_label || BAND_LABELS[s.band] || '' : ''
  const length = s && present(s.length_cm) ? String(Number(s.length_cm)) + 'cm' : ''
  // 结果接口用顶层 available；兼容带 scoring.available 的写法。
  const paused = env.available === false || (env.scoring && env.scoring.available === false)
  const pending = fish.scorePending(s)
  return {
    state, pending, pendingText: pending ? (paused ? PAUSED_TEXT : PENDING_TEXT) : '',
    scoreText: done && present(s.score) ? s.score + ' 分' : '',
    rankText: done && band ? '在同品种、同尺寸的品评会参赛鱼里，大约排在' + band + '。' : '',
    infoLine: [env.variety_label, length ? '体长 ' + length : '', dateText(env.taken_at)].filter(present).join(' · '),
    reasons: state === 'REJECTED' && Array.isArray(s.reject_reasons) ? s.reject_reasons.map(r => (r && r.text) || '').filter(present) : [],
    failureText: state === 'FAILED' ? s.failure_text || '评分没有完成，请稍后重试' : '',
    staleText: finished && s.length_stale === true ? (done ? '体长已改，这个分数是按 ' + length + ' 算的' : '体长已改') : '',
    oldModel: finished && s.current_model === false,
    canRetry: state === 'FAILED' && canAct,
    // FAILED 已有“重试”（同样是重新发起），不再重复显示这两个按钮。
    canRescoreLength: rescorable && s.length_stale === true && canAct,
    canRescoreModel: rescorable && s.current_model === false && canAct,
  }
}

Page({
  data: {
    loaded: false, loading: false, error: '', actionError: '', denial: null, busy: false, thumb: '',
    state: '', pending: false, pendingText: '', scoreText: '', rankText: '', infoLine: '',
    reasons: [], failureText: '', staleText: '', oldModel: false, canRetry: false, canRescoreLength: false, canRescoreModel: false,
  },
  onLoad(options = {}) {
    this.photoId = options.photo_id || ''
    this.unloaded = false
    this.hidden = false
    this.commands = {}
    wx.setNavigationBarTitle({ title: '品相评分' })
    if (!this.photoId) { this.setData({ error: '缺少照片，请从鱼档案进入' }); return }
    return this.load()
  },
  // 从别的页面回来：重新读一次（离开时轮询已停）。
  onShow() {
    if (!this.hidden) return
    this.hidden = false
    if (this.photoId) return this.load()
  },
  onHide() { this.hidden = true; this.stop() },
  onUnload() { this.unloaded = true; this.stop() },

  // 停止轮询并让在途读取作废。
  stop() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.sequence = (this.sequence || 0) + 1
  },
  ticket() {
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    return { scope, active: () => !this.unloaded && !this.hidden && sequence === this.sequence && f.session.matches(scope) }
  },
  // 读结果；polls 是本轮已连续读到“未完成”的次数。
  async load(polls = 0) {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const { scope, active } = this.ticket()
    // 重新读时连带清掉上一次的“被 AI 会员拒绝”卡片
    if (!polls) this.setData({ loading: true, error: '', denial: null })
    try {
      const env = (await fish.api.score(f, this.photoId)) || {}
      if (!active()) return
      this.show(env, scope, active, polls)
    } catch (error) {
      if (!active() || (error && error.reason_code === 'CONTEXT_CHANGED')) return
      this.setData({ error: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
  // 显示一份结果；未完成就 3 秒后再读，读满次数停下提示。
  show(env, scope, active, polls) {
    this.env = env
    const data = view(env)
    if (data.pending && polls >= MAX_POLLS) { data.pending = false; data.pendingText = WAIT_TEXT }
    this.setData({ loaded: true, error: '', ...data })
    if (data.pending) this.timer = setTimeout(() => { this.timer = null; this.load(polls + 1) }, POLL_MS)
    if (data.state === 'SUCCEEDED' && !this.data.thumb) this.loadThumb(scope, active)
  },
  // 照片小图：失败就留空，不影响结果显示。
  async loadThumb(scope, active) {
    const asset = fish.thumbOf(this.env)
    if (!asset) return
    try {
      const file = await f.files.download(asset, { scope, active })
      if (active() && file) this.setData({ thumb: file })
    } catch (_) {}
  },
  retry() { return this.load() },

  // 重试 / 按新体长重新评分 / 用新模型重新评分：成功后显示新记录并进入轮询。
  async rescore(e) {
    const kind = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.kind) || 'retry'
    if (this.data.busy || !this.photoId) return
    const commandId = this.commands[kind] || (this.commands[kind] = f.uuid())
    const { scope, active } = this.ticket()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.setData({ busy: true, actionError: '', denial: null })
    try {
      const score = await fish.api.requestScore(f, this.photoId, commandId)
      // 重新评分 = 用了一次 AI：额度细线重新读取
      quota.invalidate()
      if (!active()) return
      delete this.commands[kind]
      this.show({ ...(this.env || {}), score: score || null }, scope, active, 0)
    } catch (error) {
      if (!active() || (error && error.reason_code === 'CONTEXT_CHANGED')) return
      const denial = await aiDenial.denialView(f, error)
      if (!active()) return
      if (denial) { this.setData({ denial }); return }
      this.setData({ actionError: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      if (!this.unloaded) this.setData({ busy: false })
    }
  },
  // 被拒提示上的按钮：最高权限去办理页，普通成员去总览页
  openDenial() {
    const denial = this.data.denial
    if (denial && denial.entryUrl) f.route(denial.entryUrl)
  },
})
