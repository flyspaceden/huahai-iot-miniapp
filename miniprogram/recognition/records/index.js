// 识别记录：我的 / 全部 / 待判断（后两项只给 config.caps.review=true 的人）；可按品种、状态、塘、时间筛，滑到底接着加载；点行进结果页。
// 每次 onShow 先读配置再重读已经显示的那些条；切换筛选、离开页面、换公司后，迟到的结果一律丢弃。
const f = require('../../services/farm')
const r = require('../../services/recognition')
const { createList, listEvents, blank, dayRange } = require('../../services/list-view')
const scope = () => { const now = f.session.snapshot(); return [now.userId, now.organizationId, now.generation].join('|') }
const FILTERS = [{ value: 'mine', label: '我的' }, { value: 'all', label: '全部' }, { value: 'pending', label: '待判断' }]
const SCOPES = { mine: { scope: 'mine' }, all: { scope: 'all' }, pending: { scope: 'all', state: 'SUCCEEDED', reviewed: 'no' } }
// 接口一次只能筛一种状态，两种“识别失败”分开列
const STATES = [
  { value: 'SUCCEEDED', label: '已完成' }, { value: 'RUNNING', label: '识别中' }, { value: 'QUEUED', label: '排队中' },
  { value: 'FAILED_BEFORE_ATTEMPT', label: '失败：没识别成' }, { value: 'INVALID_RESULT', label: '失败：结果用不了' }, { value: 'UNKNOWN', label: '结果未知' },
]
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
  data: { denied: false, canReview: false, list: blank() },
  onLoad() {
    this.list = createList(this, 'list', {
      name: '识别记录', id: 'job_id', cursorOnly: true, scope,
      filters: [
        { key: 'filter', label: '范围', kind: 'tabs', all: false, always: true, initial: 'mine', options: FILTERS.slice(0, 1) },
        { key: 'species_key', label: '品种' }, { key: 'state', label: '状态', options: STATES },
        { key: 'unit_id', label: '塘 / 地块' }, { key: 'time', label: '时间', kind: 'time' },
      ],
      load: query => this.fetch(query),
      view: job => rowView(job, this.data.canReview),
      errorText: r.errorText, onError: error => { if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error) },
    })
  },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1; this.list.stop() },
  onUnload() { this.onHide() },
  onReachBottom() { if (!this.data.denied) return this.list.more() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    // 本地没有识别权限码：不发任何识别请求（公司接口 403 会锁住会话）
    if (!r.mayAsk(f.permissions())) { this.list.stop(); return this.setData({ denied: true }) }
    const from = scope(), active = () => !this.hidden && sequence === this.sequence && scope() === from
    this.setData({ denied: false })
    // 配置读不到时只给“我的”
    const config = await r.getConfig(f.api).catch(() => null)
    if (!active()) return
    const canReview = !!(config && config.caps.review)
    this.setData({ canReview })
    // 不再有判断权限：先退回“我的”，不带着“全部”去问
    if (!canReview && this.list.values.filter !== 'mine') await this.changeList({ detail: { type: 'pick', values: { filter: 'mine' } } })
    if (!active()) return
    this.list.options('filter', canReview ? FILTERS : FILTERS.slice(0, 1))
    const species = config ? config.species : [], units = f.session.load('bootstrap', {}).units || []
    this.list.options('species_key', species.length > 1 ? species.map(item => ({ value: item.key, label: item.name })) : [])
    this.list.options('unit_id', units.map(unit => ({ value: unit.unit_id, label: unit.name })))
    return this.list.refresh()
  },
  async fetch({ values, limit, cursor }) {
    const { filter, time, ...chosen } = values, { from, to } = dayRange(time)
    const params = { ...SCOPES[filter], limit, ...chosen, from, to, cursor }
    const page = await f.api.get('/kb-recognition-jobs?' + Object.keys(params).filter(key => params[key]).map(key => key + '=' + encodeURIComponent(params[key])).join('&'))
    return { items: (page && Array.isArray(page.items) ? page.items : []).filter(item => item && typeof item === 'object'), next_cursor: page && page.next_cursor }
  },
  tapListFoot: listEvents.tapListFoot,
  // “待判断”本来就只有已完成的，切过去时把状态条件收起来
  changeList(e) {
    const next = e.detail.type === 'pick' && e.detail.values.filter, pending = next === 'pending'
    const done = this.list.change(next ? { type: 'pick', values: { ...e.detail.values, ...(pending ? { state: '' } : {}) } } : e.detail)
    if (next) this.list.options('state', pending ? [] : STATES)
    return done
  },
  openJob(e) {
    const id = e.currentTarget.dataset.id
    if (!this.data.list.items.some(item => item.jobId === id)) return
    f.route('/recognition/result/index?id=' + encodeURIComponent(id))
  },
})
