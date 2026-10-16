const resources = require('../../../../services/resources')
const layout = require('../../../../utils/layout')

function formatDateLabel(ts) {
  if (!ts) return ''
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value) => `${value}`.padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const ZH_REGEXP = /[\u4e00-\u9fa5]/
const ERROR_CODE_MAP = {
  TENANT_REQUIRED: '请先选择授权企业',
  TENANT_MISMATCH: '目标数据不属于当前授权企业',
  UNIT_GROUP_REQUIRED: '请选择管理组',
  UNIT_SPECIES_REQUIRED: '请选择物种',
  NOT_AUTHORIZED_SUPER: '仅超级管理员可执行该操作',
  MANAGER_ONLY_STAFF: '经理只能分配员工权限'
}

function getErrorMessage(err, fallback = '操作失败') {
  if (!err) return fallback
  const code = err.code || err.errCode || ''
  if (code && ERROR_CODE_MAP[code]) return ERROR_CODE_MAP[code]
  const msg = (err.message || err.errMsg || '').trim()
  if (/permission denied/i.test(msg)) return '暂无操作权限'
  if (msg && ZH_REGEXP.test(msg)) return msg
  return fallback
}

Page({
  data: {
    tenantId: '',
    tenantName: '',
    disabled: false,
    loading: false,
    saving: false,
    units: [],
    filteredUnits: [],
    keyword: '',
    activeGroupFilterId: '',
    activeGroupFilterName: '',
    speciesOptions: [],
    speciesMap: {},
    groupOptionsAll: [],
    groupOptionsBySpecies: [],
    groupMap: {},
    showEditor: false,
    editorMode: 'create',
    editorForm: {
      id: '',
      speciesId: '',
      speciesName: '',
      groupId: '',
      groupName: '',
      name: '',
      code: '',
      status: 'active',
      location: '',
      notes: ''
    },
    editorSpeciesIndex: 0,
    editorGroupIndex: 0,
    popupHeights: layout.getPopupHeights()
  },
  onLoad(options = {}) {
    const tenantId = options.tenantId ? decodeURIComponent(options.tenantId) : ''
    const tenantName = options.tenantName ? decodeURIComponent(options.tenantName) : ''
    const disabled = options.disabled === 'true'
    const groupId = options.groupId ? decodeURIComponent(options.groupId) : ''
    const groupName = options.groupName ? decodeURIComponent(options.groupName) : ''
    this.setData({
      tenantId,
      tenantName,
      disabled,
      activeGroupFilterId: groupId,
      activeGroupFilterName: groupName
    })
    wx.setNavigationBarTitle({ title: tenantName ? `${tenantName} - 养殖单元` : '养殖单元' })
    this.loadData()
  },
  async loadData(showLoading = true) {
    if (!this.data.tenantId) return
    if (showLoading) this.setData({ loading: true })
    try {
      const tree = await resources.getResourceTree({ tenantId: this.data.tenantId, forceRefresh: true })
      const speciesOptions = (tree.species || []).map((item) => ({
        id: item.id || item._id || '',
        name: item.name || item.id || ''
      })).filter((item) => item.id)
      const speciesMap = speciesOptions.reduce((acc, item) => {
        acc[item.id] = item.name
        return acc
      }, {})
      const groupOptionsAll = (tree.groups || []).map((item) => ({
        id: item.id || item._id || '',
        name: item.name || item.id || '',
        speciesId: item.speciesId || item.species_id || ''
      })).filter((item) => item.id)
      const groupMap = groupOptionsAll.reduce((acc, item) => {
        acc[item.id] = item
        return acc
      }, {})
      const units = (tree.units || []).map((unit) => {
        const id = unit.id || unit._id || ''
        const speciesId = unit.speciesId || unit.species_id || ''
        const groupId = unit.groupId || unit.group_id || ''
        const speciesName = speciesMap[speciesId] || ''
        const groupName = groupMap[groupId] ? groupMap[groupId].name : ''
        return {
          id,
          name: unit.name || id,
          code: unit.code || '',
          status: unit.status || 'active',
          speciesId,
          speciesName,
          groupId,
          groupName,
          location: unit.location || '',
          notes: unit.notes || unit.description || '',
          updatedAtLabel: formatDateLabel(unit.updatedAt)
        }
      })
      this.setData({
        speciesOptions,
        speciesMap,
        groupOptionsAll,
        groupMap,
        units
      })
      this.filterUnits()
    } catch (err) {
      console.warn('load units failed', err)
      wx.showToast({ title: getErrorMessage(err, '数据加载失败'), icon: 'none' })
    } finally {
      if (showLoading) this.setData({ loading: false })
      wx.stopPullDownRefresh()
    }
  },
  onPullDownRefresh() {
    this.loadData(false)
  },
  onSearchInput(e) {
    const value = e.detail && e.detail.value !== undefined ? e.detail.value : e.detail
    this.setData({ keyword: value || '' })
    if (!value) this.filterUnits()
  },
  onSearchConfirm() {
    this.filterUnits()
  },
  filterUnits() {
    const keyword = (this.data.keyword || '').trim().toLowerCase()
    const groupId = this.data.activeGroupFilterId
    const filtered = this.data.units.filter((unit) => {
      if (groupId && unit.groupId !== groupId) return false
      if (!keyword) return true
      const name = (unit.name || '').toLowerCase()
      const code = (unit.code || '').toLowerCase()
      return name.includes(keyword) || code.includes(keyword)
    })
    this.setData({ filteredUnits: filtered })
  },
  onClearGroupFilter() {
    this.setData({ activeGroupFilterId: '', activeGroupFilterName: '' })
    this.filterUnits()
  },
  onCreateTap() {
    if (!this.data.speciesOptions.length) {
      wx.showToast({ title: '请先创建物种', icon: 'none' })
      return
    }
    const defaultSpecies = this.data.speciesOptions[0]
    const groupOptionsBySpecies = this.data.groupOptionsAll.filter((group) => group.speciesId === defaultSpecies.id)
    if (!groupOptionsBySpecies.length) {
      wx.showToast({ title: '请先创建管理组', icon: 'none' })
      return
    }
    this.setData({
      editorMode: 'create',
      showEditor: true,
      editorForm: {
        id: '',
        speciesId: defaultSpecies.id,
        speciesName: defaultSpecies.name,
        groupId: groupOptionsBySpecies[0].id,
        groupName: groupOptionsBySpecies[0].name,
        name: '',
        code: '',
        status: 'active',
        location: '',
        notes: ''
      },
      editorSpeciesIndex: 0,
      editorGroupIndex: 0,
      groupOptionsBySpecies
    })
  },
  onEditTap(e) {
    const index = e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.index : -1
    const target = index >= 0 ? this.data.filteredUnits[index] : null
    if (!target) return
    const speciesIndex = this.data.speciesOptions.findIndex((item) => item.id === target.speciesId)
    const groupOptionsBySpecies = this.data.groupOptionsAll.filter((group) => group.speciesId === target.speciesId)
    const groupIndex = groupOptionsBySpecies.findIndex((group) => group.id === target.groupId)
    this.setData({
      editorMode: 'edit',
      showEditor: true,
      editorForm: {
        id: target.id,
        speciesId: target.speciesId,
        speciesName: target.speciesName,
        groupId: target.groupId,
        groupName: target.groupName,
        name: target.name,
        code: target.code,
        status: target.status || 'active',
        location: target.location || '',
        notes: target.notes || ''
      },
      editorSpeciesIndex: speciesIndex >= 0 ? speciesIndex : 0,
      editorGroupIndex: groupIndex >= 0 ? groupIndex : 0,
      groupOptionsBySpecies
    })
  },
  onEditorClose() {
    if (this.data.saving) return
    this.setData({ showEditor: false })
  },
  onEditorInput(e) {
    const name = e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.name : ''
    if (!name) return
    const value = e.detail && e.detail.value !== undefined ? e.detail.value : e.detail
    this.setData({ [`editorForm.${name}`]: value })
  },
  onEditorSpeciesPick(e) {
    const index = Number(e.detail.value)
    if (Number.isNaN(index)) return
    const option = this.data.speciesOptions[index]
    if (!option) return
    const groupOptionsBySpecies = this.data.groupOptionsAll.filter((group) => group.speciesId === option.id)
    this.setData({
      editorSpeciesIndex: index,
      groupOptionsBySpecies,
      'editorForm.speciesId': option.id,
      'editorForm.speciesName': option.name,
      'editorForm.groupId': groupOptionsBySpecies.length ? groupOptionsBySpecies[0].id : '',
      'editorForm.groupName': groupOptionsBySpecies.length ? groupOptionsBySpecies[0].name : '',
      editorGroupIndex: 0
    })
  },
  onEditorGroupPick(e) {
    const index = Number(e.detail.value)
    if (Number.isNaN(index)) return
    const option = this.data.groupOptionsBySpecies && this.data.groupOptionsBySpecies[index]
    if (!option) return
    this.setData({
      editorGroupIndex: index,
      'editorForm.groupId': option.id,
      'editorForm.groupName': option.name
    })
  },
  onEditorStatusToggle(e) {
    const checked = !!(e.detail && (e.detail.value !== undefined ? e.detail.value : e.detail))
    this.setData({ 'editorForm.status': checked ? 'active' : 'inactive' })
  },
  async onEditorSubmit() {
    if (this.data.disabled) return
    const { editorForm, editorMode } = this.data
    if (!editorForm.speciesId) {
      wx.showToast({ title: '请选择物种', icon: 'none' })
      return
    }
    if (!editorForm.groupId) {
      wx.showToast({ title: '请选择管理组', icon: 'none' })
      return
    }
    if (!editorForm.name || !editorForm.name.trim()) {
      wx.showToast({ title: '请填写名称', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    try {
      await resources.saveUnit({
        tenantId: this.data.tenantId,
        id: editorMode === 'edit' ? editorForm.id : '',
        speciesId: editorForm.speciesId,
        groupId: editorForm.groupId,
        name: editorForm.name.trim(),
        code: editorForm.code ? editorForm.code.trim() : '',
        status: editorForm.status || 'active',
        location: editorForm.location ? editorForm.location.trim() : '',
        notes: editorForm.notes ? editorForm.notes.trim() : ''
      })
      wx.showToast({ title: editorMode === 'create' ? '已新增' : '已保存' })
      this.setData({ showEditor: false })
      await this.loadData()
    } catch (err) {
      console.error('save unit failed', err)
      wx.showToast({ title: getErrorMessage(err, '保存失败'), icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },
  onBatchConfigTap() {
    wx.navigateTo({
      url: `/pages/admin/tenant/group-unit/index?tenantId=${encodeURIComponent(this.data.tenantId)}&tenantName=${encodeURIComponent(this.data.tenantName)}&disabled=${this.data.disabled}&groupId=${encodeURIComponent(this.data.activeGroupFilterId || '')}`
    })
  }
})
