// 识别记录：我的 / 全部 / 待判断（后两项只给 config.caps.review=true 的人）；点行进结果页。
// 每次 onShow 重读第一页；切换筛选、离开页面、换公司后，迟到的结果一律丢弃。
const f = require('../../services/farm')
const r = require('../../services/recognition')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const FILTERS = [{ key: 'mine', name: '我的' }, { key: 'all', name: '全部' }, { key: 'pending', name: '待判断' }]
const SUMMARY = { NO_MATCH: '库里没有匹配的', UNCLEAR: '照片看不清' }

// 一行：品种 · 状态（被 AI 会员拒绝的不写状态）/ 摘要 / 时间 · 塘名 · 姓名（自己发起的不显示姓名）/ 已判断或待判断（仅已完成）
function rowView(job, canReview) {
  const row = r.listRowView(job), v = r.jobView(job)
  let summary
  if (v.state === 'SUCCEEDED') summary = v.candidates.length ? v.candidates[0].name : SUMMARY[v.outcome] || v.stateLabel
  else summary = v.message || v.stateLabel
  const tag = v.state === 'SUCCEEDED' ? (v.review ? '已判断' : '待判断') : ''
  return {
    jobId: row.jobId, title: [row.title, row.stateLabel].filter(Boolean).join(' · '), summary,
    meta: [row.createdText, row.unitName, row.byText === '我' ? '' : row.byText].filter(Boolean).join(' · '),
    tag,
    // 只有能判断的人，待判断才显示成可操作的样式；其他人只当状态文字
    tagAction: tag === '待判断' && canReview,
  }
}

Page({
  data: { denied: false, canReview: false, filters: FILTERS.slice(0, 1), filter: 'mine', items: [], cursor: null, hasMore: false, loading: false, loadingMore: false, error: '' },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    // 本地没有识别权限码：不发任何识别请求（公司接口 403 会锁住会话）
    if (!r.mayAsk(f.permissions())) return this.setData({ denied: true, items: [], cursor: null, hasMore: false, loading: false, loadingMore: false, error: '' })
    const scope = f.session.snapshot(), active = () => !this.hidden && sequence === this.sequence && same(scope)
    this.setData({ denied: false, loading: true, error: '' })
    // 配置读不到时只给“我的”
    const config = await r.getConfig(f.api).catch(() => null)
    if (!active()) return
    const canReview = !!(config && config.caps.review)
    const filter = canReview ? this.data.filter : 'mine'
    this.setData({ canReview, filters: canReview ? FILTERS : FILTERS.slice(0, 1), filter })
    return this.load()
  },
  // 读当前筛选的第一页
  async load() {
    const sequence = this.sequence = (this.sequence || 0) + 1, filter = this.data.filter, scope = f.session.snapshot()
    const active = () => !this.hidden && sequence === this.sequence && same(scope) && this.data.filter === filter
    this.setData({ items: [], cursor: null, hasMore: false, loading: true, loadingMore: false, error: '' })
    try {
      const page = await r.listJobs(f.api, { filter })
      if (!active()) return
      this.setData({ items: page.items.map(job => rowView(job, this.data.canReview)), cursor: page.nextCursor, hasMore: !!page.nextCursor })
    } catch (error) {
      if (!active()) return
      if (error && error.reason_code === 'AUTH_REQUIRED') return f.error(this, error)
      this.setData({ error: r.errorText(error) })
    } finally { if (active()) this.setData({ loading: false }) }
  },
  selectFilter(e) {
    const key = e.currentTarget.dataset.filter
    if (this.data.denied || key === this.data.filter || !this.data.filters.some(item => item.key === key)) return
    this.setData({ filter: key })
    return this.load()
  },
  async loadMore() {
    if (!this.data.hasMore || !this.data.cursor || this.data.loading || this.data.loadingMore) return
    const sequence = this.sequence, filter = this.data.filter, cursor = this.data.cursor, scope = f.session.snapshot()
    const active = () => !this.hidden && sequence === this.sequence && same(scope) && this.data.filter === filter && this.data.cursor === cursor
    this.setData({ loadingMore: true })
    try {
      const page = await r.listJobs(f.api, { filter, cursor })
      if (!active()) return
      this.setData({ items: this.data.items.concat(page.items.map(job => rowView(job, this.data.canReview))), cursor: page.nextCursor, hasMore: !!page.nextCursor })
    } catch (error) {
      if (!active()) return
      if (error && error.reason_code === 'AUTH_REQUIRED') return f.error(this, error)
      wx.showToast({ title: r.errorText(error), icon: 'none' })
    } finally { if (active()) this.setData({ loadingMore: false }) }
  },
  openJob(e) {
    const id = e.currentTarget.dataset.id
    if (!this.data.items.some(item => item.jobId === id)) return
    f.route('/recognition/result/index?id=' + encodeURIComponent(id))
  },
})
