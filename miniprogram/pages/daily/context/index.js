const storage = require('../../../services/storage')
const cloud = require('../../../services/cloud')
const resources = require('../../../services/resources')

const CATEGORY_META = [
  {
    id: 'poultry',
    label: '畜禽',
    summary: '鸡、鸭、鹅等禽类',
    gradient: 'linear-gradient(135deg, #FF9A9E 0%, #FAD0C4 100%)',
    shadow: 'rgba(255, 154, 158, 0.35)'
  },
  {
    id: 'aquaculture',
    label: '水产',
    summary: '鱼、虾、蟹等水产',
    gradient: 'linear-gradient(135deg, #74EBD5 0%, #9FACE6 100%)',
    shadow: 'rgba(116, 235, 213, 0.35)'
  },
  {
    id: 'plant',
    label: '种植',
    summary: '果蔬、花卉及作物',
    gradient: 'linear-gradient(135deg, #A18CD1 0%, #FBC2EB 100%)',
    shadow: 'rgba(161, 140, 209, 0.35)'
  }
]

const CATEGORY_MAP = CATEGORY_META.reduce((acc, item) => {
  acc[item.id] = item
  return acc
}, {})

const CATEGORY_ROWS_LAYOUT = [
  ['poultry'],
  ['aquaculture', 'plant']
]

function normalizeTree(tree = {}) {
  const normalizedSpecies = (tree.species || []).map(item => {
    if (!item) return null
    const id = item.id || item._id || item.code || ''
    return { ...item, id }
  }).filter(Boolean)

  const normalizedGroups = (tree.groups || []).map(item => {
    if (!item) return null
    const id = item.id || item._id || ''
    const speciesId = item.speciesId || item.species_id || ''
    return { ...item, id, speciesId }
  }).filter(Boolean)

  const normalizedUnits = (tree.units || []).map(item => {
    if (!item) return null
    const id = item.id || item._id || ''
    const speciesId = item.speciesId || item.species_id || ''
    const groupId = item.groupId || item.group_id || ''
    const rawStatus = (item.status || item.state || '').toString().trim().toLowerCase()
    const statusNormalized = rawStatus === 'active' ? 'active' : 'inactive'
    return {
      ...item,
      id,
      speciesId,
      groupId,
      status: statusNormalized,
      statusNormalized
    }
  }).filter(Boolean)

  return {
    ...tree,
    species: normalizedSpecies,
    groups: normalizedGroups,
    units: normalizedUnits
  }
}

