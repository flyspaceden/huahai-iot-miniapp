const cloud = require('../../services/cloud')
const resources = require('../../services/resources')
const storage = require('../../services/storage')

function buildRoleLabel(role) {
  switch (role) {
    case 'super_admin':
      return '超级管理员'
    case 'tenant_admin':
      return '总管理员'
    case 'manager':
      return '经理'
    default:
      return '员工'
  }
}

function buildQuery(params = {}) {
  const entries = Object.entries(params).filter(([_, value]) => value !== undefined && value !== null && value !== '')
  if (!entries.length) return ''
  return `?${entries.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}`
}

Page({
  data: {
    loading: true,
    roleInfo: null,
    roleLabel: '',
    tenantId: '',
    tenantName: '',
    stats: { species: 0, groups: 0, units: 0, staff: 0 },
    notice: '',
    canManageManagers: false,
    canManageStaff: false,
    canManageSpecies: false,
    canManageStructure: false
  },
  async onLoad(options = {}) {
    this.routeOptions = { ...options }
    await this.initialize()
  },
  async onShow() {
    if (this.data.roleInfo) {
      await this.loadWorkspaceOverview()
    }
  },
  async initialize() {
    this.setData({ loading: true })
    try {
      const opts = this.routeOptions || {}
      let role = this.buildRoleFromOptions(opts)
      if (!role) {
        const openid = await this.ensureOpenid()
        if (!openid) {
          wx.showToast({ title: '未登录', icon: 'none' })
          wx.switchTab({ url: '/pages/user/index' })
          return
        }
        role = await resources.getUserRole(openid)
        const optionTenantId = opts.tenantId ? decodeURIComponent(opts.tenantId) : ''
        if (optionTenantId && (!role.tenantId || role.tenantId !== optionTenantId)) {
          role = { ...role, tenantId: optionTenantId }
        }
        const optionRole = opts.role ? decodeURIComponent(opts.role) : ''
        if (optionRole && optionRole !== role.role) {
          role = { ...role, role: optionRole }
        }
        if (opts.tenantName) {
          role = { ...role, tenantName: decodeURIComponent(opts.tenantName) }
        }
      }
      const tenantName = opts.tenantName
        ? decodeURIComponent(opts.tenantName)
        : (role && role.tenantName ? role.tenantName : '')
      this.bootstrapWithRole(role, tenantName)
      await this.loadWorkspaceOverview()
    } catch (err) {
      console.warn('init company page failed', err)
      this.setData({ notice: err && err.message ? err.message : '加载失败，请稍后重试' })
    } finally {
      this.setData({ loading: false })
    }
  },
  buildRoleFromOptions(opts) {
    if (!opts) return null
    const roleCode = opts.role ? decodeURIComponent(opts.role) : ''
    const tenantId = opts.tenantId ? decodeURIComponent(opts.tenantId) : ''
    if (!roleCode || !tenantId) return null
    const payload = {
      role: roleCode,
      tenantId
    }
    if (opts.tenantName) {
      payload.tenantName = decodeURIComponent(opts.tenantName)
    }
    return payload
  },
  bootstrapWithRole(role, tenantName = '') {
    if (!role || role.role === 'staff') {
      wx.showToast({ title: '仅管理员可访问', icon: 'none' })
      setTimeout(() => wx.switchTab({ url: '/pages/user/index' }), 400)
      return
    }
    const roleLabel = buildRoleLabel(role.role)
    const canManageManagers = ['super_admin', 'tenant_admin'].includes(role.role)
    const canManageStaff = ['super_admin', 'tenant_admin', 'manager'].includes(role.role)
    const canManageSpecies = ['super_admin', 'tenant_admin', 'manager'].includes(role.role)
    const canManageStructure = ['super_admin', 'tenant_admin', 'manager'].includes(role.role)
    this.setData({
      roleInfo: role,
      roleLabel,
      tenantId: role.tenantId || '',
      tenantName: tenantName || role.tenantName || this.data.tenantName || '',
      canManageManagers,
      canManageStaff,
      canManageSpecies,
      canManageStructure
    })
    if (!role.tenantId) {
      this.setData({ notice: '请在授权企业管理中选择目标授权企业后再进入该页面' })
    } else {
      this.setData({ notice: '' })
    }
  },
  async ensureOpenid() {
    const local = storage.getLocalUser() || {}
    if (local.openid) return local.openid
    try {
      const openid = await cloud.loginAndEnsureUser(local.profile || null)
      storage.setLocalUser({ ...local, openid })
      return openid
    } catch (err) {
      console.warn('ensure openid failed', err)
      return ''
    }
  },
  async loadWorkspaceOverview() {
    const { roleInfo } = this.data
    if (!roleInfo) return
    if (!roleInfo.tenantId) {
      this.setData({ notice: '请先在授权企业管理中选择目标授权企业', stats: { species: 0, groups: 0, units: 0, staff: 0 } })
      return
    }
    try {
      const tree = await resources.getResourceTree({
        tenantId: roleInfo.tenantId,
        forceRefresh: true
      })
      const speciesCount = Array.isArray(tree.species) ? tree.species.length : 0
      const groupCount = Array.isArray(tree.groups) ? tree.groups.length : 0
      const unitCount = Array.isArray(tree.units) ? tree.units.length : 0
      const stats = { species: speciesCount, groups: groupCount, units: unitCount, staff: 0 }
      this.setData({ stats, notice: '' })
    } catch (err) {
      console.warn('load workspace overview failed', err)
      this.setData({ notice: err && err.message ? err.message : '数据加载失败' })
    }
  },
  navigateToManagers() {
    if (!this.data.canManageManagers) return
    const tenantId = this.data.roleInfo ? this.data.roleInfo.tenantId : ''
    if (!tenantId) {
      wx.showToast({ title: '请先选择授权企业', icon: 'none' })
      return
    }
    const query = buildQuery({
      mode: 'manager',
      tenantId,
      tenantName: this.data.tenantName || '',
      role: this.data.roleInfo ? this.data.roleInfo.role : ''
    })
    wx.navigateTo({ url: `/pages/company/people/index${query}` })
  },
  navigateToStaff() {
    if (!this.data.canManageStaff) return
    const tenantId = this.data.roleInfo ? this.data.roleInfo.tenantId : ''
    if (!tenantId) {
      wx.showToast({ title: '请先选择授权企业', icon: 'none' })
      return
    }
    const query = buildQuery({
      mode: 'staff',
      tenantId,
      tenantName: this.data.tenantName || '',
      role: this.data.roleInfo ? this.data.roleInfo.role : ''
    })
    wx.navigateTo({ url: `/pages/company/people/index${query}` })
  },
  navigateToSpecies() {
    if (!this.data.canManageSpecies) {
      wx.showToast({ title: '仅总管理员可管理物种', icon: 'none' })
      return
    }
    const tenantId = this.data.roleInfo ? this.data.roleInfo.tenantId : ''
    if (!tenantId) {
      wx.showToast({ title: '请先选择授权企业', icon: 'none' })
      return
    }
    const query = buildQuery({
      tenantId,
      tenantName: this.data.tenantName || '',
      role: this.data.roleInfo ? this.data.roleInfo.role : ''
    })
    wx.navigateTo({ url: `/pages/company/species/index${query}` })
  },
  navigateToStructure() {
    if (!this.data.canManageStructure) {
      wx.showToast({ title: '暂无权限', icon: 'none' })
      return
    }
    const tenantId = this.data.roleInfo ? this.data.roleInfo.tenantId : ''
    if (!tenantId) {
      wx.showToast({ title: '请先选择授权企业', icon: 'none' })
      return
    }
    const query = buildQuery({
      tenantId,
      tenantName: this.data.tenantName || '',
      role: this.data.roleInfo ? this.data.roleInfo.role : ''
    })
    wx.navigateTo({ url: `/pages/company/structure/index${query}` })
  },
  navigateBack() {
    wx.navigateBack({ delta: 1 })
  }
})
