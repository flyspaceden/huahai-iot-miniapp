// 分步添加人员 / 通过申请 / 改职责和塘：① 姓名手机号 → ② 职责 → ③ 范围 → 提交。
//   无参数        添加人员（从①开始）
//   request=<id>  通过申请（①只读，③默认选申请的基地，按钮“通过并加入”）
//   member=<id>   改职责和塘（从②开始）
const f = require('../../services/farm')
const P = require('../../services/people')
const OUTCOME = { CREATED: '已添加', ADDED_EXISTING: '已添加', RESTORED: '已恢复', NEW_PERSON: '已添加' }
Page({
  data: { mode: 'add', step: 1, ready: false, loading: false, checking: false, saving: false, error: '', notice: '', name: '', phone: '', identityLocked: false, wantText: '', check: null, canMemberLink: false, existingId: '', stoppedName: '', canNewPerson: false, newPersonHint: '', ifStopped: '', roles: [], roleCode: '', scopeOptions: [], scopeMode: '', stations: [], units: [], done: null, submitText: '提交', title: '添加人员' },
  onLoad(options = {}) { this.opts = { request: options.request || '', member: options.member || '' } },
  onShow() { this.hidden = false; if (!this.started) return this.init() },
  onHide() { this.hidden = true },
  onUnload() { this.hidden = true; this.started = false },
  async init() {
    if (!f.requireCompany(this)) return
    this.started = true
    const opts = this.opts || {}
    const scope = f.session.snapshot(), active = () => !this.hidden && f.session.matches(scope)
    this.setData({ loading: true, error: '' })
    try {
      const authority = this.authority = await P.api.authority(f)
      if (!active()) return
      if (authority.kind === 'NONE') throw new Error('当前账号没有人员管理权限')
      const structure = await P.api.structure(f, authority)
      if (!active()) return
      this.structure = structure
      const mode = opts.request ? 'request' : opts.member ? 'member' : 'add'
      const base = { mode, loading: false, ready: true, roles: P.roleCards(authority, ''), stations: structure.stations.map(s => ({ ...s, checked: false })), units: structure.units.map(u => ({ ...u, checked: false })), title: mode === 'member' ? '改职责和塘' : mode === 'request' ? '通过申请' : '添加人员', submitText: mode === 'request' ? '通过并加入' : mode === 'member' ? '保存' : '添加' }
      if (mode === 'request') {
        const application = (await P.api.pending(f)).find(row => row.request_id === opts.request)
        if (!active()) return
        if (!application) throw new Error('这条申请已经处理过了，请回到名单刷新')
        this.application = application
        this.setData({ ...base, name: application.applicant_name, phone: P.phoneText(application), identityLocked: true, wantText: application.wantText })
        this.applicationStation = application.station_id || ''
      } else if (mode === 'member') {
        const member = await P.api.member(f, opts.member)
        if (!active()) return
        if (!member.can_manage) throw new Error('这个人不在你能管的范围内，请联系公司超级管理员')
        this.member = member
        this.setData({ ...base, name: member.display_name, phone: P.phoneText(member), identityLocked: true, step: 2 })
        this.pickRole(P.roleCards(authority, '').some(r => r.code === member.role_code) ? member.role_code : '', member.scope)
      } else this.setData(base)
    } catch (error) { if (active()) { this.setData({ loading: false }); f.error(this, error) } }
  },
  touch() { this.cmd = null },
  input(e) { this.touch(); this.setData({ [e.currentTarget.dataset.field]: e.detail.value, error: '', check: null, stoppedName: '', newPersonHint: '', ifStopped: '', canMemberLink: false, notice: '' }) },
  // 手机号检查：新的人 / 同一个人直接往下走；已在本公司或已停用的先让操作的人决定。
  async next() {
    if (this.data.checking || this.data.saving) return
    if (this.data.step === 1) return this.checkPhone()
    if (this.data.step === 2) {
      if (!this.data.roleCode) { this.setData({ error: '请先选一个职责' }); return }
      this.setData({ step: 3, error: '' }); return
    }
    return this.submit()
  },
  async checkPhone() {
    if (this.data.mode === 'request') { this.setData({ step: 2, error: '' }); return }
    const name = this.data.name.trim(), phone = P.normalizePhone(this.data.phone)
    if (!name || name.length > 40) { this.setData({ error: '请填写姓名（40 字以内）' }); return }
    if (!P.phoneValid(phone)) { this.setData({ error: '请填写正确的 11 位手机号' }); return }
    if (this.data.ifStopped) { this.setData({ step: 2, error: '' }); return }
    const scope = f.session.snapshot()
    this.setData({ checking: true, error: '' })
    try {
      const result = await P.api.phoneCheck(f, phone)
      if (this.hidden || !f.session.matches(scope)) return
      if (result.outcome === 'ACTIVE_HERE') {
        const member = result.member || {}
        this.setData({ checking: false, error: '这个手机号已在本公司：' + (result.display_name || member.display_name || '') + '，' + P.roleName(member.role_code), canMemberLink: !!member.can_manage, existingId: member.membership_id || '' })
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
    const first = this.data.mode === 'member' ? 2 : 1
    if (this.data.step > first) this.setData({ step: this.data.step - 1, error: '' })
    else wx.navigateBack()
  },
  pickRole(code, scope) {
    const options = code ? P.scopeOptions(code, this.authority) : []
    const keep = scope && scope.mode && options.some(o => o.mode === scope.mode) ? scope.mode : ''
    const preset = this.applicationStation && !scope ? 'STATIONS' : ''
    const mode = keep || (options.some(o => o.mode === preset) ? preset : P.defaultScopeMode(options))
    const stationIds = new Set(scope && scope.station_ids || (this.applicationStation ? [this.applicationStation] : []))
    const unitIds = new Set(scope && scope.unit_ids || [])
    const stations = this.data.stations.map(s => ({ ...s, checked: stationIds.has(s.station_id) }))
    // 只有一个基地可选时直接选中，省一步。
    if (mode === 'STATIONS' && stations.length === 1) stations[0].checked = true
    this.setData({ roleCode: code, roles: P.roleCards(this.authority, code), scopeOptions: options, scopeMode: mode, stations, units: this.data.units.map(u => ({ ...u, checked: unitIds.has(u.unit_id) })) })
  },
  chooseRole(e) {
    this.touch()
    const d = this.data, kept = d.scopeMode ? { mode: d.scopeMode, station_ids: d.stations.filter(s => s.checked).map(s => s.station_id), unit_ids: d.units.filter(u => u.checked).map(u => u.unit_id) } : undefined
    this.pickRole(e.currentTarget.dataset.code, kept); this.setData({ error: '' })
  },
  chooseMode(e) {
    this.touch()
    const mode = e.currentTarget.dataset.mode, stations = this.data.stations.slice()
    if (mode === 'STATIONS' && stations.length === 1) stations[0] = { ...stations[0], checked: true }
    this.setData({ scopeMode: mode, stations, error: '' })
  },
  toggleStation(e) { this.touch(); const id = e.currentTarget.dataset.id; this.setData({ stations: this.data.stations.map(s => s.station_id === id ? { ...s, checked: !s.checked } : s), error: '' }) },
  toggleUnit(e) { this.touch(); const id = e.currentTarget.dataset.id; this.setData({ units: this.data.units.map(u => u.unit_id === id ? { ...u, checked: !u.checked } : u), error: '' }) },
  commandId(body) {
    const key = JSON.stringify(body)
    if (!this.cmd || this.cmd.key !== key) this.cmd = { key, id: f.uuid() }
    return this.cmd.id
  },
  async submit() {
    const d = this.data
    const built = P.buildScope(d.scopeMode, d.stations.filter(s => s.checked).map(s => s.station_id), d.units.filter(u => u.checked).map(u => u.unit_id))
    if (built.error) { this.setData({ error: built.error }); return }
    const scope = f.session.snapshot()
    this.setData({ saving: true, error: '' })
    try {
      if (d.mode === 'add') {
        const body = { display_name: d.name.trim(), phone: P.normalizePhone(d.phone), role_code: d.roleCode, scope: built.scope, ...(d.ifStopped ? { if_stopped: d.ifStopped } : {}) }
        const result = await P.api.add(f, { client_command_id: this.commandId(body), ...body })
        if (this.hidden || !f.session.matches(scope)) return
        this.cmd = null
        this.setData({ saving: false, done: { text: (OUTCOME[result.outcome] || '已添加') + ' ' + (result.member && result.member.display_name || d.name.trim()) } })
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
  again() { this.cmd = null; this.setData({ done: null, step: 1, name: '', phone: '', ifStopped: '', stoppedName: '', notice: '', error: '', roleCode: '', scopeOptions: [], scopeMode: '', roles: P.roleCards(this.authority, ''), stations: this.data.stations.map(s => ({ ...s, checked: false })), units: this.data.units.map(u => ({ ...u, checked: false })) }) },
  finish() { wx.navigateBack() }
})