Page({
  data: {
    loading: true,
    error: '',
    fallback: false,
    role: null,
    roleLabel: '',
    isSuperAdmin: false,
    isTenantAdmin: false,
    isManager: false,
    isStaff: false,
    step: '',
    stepIndex: 0,
    stepItems: [],
    summaryChips: [],
    // tenant
    tenantLoading: false,
    tenantOptions: [],
    selectedTenantId: '',
    selectedTenantName: '',
    // category
    categoryRows: [],
    selectedCategoryId: '',
    // species
    speciesLoading: false,
    speciesList: [],
    selectedSpeciesId: '',
    selectedSpeciesName: '',
    // group & unit
    groupOptions: [],
    selectedGroupId: '',
    unitOptions: [],
    selectedUnitId: '',
    selectedUnitName: ''
  },

  async onLoad(options = {}) {
    this._preferredStep = options && options.step ? options.step : ''
    this._unitsByGroup = {}
    await this.initialize()
  },

  async initialize(forceRefresh = false) {
    this.setData({ loading: true, error: '' })
    this._resourceTree = null
    this._displayTree = null
    this._unitsByGroup = {}
    try {
      const openid = await this.ensureOpenid()
      if (!openid) {
        this.setData({ loading: false, error: '未登录，请返回首页重新进入' })
        return
      }
      const role = await resources.getUserRole(openid)
      const normalizedRole = this.normalizeRole(role)
      const roleLabel = this.buildRoleLabel(normalizedRole.role)
      const isSuperAdmin = normalizedRole.role === 'super_admin'
      const isTenantAdmin = normalizedRole.role === 'tenant_admin'
      const isManager = normalizedRole.role === 'manager'
      const isStaff = normalizedRole.role === 'staff'

      const stepItems = isSuperAdmin
        ? [
            { key: 'tenant', label: '选择公司' },
            { key: 'category', label: '选择大类' },
            { key: 'species', label: '选择物种' },
            { key: 'unit', label: '选择养殖单元' }
          ]
        : [
            { key: 'category', label: '选择大类' },
            { key: 'species', label: '选择物种' },
            { key: 'unit', label: '选择养殖单元' }
          ]

      this.setData({
        loading: true,
        role: normalizedRole,
        roleLabel,
        isSuperAdmin,
        isTenantAdmin,
        isManager,
        isStaff,
        stepItems,
        categoryRows: this.buildCategoryRows()
      })

      if (isSuperAdmin) {
        this.setStep('tenant')
        await this.loadTenantOptions(forceRefresh)
      } else {
        const tenantId = normalizedRole.tenantId
        if (!tenantId) {
          this.setData({
            loading: false,
            error: '尚未绑定授权企业，请联系管理员配置'
          })
          return
        }
        this.setData({
          selectedTenantId: tenantId,
          selectedTenantName: normalizedRole.tenantName || ''
        })
        await this.ensureResourceTree(tenantId, forceRefresh)
        this.setStep(this.resolvePreferredStep('category'))
      }
    } catch (err) {
      console.warn('initialize context page failed', err)
      this.setData({
        error: err && err.message ? err.message : '加载失败，请稍后重试'
      })
    } finally {
      this.setData({ loading: false })
      this.updateSummaryChips()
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

  normalizeRole(role = {}) {
    return {
      role: role.role || 'staff',
      tenantId: role.tenantId || '',
      tenantName: role.tenantName || '',
      assignedGroupIds: Array.isArray(role.assignedGroupIds) ? role.assignedGroupIds.slice() : [],
      assignedUnitIds: Array.isArray(role.assignedUnitIds) ? role.assignedUnitIds.slice() : []
    }
  },

  buildRoleLabel(code) {
    switch (code) {
      case 'super_admin':
        return '超级管理员'
      case 'tenant_admin':
        return '总管理员'
      case 'manager':
        return '经理'
      default:
        return '员工'
    }
  },

  setStep(step) {
    const stepIndex = this.data.stepItems.findIndex(item => item.key === step)
    this.setData({ step, stepIndex: stepIndex >= 0 ? stepIndex : 0 })
  },

  resolvePreferredStep(defaultStep = '') {
    const available = (this.data.stepItems || []).map(item => item.key)
    if (this._preferredStep && available.includes(this._preferredStep)) {
      return this._preferredStep
    }
    if (available.includes(defaultStep)) return defaultStep
    return available.length ? available[0] : defaultStep
  },

  buildCategoryRows(stats = null) {
    const rows = CATEGORY_ROWS_LAYOUT.map(rowIds =>
      rowIds
        .map(id => {
          const base = CATEGORY_MAP[id]
          if (!base) return null
          const stat = stats ? stats[id] || {} : {}
          return {
            ...base,
            speciesCount: stat.species || 0,
            unitCount: stat.units || 0
          }
        })
        .filter(Boolean)
    )
    return rows
  },

  async loadTenantOptions(forceRefresh = false) {
    this.setData({ tenantLoading: true })
    try {
      const res = await resources.listTenants({ refreshMetrics: !!forceRefresh })
      const list = Array.isArray(res.list) ? res.list : []
      const tenantOptions = list
        .map(item => ({
          id: item.id || item._id || '',
          name: item.name || '',
          description: item.description || '',
          disabled: !!item.disabled,
          managerCount: Number(item.managerCount) || 0,
          employeeCount: Number(item.employeeCount) || 0,
          speciesCount: Number(item.speciesCount) || 0
        }))
        .filter(item => item.id)
      this.setData({ tenantOptions })
    } catch (err) {
      console.warn('load tenant list failed', err)
      this.setData({
        error: err && err.message ? err.message : '拉取授权企业失败'
      })
    } finally {
      this.setData({ tenantLoading: false })
    }
  },

  async onSelectTenant(e) {
    const { id } = e.currentTarget.dataset || {}
    if (!id || this.data.tenantLoading) return
    const target = this.data.tenantOptions.find(item => item.id === id)
    const name = target ? target.name : ''
    this.setData({
      selectedTenantId: id,
      selectedTenantName: name,
      selectedCategoryId: '',
      selectedSpeciesId: '',
      selectedSpeciesName: '',
      selectedGroupId: '',
      selectedUnitId: '',
      selectedUnitName: '',
      groupOptions: [],
      unitOptions: [],
      speciesList: [],
      loading: true,
      error: ''
    })
    await this.ensureResourceTree(id, true)
    this.setStep('category')
    this.setData({ loading: false }, () => this.updateSummaryChips())
  },

  async ensureResourceTree(tenantId, forceRefresh = false) {
    try {
      const role = this.data.role || {}
      const tree = await resources.getResourceTree({
        tenantId,
        forceRefresh
      })
      const filteredTree =
        this.data.isStaff && role
          ? resources.filterTreeByRole(tree, role)
          : tree
      const normalizedRaw = normalizeTree(tree)
      const normalizedDisplay = normalizeTree(filteredTree)
      this._resourceTree = normalizedRaw
      this._displayTree = normalizedDisplay
      this._unitsByGroup = {}
      this.setData({
        fallback: !!normalizedDisplay.fallback,
        categoryRows: this.buildCategoryRows(this.buildCategoryStats(normalizedDisplay))
      })
    } catch (err) {
      console.warn('load resource tree failed', err)
      const message = err && err.message ? err.message : '加载资源结构失败'
      this.setData({ error: message })
      throw err
    }
  },

  buildCategoryStats(tree = {}) {
    const stats = {}
    const species = Array.isArray(tree.species) ? tree.species : []
    const units = Array.isArray(tree.units) ? tree.units : []
    const speciesCategoryMap = species.reduce((acc, item) => {
      if (!item) return acc
      const id = item.id || item._id || ''
      if (id) acc[id] = item.category || 'poultry'
      return acc
    }, {})
    species.forEach(item => {
      const category = item.category || 'poultry'
      if (!stats[category]) stats[category] = { species: 0, units: 0 }
      stats[category].species += 1
    })
    units.forEach(item => {
      const speciesId = item.speciesId || item.species_id || ''
      const category = speciesCategoryMap[speciesId] || 'poultry'
      if (!stats[category]) stats[category] = { species: 0, units: 0 }
      stats[category].units += 1
    })
    return stats
  },

  onSelectCategory(e) {
    const { id } = e.currentTarget.dataset || {}
    if (!id) return
    if (id === this.data.selectedCategoryId && this.data.step === 'species') {
      return
    }
    const category = CATEGORY_MAP[id]
    if (!category) return
    const tree = this._displayTree || { species: [] }
    const speciesList = (tree.species || []).filter(item => (item.category || 'poultry') === id)

    if (!speciesList.length) {
      wx.showToast({
        title: '该大类暂无可选物种',
        icon: 'none'
      })
      return
    }
    const enrichedSpecies = speciesList.map(item => {
      const speciesKey = item.id || item._id || ''
      const groupCount = (tree.groups || []).filter(g => {
        if (!g) return false
        const groupSpeciesId = g.speciesId || g.species_id || ''
        return groupSpeciesId === speciesKey
      }).length
      const unitCount = (tree.units || []).filter(u => {
        if (!u) return false
        const unitSpeciesId = u.speciesId || u.species_id || ''
        return unitSpeciesId === speciesKey
      }).length
      return {
        id: speciesKey,
        name: item.name || item.code || '',
        code: item.code || '',
        category: item.category || id,
        description: item.description || '',
        groupCount,
        unitCount
      }
    })
    this.setStep('species')
    this.setData({
      selectedCategoryId: id,
      speciesList: enrichedSpecies,
      selectedSpeciesId: '',
      selectedSpeciesName: '',
      groupOptions: [],
      unitOptions: [],
      selectedGroupId: '',
      selectedUnitId: '',
      selectedUnitName: ''
    }, () => this.updateSummaryChips())
  },

  onSelectSpecies(e) {
    const { id } = e.currentTarget.dataset || {}
    if (!id) return
    const target = this.data.speciesList.find(item => item.id === id)
    if (!target) return
    const tree = this._displayTree || this._resourceTree || {}
    const speciesUnits = (tree.units || []).filter(item => {
      if (!item) return false
      const unitSpeciesId = item.speciesId || item.species_id || ''
      return unitSpeciesId === id
    })
    if (!speciesUnits.length) {
      wx.showToast({
        title: '该物种暂未配置养殖单元',
        icon: 'none'
      })
      return
    }
    this.prepareGroupAndUnitOptions(id)
    this.setStep('unit')
    this.setData({
      selectedSpeciesId: id,
      selectedSpeciesName: target.name || ''
    }, () => this.updateSummaryChips())
  },

  prepareGroupAndUnitOptions(speciesId) {
    const tree = this._displayTree || { groups: [], units: [] }
    const rawGroups = (tree.groups || []).filter(item => {
      if (!item) return false
      return (item.speciesId || '') === speciesId
    })
    const rawUnits = (tree.units || []).filter(item => {
      if (!item) return false
      return (item.speciesId || '') === speciesId
    })

    const virtualGroups = []
    const unitsByGroup = {}

    rawGroups.forEach(group => {
      const id = group.id || group._id || ''
      if (!id) return
      if (!unitsByGroup[id]) unitsByGroup[id] = []
    })

    rawUnits.forEach(unit => {
      const unitId = unit.id || unit._id || ''
      if (!unitId) return
      const groupId = unit.groupId || ''
      const targetGroupId = groupId && unitsByGroup[groupId] !== undefined ? groupId : '__ungrouped__'
      if (!unitsByGroup[targetGroupId]) unitsByGroup[targetGroupId] = []
      const baseStatus = (unit.status || unit.statusNormalized || '').toLowerCase()
      let finalStatus = 'inactive'
      if (baseStatus === 'active') finalStatus = 'active'
      else if (baseStatus === 'disabled') finalStatus = 'disabled'
      const statusLabel = finalStatus === 'active'
        ? '养殖中'
        : (finalStatus === 'disabled' ? '已停用' : '未养殖')
      unitsByGroup[targetGroupId].push({
        id: unitId,
        name: unit.name || unit.code || '',
        code: unit.code || '',
        status: finalStatus,
        statusLabel,
        location: unit.location || '',
        notes: unit.notes || unit.description || ''
      })
    })

    if (unitsByGroup.__ungrouped__) {
      virtualGroups.push({
        id: '__ungrouped__',
        name: '未分组单元',
        description: '',
        isVirtual: true,
        unitCount: (unitsByGroup.__ungrouped__ || []).length
      })
    }

    const groups = rawGroups
      .map(group => ({
        id: group.id || group._id || '',
        name: group.name || group.code || '',
        description: group.description || '',
        isVirtual: false,
        unitCount: (unitsByGroup[group.id || group._id || ''] || []).length
      }))
      .filter(item => item.unitCount > 0)

    const groupOptions = [...groups, ...virtualGroups].sort((a, b) => {
      if (a.isVirtual && !b.isVirtual) return 1
      if (!a.isVirtual && b.isVirtual) return -1
      return (b.unitCount || 0) - (a.unitCount || 0)
    })

    const defaultGroupId = groupOptions.length ? groupOptions[0].id : ''
    const unitOptions = defaultGroupId ? (unitsByGroup[defaultGroupId] || []) : []

    this._unitsByGroup = unitsByGroup
    this.setData({
      groupOptions,
      unitOptions,
      selectedGroupId: defaultGroupId,
      selectedUnitId: '',
      selectedUnitName: ''
    })

    if (!groupOptions.length || !unitOptions.length) {
      wx.showToast({
        title: '该物种暂无可选养殖单元',
        icon: 'none'
      })
    }
  },

  onSelectGroup(e) {
    const { id } = e.currentTarget.dataset || {}
    if (!id || id === this.data.selectedGroupId) return
    const units = this._unitsByGroup[id] || []
    if (!units.length) {
      wx.showToast({
        title: '该管理组暂无可选养殖单元',
        icon: 'none'
      })
      return
    }
    this.setData({
      selectedGroupId: id,
      unitOptions: units,
      selectedUnitId: '',
      selectedUnitName: ''
    }, () => this.updateSummaryChips())
  },

  onSelectUnit(e) {
    const { id } = e.currentTarget.dataset || {}
    if (!id) return
    const target = this.data.unitOptions.find(item => item.id === id)
    if (!target) return
    this.setData({
      selectedUnitId: id,
      selectedUnitName: target.name || ''
    }, () => this.updateSummaryChips())
  },

  onBackTap() {
    const { step, isSuperAdmin } = this.data
    if (step === 'unit') {
      this.setStep('species')
      this._unitsByGroup = {}
      this.setData({
        groupOptions: [],
        unitOptions: [],
        selectedGroupId: '',
        selectedUnitId: '',
        selectedUnitName: ''
      }, () => this.updateSummaryChips())
      return
    } else if (step === 'species') {
      this.setStep('category')
      this._unitsByGroup = {}
      this.setData({
        selectedCategoryId: '',
        speciesList: [],
        selectedSpeciesId: '',
        selectedSpeciesName: '',
        groupOptions: [],
        unitOptions: [],
        selectedGroupId: '',
        selectedUnitId: '',
        selectedUnitName: ''
      }, () => this.updateSummaryChips())
      return
    } else if (step === 'category' && isSuperAdmin) {
      this.setStep('tenant')
      this._unitsByGroup = {}
      this.setData({
        selectedCategoryId: '',
        selectedSpeciesId: '',
        selectedSpeciesName: '',
        groupOptions: [],
        unitOptions: [],
        selectedGroupId: '',
        selectedUnitId: '',
        selectedUnitName: ''
      }, () => this.updateSummaryChips())
      return
    } else {
      wx.navigateBack({ delta: 1 })
    }
  },

  async onRetry() {
    await this.initialize(true)
  },

  updateSummaryChips() {
    const chips = []
    if (this.data.selectedTenantId && this.data.selectedTenantName) {
      chips.push({ label: '公司', value: this.data.selectedTenantName })
    }
    if (this.data.selectedCategoryId) {
      const category = CATEGORY_MAP[this.data.selectedCategoryId]
      chips.push({ label: '大类', value: category ? category.label : this.data.selectedCategoryId })
    }
    if (this.data.selectedSpeciesName) {
      chips.push({ label: '物种', value: this.data.selectedSpeciesName })
    }
    if (this.data.selectedGroupId) {
      const groupName = this.resolveGroupName(this.data.selectedGroupId)
      if (groupName) {
        chips.push({ label: '管理组', value: groupName })
      }
    }
    if (this.data.selectedUnitName) {
      chips.push({ label: '养殖单元', value: this.data.selectedUnitName })
    }
    this.setData({ summaryChips: chips })
  },

  resolveGroupName(groupId) {
    if (!groupId) return ''
    if (groupId === '__ungrouped__') return '未分组单元'
    const target = (this.data.groupOptions || []).find(item => item.id === groupId)
    return target ? target.name || '' : ''
  },

  enterDaily() {
    if (!this.data.selectedUnitId) {
      wx.showToast({ title: '请选择养殖单元', icon: 'none' })
      return
    }
    const tree = this._displayTree || {}
    const species = (tree.species || []).find(item => item && item.id === this.data.selectedSpeciesId) || null
    const rawSelectedGroupId = this.data.selectedGroupId || ''
    const normalizedGroupId = rawSelectedGroupId && rawSelectedGroupId !== '__ungrouped__'
      ? rawSelectedGroupId
      : ''
    const group = normalizedGroupId
      ? (tree.groups || []).find(item => item && item.id === normalizedGroupId) || null
      : null
    const unit = (tree.units || []).find(item => item && item.id === this.data.selectedUnitId) || null
    if (!unit) {
      wx.showToast({ title: '未找到目标养殖单元', icon: 'none' })
      return
    }
    const context = {
      speciesId: species ? species.id : this.data.selectedSpeciesId,
      speciesName: species ? (species.name || species.code || species.id) : '',
      groupId: group ? group.id : '',
      groupName: group
        ? (group.name || group.id)
        : (rawSelectedGroupId === '__ungrouped__' ? '未分组单元' : ''),
      unitId: unit.id,
      unitName: unit.name || unit.code || unit.id,
      assignedIds: [],
      role: this.data.role ? this.data.role.role : 'staff'
    }
    storage.setActiveContext({
      ...context,
      tenantId: this.data.selectedTenantId,
      tenantName: this.data.selectedTenantName,
      categoryId: this.data.selectedCategoryId,
    })
    wx.navigateTo({ url: '/pages/daily/index' })
  }
})
