// 预警：进行中（没人处理的在前，接着处理中的）与已结束（已恢复 / 已关闭）两个标签，各自往下滑接着看。
// 测试提醒消息会打开这里（?organization_id=），塘页面带 ?unit_id= 只看这口塘。
const f = require('../../services/farm')
const alerts = require('../../services/alerts')
const { createList, listEvents, dayRange, blank, compare } = require('../../services/list-view')

const EMPTY_COUNTS = { active: 0, handling: 0, recovered_today: 0 }
const sameScope = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }

const TABS = [{ value: 'current', label: '进行中' }, { value: 'history', label: '已结束' }]
const tabsBar = tab => ({ visible: false, tabs: [{ key: 'tab', value: tab, options: TABS }] })
const SHOWN = ['alert_id', 'tone', 'titleText', 'placeText', 'valueText', 'unitText', 'threshold_text', 'whenText', 'pillText', 'canClaim', 'primaryText']
const rowView = row => { const view = alerts.rowView(row); return Object.fromEntries(SHOWN.map(key => [key, view[key]])) }

Page({
  ...listEvents,
  data: { unitField: false, tab: 'current', tabs: tabsBar('current'), lists: { current: blank(), history: blank() }, counts: EMPTY_COUNTS, error: '', unitId: '', unitName: '', otherCompany: false, canRead: true, claiming: '', soundEnabled: false },
  onLoad(options = {}) {
    this.unitId = options.unit_id || ''
    this.targetCompany = options.organization_id || ''
    // 旧通知落地：第一次读到进行中预警后尝试定位到具体预警（只试一次）。
    this.legacy = options.legacy === '1' || options.legacy === 1 ? { unit_id: this.unitId, metric_code: options.metric_code || '', at: options.at || '' } : null
  },
  onShow() {
    if (!f.requireCompany(this)) return
    const scope = f.session.snapshot()
    if (this.targetCompany && this.targetCompany !== scope.organizationId) { this.setData({ otherCompany: true }); return }
    const permissions = f.permissions()
    const units = (f.session.load('bootstrap', {}).units || [])
    const unit = this.unitId ? units.find(u => u.unit_id === this.unitId) : null
    this.setData({ otherCompany: false, canRead: permissions['iot.alerts.read'] === true, unitId: this.unitId, unitName: unit ? unit.name : this.unitId ? '所选单元' : '', unitField: !!(unit && unit.unit_type === 'FIELD'), soundEnabled: !!(f.alerts && f.alerts.snapshot && f.alerts.snapshot().soundEnabled) })
    if (permissions['iot.alerts.read'] !== true) { this.setData({ error: '当前账号没有预警查看权限，请联系场长或公司超级管理员' }); return }
    this.setData({ error: '' })
    this.openLists(units)
    alerts.refreshChannels(f)
    return this.reload()
  },
  // 离开页面：还在路上的读取作废
  onHide() { this.sequence = (this.sequence || 0) + 1; if (this.current) { this.current.stop(); this.history.stop() } },
  onUnload() { this.onHide() },
  onReachBottom() { if (this.current && this.data.canRead && !this.data.otherCompany) return this[this.data.tab].more() },
  onPullDownRefresh() { return Promise.resolve(this.reload()).finally(() => wx.stopPullDownRefresh()) },
  // 换公司、换账号或换成看全部塘时重建：塘名选项不同，旧的预警一条都不留。
  openLists(units) {
    const scope = () => { const now = f.session.snapshot(); return [now.userId, now.organizationId, now.generation, this.unitId].join(':') }
    const key = scope()
    if (this.current && this.listKey === key) return
    if (this.current) { this.current.stop(); this.history.stop() }
    this.listKey = key
    this.setData({ counts: EMPTY_COUNTS })
    const field = units.some(row => row.unit_type === 'FIELD'), unit = f.words().unit + (field ? '或地块' : ''), ponds = units.map(row => ({ value: row.unit_id, label: row.name || row.code || '未命名' })).sort((a, b) => compare(a.label, b.label))
    const list = (tab, sorts, empty, load) => createList(this, 'lists.' + tab, {
      name: '预警', unit: '条', id: 'alert_id', scope, sorts, empty, view: rowView, errorText: f.displayError, onError: error => this.refused(error),
      filters: [
        { key: 'severity', label: '级别', options: [{ value: 'CRITICAL', label: '严重' }, { value: 'WARNING', label: '预警' }] },
        { key: 'kind', label: '类型', options: [{ value: 'WATER', label: field ? '水质或土壤' : '水质' }, { value: 'DEVICE', label: '设备' }, { value: 'WEATHER', label: '天气' }] },
        ...(this.unitId ? [] : [{ key: 'unit_id', label: unit, options: ponds }]),
        { key: 'time', label: '开始时间', kind: 'time' },
      ],
      load,
    })
    this.current = list('current', [{ key: '', label: '严重的在前' }, { key: '-opened_at', label: '刚开始的在前' }, { key: 'opened_at', label: '拖得最久的在前' }],
      this.data.unitField ? '这块地和所在基地都没有进行中的预警' : '没有进行中的预警', query => this.readCurrent(query))
    this.history = list('history', [{ key: '-ended_at', label: '最近结束的在前' }, { key: 'ended_at', label: '最早结束的在前' }], '还没有已结束的预警', query => this.read('ended', query))
  },
  // 登录过期、没有权限了：两个标签和上面三个数都收掉，下拉或再进来时重新读
  refused(error) {
    if (![401, 403].includes(Number(error && error.status)) || !this.current) return
    this.current.stop(); this.history.stop(); this.current = this.history = null
    this.setData({ counts: EMPTY_COUNTS, lists: { current: blank(), history: blank() }, error: f.displayError(error) })
  },
  // 一段里从第几条取几条。上面三个数只跟着“看哪口塘”走，不跟着筛选变，所以筛了类型或塘口时另读一次。
  async read(status, { values, sort, limit, offset }) {
    const { time, ...rest } = values, { from, to } = dayRange(time)
    const active = this.reading()
    const result = await alerts.api.list(f, status, { unit_id: this.unitId || undefined, ...rest, sort, date_from: from, date_to: to, limit, offset })
    if (offset === 0 && status !== 'handling' && active()) {
      if (!rest.kind && !rest.unit_id) this.setData({ counts: { ...EMPTY_COUNTS, ...result.counts } })
      else alerts.api.list(f, 'active', { unit_id: this.unitId || undefined, limit: 1 }).then(all => { if (active()) this.setData({ counts: { ...EMPTY_COUNTS, ...all.counts } }) }, () => {})
    }
    return result
  },
  reading() {
    const scope = f.session.snapshot(), sequence = this.sequence, unitId = this.unitId
    return () => sequence === this.sequence && unitId === this.unitId && sameScope(scope)
  },
  // 进行中 = 没人处理的 + 处理中的，后端分两段给，这里接成一列：第一段取完了接着取第二段。
  async readCurrent(query) {
    const { limit, offset } = query, second = (size, from) => this.read('handling', { ...query, limit: size, offset: from })
    let open, handling
    if (!offset) [open, handling] = await Promise.all([this.read('active', query), second(limit, 0)])
    else {
      open = await this.read('active', query)
      handling = await second(Math.max(1, limit - open.items.length), Math.max(0, offset - open.total))
    }
    const items = open.items.concat(handling.items.slice(0, limit - open.items.length))
    const total = open.total + handling.total
    return { items, total: Number.isInteger(total) ? total : undefined }
  },
  async reload() {
    if (this.data.otherCompany || !this.data.canRead) return
    if (!this.current) return this.onShow()
    await Promise.all([this[this.data.tab].refresh(), this.locate()])
  },
  // 旧通知只带塘和旧编号：把这口塘进行中的读全再对，和列表已经读到第几批无关。只对一次，没读出来下次再对。
  async locate() {
    const legacy = this.legacy
    if (!legacy || !this.unitId) return
    const active = this.reading()
    try {
      const rows = (await Promise.all(['active', 'handling'].map(status => this.readAll(status)))).flat()
      if (!active() || this.legacy !== legacy) return
      this.legacy = null
      const match = alerts.legacyMatch(rows, legacy)
      if (!match) return
      const url = this.detailUrl(match.alert_id)
      wx.redirectTo({ url, fail: () => f.route(url) })
    } catch (_) { /* 列表自己会说没读出来 */ }
  },
  async readAll(status) {
    const rows = []
    let page
    do {
      page = await alerts.api.list(f, status, { unit_id: this.unitId, limit: 200, offset: rows.length })
      rows.push(...page.items)
    } while (page.items.length && rows.length < page.total)
    return rows
  },
  switchTab(e) {
    const tab = e.detail.values.tab
    this.setData({ tab, tabs: tabsBar(tab) })
    return this.reload()
  },
  detailUrl(id, more) { return '/pages/alerts/detail/index' + f.query({ alert_id: id, organization_id: f.session.snapshot().organizationId, ...more }) },
  open(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    f.route(this.detailUrl(id))
  },
  // 列表上直接“我来处理”：认领成功后进详情填措施；被别人抢先就提示是谁。都只更新这一行。
  async claim(e) {
    const list = this[this.data.tab], id = e.currentTarget.dataset.id, row = list && list.rows.find(item => item.alert_id === id)
    if (!row || this.data.claiming) return
    if (!alerts.rowView(row).canClaim) return this.open(e)
    alerts.collectGrant(f)
    const scope = f.session.snapshot()
    // 只换这一行原来就有的字段，详情里的曲线、日志不带进列表
    const update = next => list.patch(id, Object.fromEntries(Object.keys(row).filter(key => next[key] !== undefined).map(key => [key, next[key]])))
    this.setData({ claiming: id })
    try {
      const claimed = await alerts.api.claim(f, id, { client_command_id: f.uuid(), revision: row.revision })
      if (!sameScope(scope)) return
      if (claimed) update(claimed)
      f.route(this.detailUrl(id, { form: 1 }))
    } catch (error) {
      if (!sameScope(scope)) return
      wx.showToast({ title: f.displayError(error), icon: 'none' })
      if (error.status === 404) list.remove(id)
      else if (error.status === 409) try {
        const now = await alerts.api.detail(f, id)
        if (!sameScope(scope)) return
        if (now.condition === 'ACTIVE') update(now)
        else list.remove(id)
      } catch (_) { if (sameScope(scope)) await this.reload() }
    } finally {
      if (sameScope(scope)) this.setData({ claiming: '' })
    }
  },
  allUnits() { this.unitId = ''; this.legacy = null; this.setData({ unitId: '', unitName: '', unitField: false }); this.openLists(f.session.load('bootstrap', {}).units || []); return this.reload() },
  settings() { f.route('/pages/alerts/pond/index' + (this.unitId ? f.query({ unit_id: this.unitId }) : '')) },
  toggleSound() {
    try { f.alerts.toggleSound(); this.setData({ soundEnabled: f.alerts.snapshot().soundEnabled }) } catch (error) { wx.showToast({ title: f.displayError(error), icon: 'none' }) }
  },
  switchCompany() { f.route('/pages/login/index' + f.query({ alert_company: this.targetCompany })) },
  alertLoginPath() { return this.targetCompany ? '/pages/login/index' + f.query({ alert_company: this.targetCompany }) : '' },
})
