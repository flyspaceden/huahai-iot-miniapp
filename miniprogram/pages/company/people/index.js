const cloud = require('../../../services/cloud')
const resources = require('../../../services/resources')
const storage = require('../../../services/storage')
const layout = require('../../../utils/layout')

const ROLE_SUPER_ADMIN = 'super_admin'
const ROLE_TENANT_ADMIN = 'tenant_admin'
const ROLE_MANAGER = 'manager'

function getInitial(text = '') {
  if (!text || typeof text !== 'string') return 'U'
  const normalized = text.trim()
  if (!normalized) return 'U'
  return normalized.slice(0, 1).toUpperCase()
}

function formatUserDisplay(doc) {
  const displayOpenid = doc.openid && doc.openid.length > 12
    ? `${doc.openid.slice(0, 6)}...${doc.openid.slice(-4)}`
    : (doc.openid || '')
  const displayName = doc.nicknameSnapshot || (doc.user && doc.user.nickname) || displayOpenid || '未命名'
  return { displayName, displayOpenid }
}

function groupTreeBySpecies(tree) {
  const speciesList = Array.isArray(tree.species) ? tree.species : []
  const groups = Array.isArray(tree.groups) ? tree.groups : []
  const units = Array.isArray(tree.units) ? tree.units : []
  const speciesMap = new Map()
  speciesList.forEach(item => {
    const id = item.id || item._id || item.code
    if (!id) return
    speciesMap.set(id, {
      id,
      name: item.name || item.code || id,
      groups: [],
      units: []
    })
  })
  groups.forEach(group => {
    if (!group) return
    const sid = group.speciesId
    if (!speciesMap.has(sid)) {
      speciesMap.set(sid, {
        id: sid,
        name: sid,
        groups: [],
        units: []
      })
    }
    const entry = speciesMap.get(sid)
    const groupId = group._id || group.id
    const record = {
      id: groupId,
      name: group.name || group.code || group._id,
      order: Number.isFinite(group.order) ? group.order : 0,
      unitList: []
    }
    entry.groups.push(record)
  })
  units.forEach(unit => {
    if (!unit) return
    const sid = unit.speciesId
    if (!speciesMap.has(sid)) {
      speciesMap.set(sid, {
        id: sid,
        name: sid,
        groups: [],
        units: []
      })
    }
    const entry = speciesMap.get(sid)
    if (!entry.unitNameMap) entry.unitNameMap = new Map()
    const unitId = unit._id || unit.id
    const unitName = unit.name || unit.code || unit._id
    entry.unitNameMap.set(unitId, unitName)
    let groupName = ''
    if (unit.groupId) {
      const groupEntry = entry.groups.find(g => g.id === unit.groupId)
      if (groupEntry) {
        groupName = groupEntry.name || ''
        groupEntry.unitList.push({
          id: unitId,
          name: unitName,
          code: unit.code || ''
        })
      } else {
        const placeholder = {
          id: unit.groupId,
          name: unit.groupId,
          order: 0,
          unitList: [{
            id: unitId,
            name: unitName,
            code: unit.code || ''
          }]
        }
        entry.groups.push(placeholder)
        groupName = placeholder.name
      }
    }
    const unitRecord = {
      id: unit._id || unit.id,
      name: unitName,
      code: unit.code || '',
      groupId: unit.groupId || '',
      groupName,
      order: Number.isFinite(unit.order) ? unit.order : 0
    }
    entry.units.push(unitRecord)
  })
  const normalized = Array.from(speciesMap.values())
  normalized.sort((a, b) => a.name.localeCompare(b.name))
  normalized.forEach(item => {
    item.groups.sort((a, b) => a.order - b.order)
    item.groups.forEach(group => {
      group.unitList.sort((a, b) => a.name.localeCompare(b.name))
      if (group.unitList.length) {
        const names = group.unitList.map(u => u.name || u.code || u.id).join('、')
        group.unitSummary = `包含单元：${names}`
      } else {
        group.unitSummary = '暂无单元'
      }
    })
    item.units.sort((a, b) => a.order - b.order)
  })
  return normalized
}

function buildNameMaps(structure) {
  const groupMap = new Map()
  const unitMap = new Map()
  structure.forEach(spec => {
    ;(spec.groups || []).forEach(group => {
      groupMap.set(group.id, {
        name: group.name,
        speciesId: spec.id,
        speciesName: spec.name
      })
    })
    ;(spec.units || []).forEach(unit => {
      unitMap.set(unit.id, {
        name: unit.name,
        speciesId: spec.id,
        speciesName: spec.name
      })
    })
  })
  return { groupMap, unitMap }
}

