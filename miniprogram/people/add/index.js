// 添加人员 / 通过申请 / 改职责和塘。职责和范围在同一页：上面选职责，下面选范围，一个提交按钮。
//   无参数        添加人员：① 姓名手机号 → ② 职责和范围
//   request=<id>  通过申请：只有一页，范围默认选申请的基地，按钮“通过并加入”
//   member=<id>   改职责和塘：只有一页
// 出错时错误显示在底部按钮正上方，点了按钮就能看到原因。
const f = require('../../services/farm')
const inputDraft = require('../../services/input-draft')
const P = require('../../services/people')
const OUTCOME = { CREATED: '已添加', ADDED_EXISTING: '已添加', RESTORED: '已恢复', NEW_PERSON: '已添加' }
const ADMIN_WARNING = '他现在是公司超级管理员，改成其他职责会失去全部管理权限'
Page({
  data: { mode: 'add', step: 1, showSteps: true, ready: false, loading: false, checking: false, saving: false, error: '', denied: false, notice: '', name: '', phone: '', wantText: '', applicantNote: '', check: null, canMemberLink: false, existingId: '', stoppedName: '', canNewPerson: false, newPersonHint: '', ifStopped: '', roles: [], roleCode: '', scopeOptions: [], scopeMode: '', scopeTitle: '能管的范围', scopeNote: '', adminWarning: '', stations: [], unitGroups: [], pickBar: { visible: false }, pickedText: '', done: null, submitText: '提交', title: '添加人员' },
  onLoad(options = {}) { this.opts = { request: options.request || '', member: options.member || '' } },
  onShow() { this.hidden = false; if (!this.started) return this.init() },
  onHide() { this.hidden = true; if (!this.data.ready) this.started = false },
  onUnload() { this.hidden = true; this.started = false },
  async init() {
    if (!f.requireCompany(this)) return
    this.started = true
    const opts = this.opts || {}
    const scope = f.session.snapshot(), active = () => !this.hidden && f.session.matches(scope)
    this.setData({ loading: true, error: '', denied: false })
    try {
      const authority = this.authority = await P.api.authority(f)
      if (!active()) return
      if (authority.kind === 'NONE') throw Object.assign(new Error('当前账号没有人员管理权限'), { denied: true })
      const structure = await P.api.structure(f, authority)
      if (!active()) return
      this.structure = structure
      this.extraRole = ''
      // 锦鲤公司只列“管理员”“员工”两种职责。
      this.koi = P.koiOf(f)
      const mode = opts.request ? 'request' : opts.member ? 'member' : 'add'
      this.stationIds = new Set(); this.unitIds = new Set(); this.resetPick()
      const base = { mode, step: mode === 'add' ? 1 : 2, showSteps: mode === 'add', loading: false, ready: true, roles: P.roleCards(authority, '', '', this.koi), ...this.pickState(''), title: mode === 'member' ? '改职责和塘' : mode === 'request' ? '通过申请' : '添加人员', submitText: mode === 'request' ? '通过并加入' : mode === 'member' ? '保存' : '添加' }
      if (mode === 'request') {
        const application = (await P.api.pending(f)).find(row => row.request_id === opts.request)
        if (!active()) return
        if (!application) throw new Error('这条申请已经处理过了，请回到名单刷新')
        this.application = application
        this.applicationStation = application.station_id || ''
        // 直接从选职责开始；申请的基地在选好职责后默认勾上。
        this.setData({ ...base, name: application.applicant_name, phone: P.phoneText(application), wantText: application.wantText, applicantNote: application.note || '', notice: application.station_id ? '' : '他申请时没选基地，请在下面指定基地' })
      } else if (mode === 'member') {
        const member = await P.api.member(f, opts.member)
        if (!active()) return
        if (!member.can_manage) throw Object.assign(new Error(member.is_self ? '这是你自己，不能在这里改自己的职责' : P.manageRefusal(member, authority)), { denied: true })
        this.member = member
        // 对方现在是公司超级管理员：卡片里也摆出来并默认选中，提醒降职的后果。
        if (member.role_code === 'COMPANY_ADMIN') this.extraRole = 'COMPANY_ADMIN'
        this.setData({ ...base, name: member.display_name, phone: P.phoneText(member), adminWarning: this.extraRole ? ADMIN_WARNING : '' })
        this.pickRole(P.roleCards(authority, '', this.extraRole, this.koi).some(r => r.code === member.role_code) ? member.role_code : '', member.scope)
      } else this.setData(base)
    } catch (error) { if (active()) { this.setData({ loading: false }); f.error(this, error); if (P.isDenied(error)) this.setData({ denied: true }) } }
  },
  leave() { wx.navigateBack() },
  touch() { this.cmd = null },
  // 改了内容：旧的检查结果和提示作废；只清还没清掉的那几项，免得每个按键都重排版面
  input(e) { this.touch(); this.setData({ [e.currentTarget.dataset.field]: e.detail.value, ...inputDraft.changedOnly(this.data, { error: '', check: null, stoppedName: '', newPersonHint: '', ifStopped: '', canMemberLink: false, notice: '' }) }) },
  // 第①步：手机号检查；第②步：提交。
  async next() {
    if (this.data.checking || this.data.saving) return
    if (this.data.step === 1) return this.checkPhone()
    if (!this.data.roleCode) { this.setData({ error: '请先在上面选一个职责' }); return }
    return this.submit()
  },
  // 手机号检查：新的人 / 同一个人直接往下走；已在本公司或已停用的先让操作的人决定。
  async checkPhone() {
    const name = this.data.name.trim(), phone = P.normalizePhone(this.data.phone)
    if (!name || name.length > 40) { this.setData({ error: '请填写姓名（40 字以内）' }); return }
    if (!P.phoneValid(phone)) { this.setData({ error: '请填写正确的 11 位手机号' }); return }
    if (this.data.ifStopped) { this.setData({ step: 2, error: '' }); return }
    const scope = f.session.snapshot()
    this.setData({ checking: true, error: '' })
    try {
      const result = await P.api.phoneCheck(f, phone)
      if (this.hidden || !f.session.matches(scope)) return
      // 服务端不让加的手机号（例如保险公司的人）：停在第①步，不往下走。
      if (result.outcome === 'NOT_ADDABLE') { this.setData({ checking: false, canMemberLink: false, existingId: '', error: '这个手机号不能添加，请联系平台' }); return }
      if (result.outcome === 'ACTIVE_HERE') {
        const member = result.member
        const who = result.display_name || (member && member.display_name) || ''
        // 服务端只报姓名、不给 member：这个人在本公司，但不在你管的基地。
        if (!member) { this.setData({ checking: false, canMemberLink: false, existingId: '', error: '这个手机号已在本公司' + (who ? '（' + who + '）' : '') + '，不在你管理的基地，请联系公司超级管理员' }); return }
        this.setData({ checking: false, error: '这个手机号已在本公司：' + who + '，' + P.roleName(member.role_code, this.koi) + (member.can_manage ? '' : '。你不能改他的职责，请联系公司超级管理员'), canMemberLink: !!member.can_manage, existingId: member.membership_id || '' })
        return
      }
      if (result.outcome === 'STOPPED') {
        // 别家公司的人服务端不报姓名（只在本公司有过成员关系时才给）
        const known = result.display_name || ''
        // 旧主人没在本公司待过时只有公司超管能选“是另一个人”；旧服务不返回 new_person_allowed 时按 can_be_new_person
        const allowed = 'new_person_allowed' in result ? result.new_person_allowed === true : result.can_be_new_person === true
        this.setData({ checking: false, stoppedName: known || '原来的人', canNewPerson: allowed, newPersonHint: result.can_be_new_person === true && !allowed ? '如果是另一个人，请联系公司超级管理员添加' : '', notice: known ? '这个手机号是已停用的 ' + known : '这个手机号以前在别的公司用过' })
        return
      }
      this.setData({ checking: false, step: 2, notice: result.outcome === 'SAME_PERSON' ? '这个手机号的人已经在系统里，会直接加入本公司。' : '' })
    } catch (error) { if (!this.hidden) { this.setData({ checking: false }); f.error(this, error) } }
  },
  openExisting() { if (this.data.existingId) wx.redirectTo({ url: '/people/add/index?member=' + encodeURIComponent(this.data.existingId) }) },
  restoreStopped() { this.touch(); this.setData({ ifStopped: 'RESTORE', step: 2, notice: '', error: '' }) },
  newPerson() {
    wx.showModal({
      title: '是另一个人', content: '原来的人保留全部记录，但不能再用这个手机号登录。确定把这个手机号给新的人吗？', confirmText: '确定', confirmColor: '#D3261C',
      success: res => { if (res && res.confirm) { this.touch(); this.setData({ ifStopped: 'NEW_PERSON', step: 2, notice: '', error: '' }) } }
    })
  },
  back() {
    if (this.data.mode === 'add' && this.data.step === 2) this.setData({ step: 1, error: '' })
    else wx.navigateBack()
  },
  // 选了哪些记在 stationIds / unitIds 里，和眼前看得见的无关：搜索、折叠、只看已选都不会丢。
  // 塘不多（20 口以内）全部展开；多了先折叠，点基地名展开。
  resetPick() {
    const { stations, units } = this.structure
    this.look = { q: '', only: false, open: new Set(units.length <= 20 || stations.length === 1 ? stations.map(s => s.station_id) : []), shown: {} }
  },
  pickedText(mode) {
    const count = mode === 'STATIONS' ? this.stationIds.size : mode === 'UNITS' ? this.unitIds.size : 0
    return count ? '已选 ' + count + (mode === 'STATIONS' ? ' 个基地' : ' 口塘') : ''
  },
  pickState(mode) {
    const { stations, units } = this.structure, look = this.look, match = P.finder(look.q), byUnit = mode === 'UNITS'
    return {
      stations: byUnit ? [] : stations.filter(s => (!look.only || this.stationIds.has(s.station_id)) && match(s.name)).map(s => ({ station_id: s.station_id, name: s.name, checked: this.stationIds.has(s.station_id) })),
      unitGroups: byUnit ? P.unitGroups(stations, units, this.unitIds, look) : [],
      pickBar: P.pickBar({ name: byUnit ? '塘' : '基地', search: byUnit ? '塘名、基地名' : '基地名', q: look.q, only: look.only, total: (byUnit ? units : stations).length, count: (byUnit ? this.unitIds : this.stationIds).size }),
      pickedText: this.pickedText(mode),
    }
  },
  paintPick(more) { this.setData({ ...this.pickState(this.data.scopeMode), ...more }) },
  // 只改点的那一行和几个数，几百口塘时不整块重传
  paintOne(change, count) {
    if (this.data.pickBar.tabs.length) change['pickBar.tabs[0].options[0].count'] = count
    this.setData({ ...change, pickedText: this.pickedText(this.data.scopeMode), error: '' })
  },
  changePick(e) {
    const { type, value, values } = e.detail
    if (type === 'search') this.look.q = String(value || '').trim()
    else if (type === 'pick') this.look.only = values.only === '1'
    else return
    this.look.shown = {}
    this.paintPick()
  },
  toggleOpen(e) {
    const { open, q, only } = this.look, id = e.currentTarget.dataset.id
    if (q || only) return
    if (!open.delete(id)) open.add(id)
    this.paintPick()
  },
  moreUnits(e) { const id = e.currentTarget.dataset.id, group = this.data.unitGroups.find(g => g.station_id === id); if (group) { this.look.shown[id] = group.units.length + 100; this.paintPick() } },
  pickRole(code, scope) {
    const options = code ? P.scopeOptions(code, this.authority) : []
    const keep = scope && scope.mode && options.some(o => o.mode === scope.mode) ? scope.mode : ''
    const preset = this.applicationStation && !scope ? 'STATIONS' : ''
    const mode = keep || (options.some(o => o.mode === preset) ? preset : P.defaultScopeMode(options))
    const { stations, units } = this.structure
    const stationIds = new Set(scope && scope.station_ids || (this.applicationStation ? [this.applicationStation] : [])), unitIds = new Set(scope && scope.unit_ids || [])
    this.stationIds = new Set(stations.map(s => s.station_id).filter(id => stationIds.has(id)))
    this.unitIds = new Set(units.map(u => u.unit_id).filter(id => unitIds.has(id)))
    // 只有一个基地可选时直接选中，省一步。
    if (mode === 'STATIONS' && stations.length === 1) this.stationIds.add(stations[0].station_id)
    if (mode !== this.data.scopeMode) this.resetPick()
    this.setData({ roleCode: code, roles: P.roleCards(this.authority, code, this.extraRole, this.koi), scopeOptions: options, scopeMode: mode, scopeTitle: P.scopeTitle(code), scopeNote: code === 'COMPANY_ADMIN' ? '公司超级管理员管全公司，不用选范围' : '', ...this.pickState(mode) })
  },
  chooseRole(e) {
    this.touch()
    const d = this.data, kept = d.scopeMode ? { mode: d.scopeMode, station_ids: [...this.stationIds], unit_ids: [...this.unitIds] } : undefined
    this.pickRole(e.currentTarget.dataset.code, kept); this.setData({ error: '' })
  },
  chooseMode(e) {
    this.touch()
    const mode = e.currentTarget.dataset.mode, { stations } = this.structure
    if (mode === 'STATIONS' && stations.length === 1) this.stationIds.add(stations[0].station_id)
    if (mode !== this.data.scopeMode) this.resetPick()
    this.setData({ scopeMode: mode, ...this.pickState(mode), error: '' })
  },
  toggleStation(e) {
    this.touch()
    const id = e.currentTarget.dataset.id, index = this.data.stations.findIndex(s => s.station_id === id)
    if (index < 0) return
    const checked = !this.stationIds.delete(id)
    if (checked) this.stationIds.add(id)
    this.paintOne({ ['stations[' + index + '].checked']: checked }, this.stationIds.size)
  },
  toggleUnit(e) {
    this.touch()
    const id = e.currentTarget.dataset.id, at = this.data.unitGroups.findIndex(g => g.units.some(u => u.unit_id === id))
    if (at < 0) return
    const group = this.data.unitGroups[at], index = group.units.findIndex(u => u.unit_id === id), checked = !this.unitIds.delete(id)
    if (checked) this.unitIds.add(id)
    // 只看已选时，刚去掉的那口先留在原处，点错了能马上点回来
    const allChecked = checked && this.groupUnits(group.station_id, group).every(u => this.unitIds.has(u)), key = 'unitGroups[' + at + '].'
    this.paintOne({ [key + 'units[' + index + '].checked']: checked, [key + 'picked']: group.picked + (checked ? 1 : -1), [key + 'allChecked']: allChecked, [key + 'action']: P.groupAction(group.narrow, allChecked, group.found) }, this.unitIds.size)
  },
  // 组按钮管哪些塘：平时是整个基地；搜索或只看已选时，只是眼前这一组里符合的（含还没画出来的）
  groupUnits(id, group) {
    const { stations, units } = this.structure, match = P.finder(this.look.q), name = (stations.find(s => s.station_id === id) || {}).name, drawn = new Set(group.units.map(u => u.unit_id))
    return units.filter(u => u.station_id === id && (!group.narrow || drawn.has(u.unit_id) || (!this.look.only || this.unitIds.has(u.unit_id)) && match(u.name + '|' + name))).map(u => u.unit_id)
  },
  toggleGroup(e) {
    const id = e.currentTarget.dataset.id, group = this.data.unitGroups.find(g => g.station_id === id)
    if (!group) return
    this.touch()
    const rows = this.groupUnits(id, group), all = rows.every(u => this.unitIds.has(u))
    rows.forEach(u => all ? this.unitIds.delete(u) : this.unitIds.add(u))
    this.paintPick({ error: '' })
  },
  commandId(body) {
    const key = JSON.stringify(body)
    if (!this.cmd || this.cmd.key !== key) this.cmd = { key, id: f.uuid() }
    return this.cmd.id
  },
  async submit(confirmed) {
    const d = this.data
    if (d.roleCode === 'COMPANY_ADMIN') { this.setData({ error: '职责没有改动。要改成其他职责，请在上面选一个' }); return }
    const built = P.buildScope(d.scopeMode, [...this.stationIds], this.structure.units.map(u => u.unit_id).filter(id => this.unitIds.has(id)))
    if (built.error) { this.setData({ error: built.error }); return }
    // 把公司超级管理员改成其他职责：先确认后果。
    if (d.mode === 'member' && d.adminWarning && confirmed !== true) {
      wx.showModal({
        title: '确定改职责吗', content: d.name + ' 现在是公司超级管理员，改成“' + P.roleName(d.roleCode, this.koi) + '”后会失去全部管理权限。', confirmText: '确定改', confirmColor: '#D3261C',
        success: res => { if (res && res.confirm) return this.submit(true) }
      })
      return
    }
    const scope = f.session.snapshot()
    this.setData({ saving: true, error: '' })
    try {
      if (d.mode === 'add') {
        const body = { display_name: d.name.trim(), phone: P.normalizePhone(d.phone), role_code: d.roleCode, scope: built.scope, ...(d.ifStopped ? { if_stopped: d.ifStopped } : {}) }
        const result = await P.api.add(f, { client_command_id: this.commandId(body), ...body })
        if (this.hidden || !f.session.matches(scope)) return
        this.cmd = null
        const masked = P.phoneText({ phone: body.phone })
        this.setData({ saving: false, done: { text: (OUTCOME[result.outcome] || '已添加') + ' ' + (result.member && result.member.display_name || d.name.trim()), hint: '请让他用微信打开小程序，用手机号 ' + masked + ' 验证后就能直接进入公司' } })
      } else if (d.mode === 'request') {
        const body = { expected_version: this.application.version, decision: 'APPROVED', reason: '通过', role_code: d.roleCode, scope: built.scope }
        await P.api.decide(f, this.application.request_id, { client_command_id: this.commandId(body), ...body })
        if (this.hidden || !f.session.matches(scope)) return
        this.cmd = null
        wx.showToast({ title: '已通过，' + d.name + ' 已加入', icon: 'none' })
        wx.navigateBack()
      } else {
        const body = { expected_version: this.member.version, role_code: d.roleCode, scope: built.scope }
        await P.api.assign(f, this.member.membership_id, { client_command_id: this.commandId(body), ...body })
        if (this.hidden || !f.session.matches(scope)) return
        this.cmd = null
        wx.showToast({ title: '已保存', icon: 'none' })
        wx.navigateBack()
      }
    } catch (error) {
      if (this.hidden) return
      this.setData({ saving: false })
      // 提交时发现手机号状态变了：回到第①步重新判断。
      if (['PHONE_ACTIVE_HERE', 'PHONE_STOPPED_CHOICE_REQUIRED', 'NEW_PERSON_NOT_ALLOWED'].includes(error.reason_code)) this.setData({ step: 1, ifStopped: '', check: null })
      f.error(this, error)
    }
  },
  again() { this.cmd = null; this.stationIds.clear(); this.unitIds.clear(); this.resetPick(); this.setData({ done: null, step: 1, name: '', phone: '', ifStopped: '', stoppedName: '', notice: '', error: '', roleCode: '', scopeOptions: [], scopeMode: '', scopeNote: '', roles: P.roleCards(this.authority, '', '', this.koi), ...this.pickState('') }) },
  finish() { wx.navigateBack() }
})
