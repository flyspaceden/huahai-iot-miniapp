const f=require('../services/farm')
const {visibleTabs}=require('../services/permissions')
Component({
  properties: { activeIndex: { type: Number, value: -1 } },
  data: { pickerOpen: false, selected: 0, list: visibleTabs() },
  lifetimes: {
    attached() { this.pickerOwners = new Set(); this.pickerDetached = false; this.setData({ pickerOpen: false }); this.refreshNavigation(); this.unsubscribe=f.session.subscribe(()=>this.refreshNavigation()) },
    detached() { this.pickerDetached = true; if(this.unsubscribe)this.unsubscribe(); if (this.pickerOwners) this.pickerOwners.clear() }
  },
  pageLifetimes:{show(){this.refreshNavigation()}},
  methods: {
    refreshNavigation(){const scope=f.session.snapshot(),ready=!!scope.organizationId&&f.session.companyReady(scope),bootstrap=ready?f.session.load('bootstrap',{}):{};this.setData({list:visibleTabs(f.permissions(),ready,bootstrap.capabilities||{})})},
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
    if(!this.data.list.some(item=>item.pagePath===path)){wx.showToast({title:'当前账号没有此项权限，请联系公司管理员',icon:'none'});return}
    wx.switchTab({ url: path })
  } }
})
