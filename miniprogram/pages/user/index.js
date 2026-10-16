const storage = require('../../services/storage')
const cloud = require('../../services/cloud')
const resources = require('../../services/resources')
const config = require('../../config')

Page({
  data: {
    version: config.version,
    openid: '',
    originalForm: { nickname: '', phone: '', address: '' },
    isDirty: false,
    displayId: '',
    form: { nickname: '', phone: '', address: '' },
    avatarEmoji: '👤',
    avatarUrl: '',
    role: null,
    isAdmin: false
  },
  async onShow() {
    await this.ensureOpenid()
    await this.loadFromCloud()
    await this.loadRole()
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 2 })
    }
  },
  async ensureOpenid() {
    if (this.data.openid) return this.data.openid
    const cached = storage.getLocalUser() || {}
    let openid = cached.openid || ''
    if (!openid) {
      try {
        openid = await cloud.loginAndEnsureUser(cached.profile || null)
        storage.setLocalUser({ ...cached, openid })
      } catch (e) {
        console.warn('ensure openid failed', e)
        openid = ''
      }
    }
    const displayId = openid ? (openid.length > 10 ? `${openid.slice(0, 6)}...${openid.slice(-4)}` : openid) : ''
    this.setData({ openid, displayId })
    return openid
  },
  async loadFromCloud() {
    const openid = this.data.openid || await this.ensureOpenid()
    if (!openid) return
    const doc = await cloud.getUser(openid)
    if (doc) {
      const form = { nickname: doc.nickname || '', phone: doc.phone || '', address: doc.address || '' }
      this.setData({ form, originalForm: { ...form }, isDirty: false })
      if (doc.avatar) {
        try {
          const list = await cloud.getTempUrls([doc.avatar])
          const url = list && list[0] && list[0].tempFileURL
          if (url) this.setData({ avatarUrl: url })
        } catch (e) {}
      }
    }
  },
  onInput(e) {
    const name = e.currentTarget.dataset.name
    const detail = e.detail
    const value = detail && typeof detail === 'object' && detail.value !== undefined ? detail.value : detail
    const form = { ...this.data.form, [name]: value }
    const isDirty = JSON.stringify(form) !== JSON.stringify(this.data.originalForm)
    this.setData({ form, isDirty })
  },
  async onSave() {
    const openid = await this.ensureOpenid()
    if (!openid) { wx.showToast({ title: '未登录', icon: 'none' }); return }
    try {
      await cloud.updateUser(openid, { ...this.data.form })
      const cached = storage.getLocalUser() || {}
      storage.setLocalUser({ ...cached, profile: { ...(cached.profile || {}), ...this.data.form } })
      this.setData({ originalForm: { ...this.data.form }, isDirty: false })
      wx.showToast({ title: '已保存' })
    } catch (e) { wx.showToast({ title: '保存失败', icon: 'none' }) }
  },
  async onRefresh() { await this.loadFromCloud(); wx.showToast({ title: '已刷新' }) },
  clearLocal() {
    wx.showModal({
      title: '清空本地数据', content: '将删除本地照片与当日信息草稿', success(res){
        if(res.confirm){
          try { wx.removeStorageSync('photos'); wx.removeStorageSync('dailyInfos') } catch(e) {}
          wx.showToast({ title: '已清空' })
        }
      }
    })
  },
  async onPickAvatar(){
    const openid = await this.ensureOpenid()
    if (!openid) { wx.showToast({ title: '未登录', icon: 'none' }); return }
    try {
      const res = await wx.showActionSheet({ itemList: ['相册选择', '拍照拍摄'] })
      const sourceType = res.tapIndex === 1 ? ['camera'] : ['album']
      const img = await wx.chooseImage({ count: 1, sourceType })
      const filePath = img.tempFilePaths[0]
      const cloudPath = `avatars/${openid}_${Date.now()}.jpg`
      const fileId = await cloud.uploadToCloud(filePath, cloudPath)
      await cloud.updateUser(openid, { avatar: fileId })
      const list = await cloud.getTempUrls([fileId])
      const url = list && list[0] && list[0].tempFileURL
      if (url) this.setData({ avatarUrl: url })
      wx.showToast({ title: '头像已更新' })
    } catch (e) { /* 用户取消或失败 */ }
  },
  async onCopyId() {
    const openid = await this.ensureOpenid()
    if (!openid) { wx.showToast({ title: '未登录', icon: 'none' }); return }
    wx.setClipboardData({ data: openid, success: () => wx.showToast({ title: '账号已复制' }) })
  },
  async loadRole() {
    const openid = this.data.openid || await this.ensureOpenid()
    if (!openid) return
    try {
      const role = await resources.getUserRole(openid)
      const roleCode = role && role.role ? role.role : 'staff'
      const isAdmin = ['super_admin', 'tenant_admin', 'manager'].includes(roleCode)
      this.setData({ role, isAdmin })
    } catch (err) {
      console.warn('load role failed', err)
      this.setData({ role: { role: 'staff' }, isAdmin: false })
    }
  },
  goDaily() { wx.navigateTo({ url: '/pages/daily/index' }) },
  goHistory() { wx.navigateTo({ url: '/pages/history/index' }) },
  goGallery() { wx.switchTab({ url: '/pages/gallery/index' }) },
  goAdmin() {
    if (!this.data.isAdmin) {
      wx.showToast({ title: '仅管理员可访问', icon: 'none' })
      return
    }
    const role = this.data.role || { role: '' }
    const roleCode = role.role || ''
    if (roleCode === 'super_admin') {
      wx.navigateTo({ url: '/pages/admin/index' })
      return
    }
    if (['tenant_admin', 'manager'].includes(roleCode)) {
      const tenantId = role.tenantId || ''
      if (!tenantId) {
        wx.showToast({ title: '尚未绑定授权企业', icon: 'none' })
        return
      }
      const tenantName = role.tenantName || ''
      const params = [
        `role=${encodeURIComponent(roleCode)}`,
        `tenantId=${encodeURIComponent(tenantId)}`
      ]
      if (tenantName) {
        params.push(`tenantName=${encodeURIComponent(tenantName)}`)
      }
      const url = `/pages/company/index?${params.join('&')}`
      wx.navigateTo({ url })
      return
    }
    wx.showToast({ title: '暂无权限', icon: 'none' })
  }
})