Page({
  data: {
    loading: true,
    mode: 'staff',
    roleInfo: null,
    tenantId: '',
    tenantName: '',
    list: [],
    listLoading: false,
    searchKeyword: '',
    searchResults: [],
    searchLoading: false,
    assignPopupVisible: false,
    assigningUser: null,
    structure: [],
    rawStructure: [],
    speciesExpandState: {},
    groupLookup: {},
    unitLookup: {},
    selectedGroups: [],
    selectedUnits: [],
    saving: false,
    notice: '',
    popupHeights: layout.getPopupHeights()
  },
  async onLoad(options = {}) {
    const mode = options && options.mode === 'manager' ? 'manager' : 'staff'
    const tenantId = options && options.tenantId ? decodeURIComponent(options.tenantId) : ''
    const tenantName = options && options.tenantName ? decodeURIComponent(options.tenantName) : ''
    const roleCode = options && options.role ? decodeURIComponent(options.role) : ''
    this.routeTenantId = tenantId
    this.routeTenantName = tenantName
    this.routeRoleCode = roleCode
    wx.setNavigationBarTitle({ title: mode === 'manager' ? '经理管理' : '员工管理' })
    this.setData({ mode, tenantName })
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
      const allowed = this.checkPermission(role)
      if (!allowed) return
      this.setData({ roleInfo: role, tenantId: role.tenantId || '', tenantName: this.routeTenantName || this.data.tenantName })
      await this.loadWorkspaceData()
      await this.loadList()
    } catch (err) {
      console.warn('init people page failed', err)
      this.setData({ notice: err && err.message ? err.message : '加载失败，请稍后重试' })
    } finally {
      this.setData({ loading: false })
    }
  },
  checkPermission(role) {
    if (!role) return false
    if (this.data.mode === 'manager' && ![ROLE_SUPER_ADMIN, ROLE_TENANT_ADMIN].includes(role.role)) {
      wx.showToast({ title: '仅总管理员可管理经理', icon: 'none' })
      setTimeout(() => wx.navigateBack({ delta: 1 }), 400)
      return false
    }
    if (this.data.mode === 'staff' && ![ROLE_SUPER_ADMIN, ROLE_TENANT_ADMIN, ROLE_MANAGER].includes(role.role)) {
      wx.showToast({ title: '暂无权限', icon: 'none' })
      setTimeout(() => wx.navigateBack({ delta: 1 }), 400)
      return false
    }
    if (!role.tenantId && role.role !== ROLE_SUPER_ADMIN) {
      this.setData({ notice: '当前账号尚未绑定授权企业，请联系管理员配置' })
      return false
    }
    if (role.role === ROLE_SUPER_ADMIN && !role.tenantId) {
      this.setData({ notice: '请先在授权企业管理中选择目标授权企业' })
      return false
    }
    return true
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
  async loadWorkspaceData() {
    if (this.data.mode !== 'staff') return
    const tenantId = this.data.roleInfo ? this.data.roleInfo.tenantId : ''
    if (!tenantId) return
    try {
      const tree = await resources.getResourceTree({ tenantId, forceRefresh: true })
      const rawStructure = groupTreeBySpecies(tree).map(spec => ({
        ...spec,
        groups: (spec.groups || []).map(group => ({
          ...group,
          unitList: Array.isArray(group.unitList) ? group.unitList.slice() : [],
          unitSummary: group.unitSummary || ''
        })),
        units: (spec.units || []).map(unit => ({ ...unit }))
      }))
      const groupLookup = this.buildGroupLookup(rawStructure)
      const unitLookup = this.buildUnitLookup(rawStructure)
      const filteredGroups = this.filterSelectableGroupIds(this.data.selectedGroups, groupLookup)
      const filteredUnits = this.filterSelectableUnitIds(this.data.selectedUnits, true, filteredGroups, unitLookup)
      const structure = this.buildStructureForDisplay(rawStructure, filteredGroups)
      const assignedSpeciesIds = this.collectSpeciesIdsFromSelection(filteredGroups, filteredUnits, {
        groupLookup,
        unitLookup
      })
      const speciesExpandState = this.buildSpeciesExpandState(
        rawStructure,
        this.data.speciesExpandState,
        { expandFirst: rawStructure[0] ? rawStructure[0].id : '', assignedSpeciesIds }
      )
      this.setData({
        rawStructure,
        structure,
        groupLookup,
        unitLookup,
        speciesExpandState,
        selectedGroups: filteredGroups,
        selectedUnits: filteredUnits
      })
    } catch (err) {
      console.warn('load structure failed', err)
      this.setData({ notice: '结构数据加载失败，请稍后重试' })
    }
  },
  buildGroupLookup(structure = []) {
    const lookup = {}
    ;(structure || []).forEach(spec => {
      ;(spec.groups || []).forEach(group => {
        if (!group || !group.id) return
        lookup[group.id] = {
          name: group.name || '',
          speciesId: spec.id,
          speciesName: spec.name || ''
        }
      })
    })
    return lookup
  },
  buildUnitLookup(structure = []) {
    const lookup = {}
    ;(structure || []).forEach(spec => {
      ;(spec.units || []).forEach(unit => {
        if (!unit || !unit.id) return
        lookup[unit.id] = {
          speciesId: spec.id,
          speciesName: spec.name || '',
          groupId: unit.groupId || '',
          groupName: unit.groupName || ''
        }
      })
    })
    return lookup
  },
  buildStructureForDisplay(rawStructure = [], selectedGroups = []) {
    const selectedSet = new Set(selectedGroups || [])
    return (rawStructure || []).map(spec => {
      const groups = (spec.groups || []).map(group => ({
        ...group,
        unitList: Array.isArray(group.unitList) ? group.unitList.slice() : [],
        unitSummary: group.unitSummary || ''
      }))
      const nameMap = spec.unitNameMap || new Map()
      const units = (spec.units || []).map(unit => ({
        ...unit,
        name: unit.name || nameMap.get(unit.id) || unit.code || unit.id,
        groupName: unit.groupName || ''
      }))
      const availableUnits = units.filter(unit => {
        if (!unit.groupId) return true
        return !selectedSet.has(unit.groupId)
      })
      return {
        ...spec,
        groups,
        units,
        availableUnits
      }
    })
  },
  buildSpeciesExpandState(structure = [], previous = {}, options = {}) {
    const next = {}
    const assignedSet = new Set(options.assignedSpeciesIds || [])
    const expandFirstId = options.expandFirst || (structure && structure[0] ? structure[0].id : '')
    ;(structure || []).forEach(spec => {
      if (!spec || !spec.id) return
      if (previous && Object.prototype.hasOwnProperty.call(previous, spec.id)) {
        next[spec.id] = !!previous[spec.id]
        return
      }
      if (assignedSet.has(spec.id)) {
        next[spec.id] = true
        return
      }
      next[spec.id] = !!expandFirstId && spec.id === expandFirstId
    })
    return next
  },
  filterSelectableGroupIds(ids = [], lookupOverride = null) {
    const lookup = lookupOverride || this.data.groupLookup || {}
    const seen = new Set()
    const result = []
    ;(Array.isArray(ids) ? ids : []).forEach(id => {
      if (!id || seen.has(id)) return
      if (lookup[id]) {
        seen.add(id)
        result.push(id)
      }
    })
    return result
  },
  filterSelectableUnitIds(ids = [], respectGroups = false, selectedGroupsOverride = null, lookupOverride = null) {
    const lookup = lookupOverride || this.data.unitLookup || {}
    const selectedGroupSet = respectGroups
      ? new Set(selectedGroupsOverride !== null ? selectedGroupsOverride : this.data.selectedGroups)
      : null
    const seen = new Set()
    const result = []
    ;(Array.isArray(ids) ? ids : []).forEach(id => {
      if (!id || seen.has(id)) return
      const meta = lookup[id]
      if (!meta) return
      if (selectedGroupSet && meta.groupId && selectedGroupSet.has(meta.groupId)) return
      seen.add(id)
      result.push(id)
    })
    return result
  },
  updateStructureAvailability(selectedGroups = this.data.selectedGroups) {
    if (!this.data.rawStructure || !this.data.rawStructure.length) {
      this.setData({ structure: [] })
      return
    }
    const structure = this.buildStructureForDisplay(this.data.rawStructure, selectedGroups)
    this.setData({ structure })
  },
  collectSpeciesIdsFromSelection(groupIds = [], unitIds = [], lookups = null) {
    const groupLookup = (lookups && lookups.groupLookup) || this.data.groupLookup || {}
    const unitLookup = (lookups && lookups.unitLookup) || this.data.unitLookup || {}
    const result = new Set()
    ;(Array.isArray(groupIds) ? groupIds : []).forEach(id => {
      const meta = groupLookup[id]
      if (meta && meta.speciesId) result.add(meta.speciesId)
    })
    ;(Array.isArray(unitIds) ? unitIds : []).forEach(id => {
      const meta = unitLookup[id]
      if (meta && meta.speciesId) result.add(meta.speciesId)
    })
    return Array.from(result)
  },
  onToggleSpecies(e) {
    const { id } = e.currentTarget.dataset || {}
    if (!id) return
    const nextState = { ...(this.data.speciesExpandState || {}) }
    nextState[id] = !nextState[id]
    this.setData({ speciesExpandState: nextState })
  },
  async loadList() {
    this.setData({ listLoading: true })
    try {
      const params = {
        role: this.data.mode === 'manager' ? 'manager' : 'staff',
        limit: 200,
        offset: 0
      }
      if (this.data.roleInfo && this.data.roleInfo.tenantId) {
        params.tenantId = this.data.roleInfo.tenantId
      }
      const res = await resources.listUserRoles(params)
      const listRaw = Array.isArray(res.list) ? res.list : []
      let formatted = listRaw.map(item => {
        const display = formatUserDisplay(item)
        return {
          ...item,
          displayName: display.displayName,
          displayOpenid: display.displayOpenid,
          displayInitial: getInitial(display.displayName || display.displayOpenid),
          assignedGroupIds: Array.isArray(item.assignedGroupIds) ? item.assignedGroupIds : [],
          assignedUnitIds: Array.isArray(item.assignedUnitIds) ? item.assignedUnitIds : []
        }
      })
      if (this.data.mode === 'staff' && this.data.structure.length) {
        const { groupMap, unitMap } = buildNameMaps(this.data.structure)
        formatted = formatted.map(item => {
          const groupLabels = item.assignedGroupIds.map(id => {
            const info = groupMap.get(id)
            if (!info) return id
            return `${info.speciesName || info.speciesId} · ${info.name}`
          })
          const unitLabels = item.assignedUnitIds.map(id => {
            const info = unitMap.get(id)
            if (!info) return id
            return `${info.speciesName || info.speciesId} · ${info.name}`
          })
          const summary = []
          if (groupLabels.length) summary.push(`管理组 ${groupLabels.join('、')}`)
          if (unitLabels.length) summary.push(`单元 ${unitLabels.join('、')}`)
          return {
            ...item,
            assignmentSummary: summary.join('；')
          }
        })
      }
      this.setData({ list: formatted })
    } catch (err) {
      console.warn('load role list failed', err)
      wx.showToast({ title: '加载失败', icon: 'none' })
    } finally {
      this.setData({ listLoading: false })
    }
  },
  onSearchChange(e) {
    const keyword = e.detail || (e.detail && e.detail.value) || ''
    this.setData({ searchKeyword: keyword })
  },
  async onSearch() {
    const keyword = (this.data.searchKeyword || '').trim()
    if (!keyword) {
      wx.showToast({ title: '请输入搜索关键字', icon: 'none' })
      return
    }
    this.setData({ searchLoading: true })
    try {
      const res = await resources.searchUsers({ keyword })
      const results = Array.isArray(res.list) ? res.list : []
      const mapped = results.map(item => ({
        ...item,
        initial: getInitial((item.nickname && item.nickname.trim()) || item.openid || '')
      }))
      this.setData({ searchResults: mapped })
    } catch (err) {
      console.warn('search users failed', err)
      wx.showToast({ title: '搜索失败', icon: 'none' })
    } finally {
      this.setData({ searchLoading: false })
    }
  },
  async onSelectCandidate(e) {
    const { openid, nickname } = e.currentTarget.dataset || {}
    if (!openid) return
    const tenantId = this.data.roleInfo ? this.data.roleInfo.tenantId : ''
    if (!tenantId) {
      wx.showToast({ title: '请先选择授权企业', icon: 'none' })
      return
    }
    if (this.data.mode === 'manager') {
      try {
        wx.showLoading({ title: '添加中' })
        await resources.saveUserRole({
          openid,
          role: 'manager',
          tenantId,
          nickname
        })
        wx.showToast({ title: '已添加' })
        this.setData({ searchResults: [] })
        await this.loadList()
      } catch (err) {
        console.warn('add manager failed', err)
        wx.showToast({ title: err && err.message ? err.message : '操作失败', icon: 'none' })
      } finally {
        wx.hideLoading()
      }
      return
    }
    if (!this.data.structure.length) {
      await this.loadWorkspaceData()
    }
    const placeholder = {
      openid,
      displayName: nickname || openid,
      displayInitial: getInitial(nickname || openid),
      assignedGroupIds: [],
      assignedUnitIds: []
    }
    const speciesExpandState = this.buildSpeciesExpandState(
      this.data.rawStructure,
      {},
      { expandFirst: this.data.rawStructure && this.data.rawStructure[0] ? this.data.rawStructure[0].id : '' }
    )
    this.setData({
      assigningUser: placeholder,
      selectedGroups: [],
      selectedUnits: [],
      assignPopupVisible: true,
      searchResults: [],
      speciesExpandState
    }, () => {
      this.updateStructureAvailability([])
    })
  },
  async onRemoveRole(e) {
    const { openid } = e.currentTarget.dataset || {}
    if (!openid) return
    wx.showModal({
      title: '确认操作',
      content: '移除后该人员将恢复为普通员工，确认继续？',
      success: async (res) => {
        if (!res.confirm) return
        try {
          wx.showLoading({ title: '处理中' })
          await resources.removeUserRole(openid, { tenantId: this.data.tenantId })
          wx.showToast({ title: '已移除' })
          await this.loadList()
        } catch (err) {
          console.warn('remove role failed', err)
          wx.showToast({ title: err && err.message ? err.message : '操作失败', icon: 'none' })
        } finally {
          wx.hideLoading()
        }
      }
    })
  },
  openAssignPopup(e) {
    const { openid } = e.currentTarget.dataset || {}
    const target = this.data.list.find(item => item.openid === openid) || null
    if (!target) return
    const selectedGroups = this.filterSelectableGroupIds(target.assignedGroupIds)
    const selectedUnits = this.filterSelectableUnitIds(
      target.assignedUnitIds,
      true,
      selectedGroups
    )
    const assignedSpeciesIds = this.collectSpeciesIdsFromSelection(selectedGroups, selectedUnits)
    const speciesExpandState = this.buildSpeciesExpandState(
      this.data.rawStructure,
      {},
      {
        expandFirst: this.data.rawStructure && this.data.rawStructure[0] ? this.data.rawStructure[0].id : '',
        assignedSpeciesIds
      }
    )
    this.setData({
      assigningUser: target,
      selectedGroups,
      selectedUnits,
      assignPopupVisible: true,
      speciesExpandState
    }, () => {
      this.updateStructureAvailability(selectedGroups)
    })
  },
  closeAssignPopup() {
    this.setData({
      assignPopupVisible: false,
      assigningUser: null,
      selectedGroups: [],
      selectedUnits: [],
      speciesExpandState: {}
    }, () => {
      this.updateStructureAvailability([])
    })
  },
  onGroupChange(e) {
    const value = Array.isArray(e.detail) ? e.detail : []
    const filteredGroups = this.filterSelectableGroupIds(value)
    const sanitizedUnits = this.filterSelectableUnitIds(
      this.data.selectedUnits,
      true,
      filteredGroups
    )
    const speciesIds = this.collectSpeciesIdsFromSelection(filteredGroups, sanitizedUnits)
    const speciesExpandState = { ...this.data.speciesExpandState }
    speciesIds.forEach(id => {
      if (id) speciesExpandState[id] = true
    })
    this.setData({
      selectedGroups: filteredGroups,
      selectedUnits: sanitizedUnits,
      speciesExpandState
    })
    this.updateStructureAvailability(filteredGroups)
  },
  onUnitChange(e) {
    const value = Array.isArray(e.detail) ? e.detail : []
    const sanitizedUnits = this.filterSelectableUnitIds(value, true)
    const speciesIds = this.collectSpeciesIdsFromSelection(this.data.selectedGroups, sanitizedUnits)
    const speciesExpandState = { ...this.data.speciesExpandState }
    speciesIds.forEach(id => {
      if (id) speciesExpandState[id] = true
    })
    this.setData({ selectedUnits: sanitizedUnits, speciesExpandState })
  },
  async onSubmitAssignment() {
    if (!this.data.assigningUser) return
    if (this.data.saving) return
    this.setData({ saving: true })
    try {
      const payloadGroups = this.filterSelectableGroupIds(this.data.selectedGroups)
      const payloadUnits = this.filterSelectableUnitIds(
        this.data.selectedUnits,
        true,
        payloadGroups
      )
      await resources.saveUserRole({
        openid: this.data.assigningUser.openid,
        role: 'staff',
        tenantId: this.data.tenantId,
        assignedGroupIds: payloadGroups,
        assignedUnitIds: payloadUnits,
        nickname: this.data.assigningUser.displayName
      })
      wx.showToast({ title: '已更新' })
      this.closeAssignPopup()
      await this.loadList()
    } catch (err) {
      console.warn('save assignment failed', err)
      wx.showToast({ title: err && err.message ? err.message : '保存失败', icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },
  onCopyOpenid(e) {
    const { openid } = e.currentTarget.dataset || {}
    if (!openid) return
    wx.setClipboardData({
      data: openid,
      success: () => wx.showToast({ title: '已复制', icon: 'success' }),
      fail: () => wx.showToast({ title: '复制失败', icon: 'none' })
    })
  }
})
