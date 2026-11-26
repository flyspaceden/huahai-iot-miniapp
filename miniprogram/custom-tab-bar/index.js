const f=require('../services/farm')
const {visibleTabs,isScreenViewer,businessTypeOf}=require('../services/permissions')
const P=require('../services/people')
Component({
  properties: { activeIndex: { type: Number, value: -1 } },
  data: { pickerOpen: false, selected: 0, list: visibleTabs(), loginAlertCount: 0, approvalCount: 0 },
  lifetimes: {
    attached() { this.pickerOwners = new Set(); this.pickerDetached = false; this.setData({ pickerOpen: false }); this.refreshNavigation(); this.unsubscribe=f.session.subscribe(()=>this.refreshNavigation()) },
    detached() { this.pickerDetached = true; if(this.unsubscribe)this.unsubscribe(); if (this.pickerOwners) this.pickerOwners.clear() }
  },
  pageLifetimes:{show(){this.refreshNavigation();this.refreshAlert()}},
  methods: {
    // “我的”红点：新的电脑登录（GET /me 的 login_alert_count）或有人申请加入待批准（/me/member-authority）。
    // 60 秒内不重复读，读不到就保持原样。
    async refreshAlert(force) {
      const scope = f.session.snapshot()
      if (!scope.userId) { if (this.data.loginAlertCount || this.data.approvalCount) this.setData({ loginAlertCount: 0, approvalCount: 0 }); return }
      const now = Date.now(), key = scope.userId + ':' + (scope.organizationId || '')
      // 换了人或换了公司：旧红点作废，立即重读，不等 60 秒。
      if (this.alertKey !== key) { this.alertKey = key; this.alertAt = 0; if (this.data.loginAlertCount || this.data.approvalCount) this.setData({ loginAlertCount: 0, approvalCount: 0 }) }
      if (!force && this.alertAt && now - this.alertAt < 60000) return
      this.alertAt = now
      try {
        const me = await f.api.get('/me', { company: false })
        if (!this.pickerDetached) this.setData({ loginAlertCount: Number(me && me.login_alert_count) || 0 })
      } catch (_) { /* 红点只是提示，读不到不打扰 */ }
      if (!scope.organizationId || !f.session.companyReady(scope)) { if (this.data.approvalCount) this.setData({ approvalCount: 0 }); return }
      try {
        const authority = await P.api.authority(f)
        if (!this.pickerDetached && f.session.matches(scope)) this.setData({ approvalCount: authority.kind !== 'NONE' ? Number(authority.pendingCount) || 0 : 0 })
      } catch (_) { /* 同上 */ }
    },
    setApprovals(count) { this.setData({ approvalCount: Number(count) || 0 }) },
    setAlert(count) { this.alertAt = Date.now(); this.setData({ loginAlertCount: Number(count) || 0 }) },
    refreshNavigation(){const scope=f.session.snapshot(),ready=!!scope.organizationId&&f.session.companyReady(scope),bootstrap=ready?f.session.load('bootstrap',{}):{};this.setData({list:visibleTabs(f.permissions(),ready,bootstrap.capabilities||{},isScreenViewer(bootstrap),businessTypeOf(bootstrap))})},
    // 多个选择框共用底栏，最后一个关闭后才恢复。
    setPickerOpen(owner, open) {
      if (this.pickerDetached) return
      const owners = this.pickerOwners || (this.pickerOwners = new Set())
      if (open) owners.add(owner); else owners.delete(owner)
      const pickerOpen = owners.size > 0
      if (this.data.pickerOpen !== pickerOpen) this.setData({ pickerOpen })
    },
    switchTab(e) {
    if (this.data.pickerOpen) return
    this.refreshNavigation()
    const path=e.currentTarget.dataset.path
    if(!this.data.list.some(item=>item.pagePath===path)){wx.showToast({title:'当前账号没有此项权限，请联系公司超级管理员',icon:'none'});return}
    wx.switchTab({ url: path })
  } }
})
