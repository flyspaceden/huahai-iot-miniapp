const storage = require('../../../../services/storage')
const cloud = require('../../../../services/cloud')
const resources = require('../../../../services/resources')

const ROLE_SUPER_ADMIN = 'super_admin'

function formatTimestamp(ts) {
  if (!ts) return ''
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n) => (n < 10 ? `0${n}` : `${n}`)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function mapRoleLabel(role) {
  switch (role) {
    case 'super_admin': return '超级管理员'
    case 'tenant_admin': return '总管理员'
    case 'manager': return '经理'
    default: return '员工'
  }
}

Page({
  data: {
    tenantId: '',
    tenantName: '',
    roleLabel: '',
    roleInfo: null,
    loading: true,
    adminLoading: false,
    adminList: [],
    searchKeyword: '',
    searchLoading: false,
    searchResults: [],
    searchPerformed: false,
    saving: false,
    error: ''
  },

  async onLoad(options = {}) {
    const tenantId = options.tenantId ? decodeURIComponent(options.tenantId) : ''
    const tenantName = options.tenantName ? decodeURIComponent(options.tenantName) : ''
    if (!tenantId) {
      wx.showToast({ title: '缺少授权企业信息', icon: 'none' })
      setTimeout(() => wx.navigateBack({ delta: 1 }), 600)
      return
    }
    this._tenantNameMap = this._tenantNameMap || {}
    this._tenantNamePromise = null
    this.setData({ tenantId, tenantName }, () => {
      this.initialize()
    })
  },

  async initialize() {
    this.setData({ loading: true, error: '' })
    try {
      const openid = await this.ensureOpenid()
      if (!openid) {
        wx.showToast({ title: '未登录', icon: 'none' })
        setTimeout(() => wx.navigateBack({ delta: 1 }), 600)
        return
      }
      const role = await resources.getUserRole(openid)
      if (!role || role.role !== ROLE_SUPER_ADMIN) {
        wx.showToast({ title: '仅超级管理员可操作', icon: 'none' })
        setTimeout(() => wx.navigateBack({ delta: 1 }), 800)
        return
      }
      this.setData({
        roleInfo: role,
        roleLabel: '超级管理员'
      })
      await this.loadAdmins()
    } catch (err) {
      console.warn('initialize set-admin page failed', err)
      this.setData({ error: err && err.message ? err.message : '加载失败，请稍后重试' })
    } finally {
      this.setData({ loading: false })
    }
  },

  async ensureOpenid() {
    const cached = storage.getLocalUser() || {}
    if (cached.openid) return cached.openid
    try {
      const openid = await cloud.loginAndEnsureUser(cached.profile || null)
      storage.setLocalUser({ ...cached, openid })
      return openid
    } catch (err) {
      console.warn('ensure openid failed', err)
      return ''
    }
  },

  async loadAdmins() {
    this.setData({ adminLoading: true })
    try {
      const res = await resources.listUserRoles({
        tenantId: this.data.tenantId,
        role: 'tenant_admin',
        limit: 50
      })
      const list = Array.isArray(res && res.list) ? res.list : []
      const mappedRaw = list.map((item) => {
        if (!item) return null
        const openid = item.openid || item._id || ''
        if (!openid) return null
        const displayName =
          item.nicknameSnapshot ||
          (item.user && item.user.nickname) ||
          (openid.length > 10 ? `${openid.slice(0, 6)}...${openid.slice(-4)}` : openid)
        return {
          openid,
          displayName,
          updatedAtLabel: item.updatedAt ? formatTimestamp(item.updatedAt) : ''
        }
      }).filter(Boolean)
      const mapped = mappedRaw.map((entry, idx) => ({
        ...entry,
        _last: idx === mappedRaw.length - 1
      }))
      this.setData({ adminList: mapped })
    } catch (err) {
      console.warn('load tenant admins failed', err)
      wx.showToast({ title: err && err.message ? err.message : '加载失败', icon: 'none' })
    } finally {
      this.setData({ adminLoading: false })
    }
  },

  onReloadAdmins() {
    this.loadAdmins()
  },

  onSearchInput(e) {
    const value = e && e.detail !== undefined ? e.detail : ''
    this.setData({
      searchKeyword: value,
      ...(value ? {} : { searchResults: [], searchPerformed: false })
    })
  },

  onClearSearch() {
    this.setData({ searchKeyword: '', searchResults: [], searchPerformed: false })
  },

  onSearch() {
    this.performSearch()
  },

  async ensureTenantNameMap(forceRefresh = false) {
    if (!forceRefresh && this._tenantNameMap && Object.keys(this._tenantNameMap).length) {
      return this._tenantNameMap
    }
    if (this._tenantNamePromise) {
      return this._tenantNamePromise
    }
    this._tenantNamePromise = (async () => {
      try {
        const res = await resources.listTenants({})
        const list = Array.isArray(res && res.list) ? res.list : []
        const map = { ...(this._tenantNameMap || {}) }
        list.forEach((item) => {
          if (!item) return
          const id = item._id || item.id || item.tenantId || ''
          if (!id || map[id]) return
          map[id] = item.name || id
        })
        this._tenantNameMap = map
        return map
      } catch (err) {
        console.warn('load tenant map failed', err)
        return this._tenantNameMap || {}
      } finally {
        this._tenantNamePromise = null
      }
    })()
    return this._tenantNamePromise
  },

  async performSearch() {
    const keyword = (this.data.searchKeyword || '').trim()
    if (!keyword) {
      wx.showToast({ title: '请输入搜索关键词', icon: 'none' })
      return
    }
    this.setData({ searchLoading: true, searchPerformed: true })
    try {
      const res = await resources.searchUsers({
        keyword,
        tenantId: this.data.tenantId
      })
      const admins = new Set(this.data.adminList.map(item => item.openid))
      const list = Array.isArray(res && res.list) ? res.list : []
      const tenantIds = Array.from(new Set(list.map(item => (item && item.tenantId) ? item.tenantId : '').filter(Boolean)))
      let tenantNameMap = this._tenantNameMap || {}
      if (tenantIds.length) {
        const unresolved = tenantIds.filter(id => !tenantNameMap[id])
        if (unresolved.length || !Object.keys(tenantNameMap).length) {
          tenantNameMap = await this.ensureTenantNameMap(true).catch(() => this._tenantNameMap || {})
        }
      }
      const mappedRaw = list.map((item) => {
        if (!item || !item.openid) return null
        const displayName = item.nickname || (item.openid.length > 10 ? `${item.openid.slice(0, 6)}...${item.openid.slice(-4)}` : item.openid)
        const subParts = []
        if (item.role) subParts.push(`当前角色：${mapRoleLabel(item.role)}`)
        const tenantId = item.tenantId || ''
        const tenantName = tenantId ? (tenantNameMap[tenantId] || '') : ''
        if (tenantId) {
          subParts.push(`所属企业：${tenantName || '未识别企业'}`)
        }
        return {
          openid: item.openid,
          displayName,
          subLabel: subParts.join(' · '),
          isAssigned: admins.has(item.openid),
          tenantName,
          tenantId
        }
      }).filter(Boolean)
      const mapped = mappedRaw.map((entry, idx) => ({
        ...entry,
        _last: idx === mappedRaw.length - 1
      }))
      this.setData({ searchResults: mapped })
    } catch (err) {
      console.warn('search users failed', err)
      wx.showToast({ title: err && err.message ? err.message : '搜索失败', icon: 'none' })
      this.setData({ searchResults: [] })
    } finally {
      this.setData({ searchLoading: false })
    }
  },

  async onAssignAdmin(e) {
    const { openid, nickname, disabled } = e.currentTarget.dataset || {}
    const isDisabled = disabled === true || disabled === 'true' || disabled === 1 || disabled === '1'
    if (!openid || this.data.saving || isDisabled) return
    this.setData({ saving: true })
    try {
      await resources.saveUserRole({
        openid,
        role: 'tenant_admin',
        tenantId: this.data.tenantId,
        nickname: nickname || ''
      })
      wx.showToast({ title: '已设为总管理员', icon: 'success' })
      await this.loadAdmins()
      this.setData({ searchResults: [], searchPerformed: false, searchKeyword: '' })
    } catch (err) {
      console.warn('assign tenant admin failed', err)
      wx.showToast({ title: err && err.message ? err.message : '设置失败', icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },

  async onRemoveAdmin(e) {
    const { openid } = e.currentTarget.dataset || {}
    if (!openid || this.data.saving) return
    wx.showModal({
      title: '移除确认',
      content: '确认移除该总管理员吗？',
      success: async (res) => {
        if (!res.confirm) return
        this.setData({ saving: true })
        try {
          await resources.removeUserRole(openid, { tenantId: this.data.tenantId })
          wx.showToast({ title: '已移除', icon: 'success' })
          await this.loadAdmins()
        } catch (err) {
          console.warn('remove tenant admin failed', err)
          wx.showToast({ title: err && err.message ? err.message : '操作失败', icon: 'none' })
        } finally {
          this.setData({ saving: false })
        }
      }
    })
  }
})
