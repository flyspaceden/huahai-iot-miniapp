const cloud = require('../../../services/cloud')
const resources = require('../../../services/resources')
const storage = require('../../../services/storage')

const ROLE_SUPER_ADMIN = 'super_admin'
const ROLE_TENANT_ADMIN = 'tenant_admin'
const ROLE_MANAGER = 'manager'

Page({
  data: {
    loading: true,
    roleInfo: null,
    tenantId: '',
    tenantName: '',
    speciesList: [],
    selectedSpeciesId: '',
    selectedSpeciesName: '',
    speciesPickerVisible: false,
    speciesPickerOptions: [],
    groups: [],
    units: [],
    groupCountInput: '',
    unitCountInput: '',
    savingStructure: false,
    notice: '',
    groupSavingId: '',
    unitSavingId: '',
    groupPickerVisible: false,
    groupPickerUnitId: '',
    groupPickerOptions: [],
    groupNameMap: { '': '未分配' }
  },
  async onLoad(options = {}) {
    this.routeTenantId = options && options.tenantId ? decodeURIComponent(options.tenantId) : ''
    this.routeTenantName = options && options.tenantName ? decodeURIComponent(options.tenantName) : ''
    this.routeRoleCode = options && options.role ? decodeURIComponent(options.role) : ''
    this.setData({ tenantName: this.routeTenantName || '' })
    await this.initialize()
  },
  async initialize() {
    this.setData({ loading: true, notice: '' })
    try {
      const openid = await this.ensureOpenid()
      if (!openid) {
        wx.showToast({ title: '未登录', icon: 'none' })
        wx.switchTab({ url: '/pages/user/index' })
        return
      }
      let role = await resources.getUserRole(openid)
      if (this.routeTenantId) {
        role = { ...role, tenantId: this.routeTenantId }
      }
      if (this.routeRoleCode) {
        role = { ...role, role: this.routeRoleCode }
      }
      if (!role || ![ROLE_SUPER_ADMIN, ROLE_TENANT_ADMIN, ROLE_MANAGER].includes(role.role)) {
        wx.showToast({ title: '暂无权限', icon: 'none' })
        setTimeout(() => wx.navigateBack({ delta: 1 }), 400)
        return
      }
      if (!role.tenantId && role.role !== ROLE_SUPER_ADMIN) {
        this.setData({ notice: '请先绑定授权企业后再管理结构' })
        return
      }
      if (role.role === ROLE_SUPER_ADMIN && !role.tenantId) {
        this.setData({ notice: '请先选择需要维护的授权企业' })
        return
      }
      this.setData({ roleInfo: role, tenantId: role.tenantId || '', tenantName: this.routeTenantName || this.data.tenantName })
      await this.loadSpecies()
    } catch (err) {
      console.warn('init structure page failed', err)
      this.setData({ notice: err && err.message ? err.message : '加载失败，请稍后重试' })
    } finally {
      this.setData({ loading: false })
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
  async loadSpecies() {
    const params = { limit: 200 }
    if (this.data.roleInfo && this.data.roleInfo.tenantId) params.tenantId = this.data.roleInfo.tenantId
    const res = await resources.listSpecies(params)
    const list = Array.isArray(res.list) ? res.list : []
    list.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    const selectedId = list.length ? (list[0]._id || list[0].id) : ''
    this.setData({
      speciesList: list,
      selectedSpeciesId: selectedId,
      selectedSpeciesName: list.length ? (list[0].name || list[0].code || selectedId) : '',
      speciesPickerOptions: list.map(item => ({
        text: item.name || item.code || item._id,
        id: item._id || item.id
      }))
    })
    if (selectedId) {
      await this.loadStructure(selectedId)
    }
  },
  async loadStructure(speciesId) {
    try {
      const tenantId = this.data.roleInfo ? this.data.roleInfo.tenantId : ''
      const tree = await resources.getResourceTree({ tenantId, forceRefresh: true })
      const groups = (tree.groups || []).filter(item => item.speciesId === speciesId)
      const units = (tree.units || []).filter(item => item.speciesId === speciesId)
      groups.sort((a, b) => {
        const ao = Number.isFinite(a.order) ? a.order : 0
        const bo = Number.isFinite(b.order) ? b.order : 0
        return ao - bo
      })
      units.sort((a, b) => {
        const ao = Number.isFinite(a.order) ? a.order : 0
        const bo = Number.isFinite(b.order) ? b.order : 0
        return ao - bo
      })
      const normalizedGroups = this.attachStableKeys(groups, 'group')
      const normalizedUnits = this.attachStableKeys(units, 'unit')
      this.setData({
        groups: normalizedGroups,
        units: normalizedUnits,
        groupCountInput: normalizedGroups.length ? String(normalizedGroups.length) : '',
        unitCountInput: normalizedUnits.length ? String(normalizedUnits.length) : '',
        groupPickerOptions: [],
        groupNameMap: { '': '未分配' }
      })
      this.updateGroupNameMap(normalizedGroups)
    } catch (err) {
      console.warn('load structure failed', err)
      wx.showToast({ title: '结构加载失败', icon: 'none' })
    }
  },
  onSelectSpecies() {
    if (!this.data.speciesList.length) return
    if (this.data.speciesList.length === 1) {
      wx.showToast({ title: '仅有一个物种', icon: 'none' })
      return
    }
    this.setData({ speciesPickerVisible: true })
  },
  onSpeciesPickerConfirm(e) {
    const { value, index } = e.detail || {}
    const option = typeof index === 'number'
      ? this.data.speciesList[index]
      : this.data.speciesList.find(item => (item._id || item.id) === (value && value.id))
    if (!option) {
      this.setData({ speciesPickerVisible: false })
      return
    }
    const id = option._id || option.id
    this.setData({
      speciesPickerVisible: false,
      selectedSpeciesId: id,
      selectedSpeciesName: option.name || option.code || id
    }, () => {
      this.loadStructure(id)
    })
  },
  onSpeciesPickerCancel() {
    this.setData({ speciesPickerVisible: false })
  },
  onInputGroupCount(e) {
    const value = e.detail && e.detail.value !== undefined ? e.detail.value : e.detail
    this.setData({ groupCountInput: value })
  },
  onInputUnitCount(e) {
    const value = e.detail && e.detail.value !== undefined ? e.detail.value : e.detail
    this.setData({ unitCountInput: value })
  },
  async onSyncStructure() {
    if (this.data.savingStructure) return
    const speciesId = this.data.selectedSpeciesId
    if (!speciesId) {
      wx.showToast({ title: '请先选择物种', icon: 'none' })
      return
    }
    const groupCount = Number(this.data.groupCountInput)
    const unitCount = Number(this.data.unitCountInput)
    if (!Number.isFinite(groupCount) || groupCount < 0) {
      wx.showToast({ title: '请输入有效的管理组数量', icon: 'none' })
      return
    }
    if (!Number.isFinite(unitCount) || unitCount < 0) {
      wx.showToast({ title: '请输入有效的养殖单元数量', icon: 'none' })
      return
    }
    this.setData({ savingStructure: true })
    try {
      await resources.syncGroupUnitStructure({
        tenantId: this.data.tenantId,
        speciesId,
        groupCount,
        unitCount,
        assignments: {}
      })
      wx.showToast({ title: '结构已更新' })
      await this.loadStructure(speciesId)
    } catch (err) {
      console.warn('sync structure failed', err)
      wx.showToast({ title: err && err.message ? err.message : '操作失败', icon: 'none' })
    } finally {
      this.setData({ savingStructure: false })
    }
  },
  onGroupNameChange(e) {
    const { index } = e.currentTarget.dataset || {}
    if (index === undefined) return
    const value = e.detail && e.detail.value !== undefined ? e.detail.value : e.detail
    const path = `groups[${index}].name`
    this.setData({ [path]: value }, () => {
      this.updateGroupNameMap(this.data.groups)
    })
  },
  async onSaveGroupName(e) {
    const { id } = e.currentTarget.dataset || {}
    if (!id) return
    const target = this.data.groups.find(group => (group._id || group.id) === id)
    if (!target) return
    if (!target.name || !target.name.trim()) {
      wx.showToast({ title: '请输入组名称', icon: 'none' })
      return
    }
    this.setData({ groupSavingId: id })
    try {
      await resources.saveGroup({
        id,
        speciesId: this.data.selectedSpeciesId,
        tenantId: this.data.tenantId,
        name: target.name.trim(),
        description: target.description || ''
      })
      wx.showToast({ title: '已保存' })
      await this.loadStructure(this.data.selectedSpeciesId)
    } catch (err) {
      console.warn('save group failed', err)
      wx.showToast({ title: err && err.message ? err.message : '保存失败', icon: 'none' })
    } finally {
      this.setData({ groupSavingId: '' })
    }
  },
  onUnitFieldChange(e) {
    const { index, field } = e.currentTarget.dataset || {}
    if (index === undefined || !field) return
    const value = e.detail && e.detail.value !== undefined ? e.detail.value : e.detail
    const path = `units[${index}].${field}`
    this.setData({ [path]: value })
  },
  openGroupPicker(e) {
    const { id } = e.currentTarget.dataset || {}
    if (!id) return
    this.setData({
      groupPickerUnitId: id,
      groupPickerVisible: true
    })
  },
  onGroupPickerConfirm(e) {
    const detailValue = e.detail ? e.detail.value : ''
    let selected = ''
    if (detailValue && typeof detailValue === 'object') {
      selected = detailValue.value !== undefined ? detailValue.value : (detailValue.text !== undefined ? detailValue.text : '')
    } else if (typeof detailValue === 'string') {
      selected = detailValue
    }
    const units = this.data.units.map(unit => {
      if ((unit._id || unit.id) === this.data.groupPickerUnitId) {
        return { ...unit, groupId: selected }
      }
      return unit
    })
    this.setData({ units, groupPickerVisible: false, groupPickerUnitId: '' })
  },
  onGroupPickerCancel() {
    this.setData({ groupPickerVisible: false, groupPickerUnitId: '' })
  },
  async onSaveUnit(e) {
    const { id } = e.currentTarget.dataset || {}
    if (!id) return
    const target = this.data.units.find(unit => (unit._id || unit.id) === id)
    if (!target) return
    if (!target.name || !target.name.trim()) {
      wx.showToast({ title: '请输入单元名称', icon: 'none' })
      return
    }
    this.setData({ unitSavingId: id })
    try {
      await resources.saveUnit({
        id,
        speciesId: this.data.selectedSpeciesId,
        tenantId: this.data.tenantId,
        groupId: target.groupId || '',
        name: target.name.trim(),
        code: target.code || '',
        location: target.location || '',
        status: target.status || 'active',
        notes: target.notes || ''
      })
      wx.showToast({ title: '已保存' })
      await this.loadStructure(this.data.selectedSpeciesId)
    } catch (err) {
      console.warn('save unit failed', err)
      wx.showToast({ title: err && err.message ? err.message : '保存失败', icon: 'none' })
    } finally {
      this.setData({ unitSavingId: '' })
    }
  },
  attachStableKeys(list = [], prefix = 'item') {
    return (list || []).map((item, index) => {
      if (!item) return item
      const key = item.__key || item._id || item.id || item.code || `${prefix}-${index}`
      return { ...item, __key: key }
    })
  },
  updateGroupNameMap(groups) {
    const map = { '': '未分配' }
    ;(groups || []).forEach(group => {
      const key = group._id || group.id
      if (!key) return
      map[key] = group.name || group.code || key
    })
    const options = (groups || []).map(group => ({
      text: group.name || group.code || group._id || group.id,
      value: group._id || group.id
    })).concat([{ text: '不分配', value: '' }])
    this.setData({ groupNameMap: map, groupPickerOptions: options })
  }
})
