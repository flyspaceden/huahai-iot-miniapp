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
  GROUP_NAME_REQUIRED: '管理组名称不能为空',
  GROUP_SPECIES_REQUIRED: '请选择所属物种',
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
    groups: [],
    speciesOptions: [],
    speciesMap: {},
    showEditor: false,
    editorMode: 'create',
    editorForm: {
      id: '',
      name: '',
      speciesId: '',
      speciesName: '',
      description: ''
    },
    editorSpeciesIndex: -1,
    popupHeights: layout.getPopupHeights()
  },
  onLoad(options = {}) {
    const tenantId = options.tenantId ? decodeURIComponent(options.tenantId) : ''
    const tenantName = options.tenantName ? decodeURIComponent(options.tenantName) : ''
    const disabled = options.disabled === 'true'
    this.setData({ tenantId, tenantName, disabled })
    wx.setNavigationBarTitle({ title: tenantName ? `${tenantName} - 管理组` : '管理组' })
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
      const unitsByGroup = (tree.units || []).reduce((acc, unit) => {
        const gid = unit && (unit.groupId || unit.group_id)
        if (!gid) return acc
        acc[gid] = (acc[gid] || 0) + 1
        return acc
      }, {})
      const groups = (tree.groups || []).map((group) => {
        const id = group.id || group._id || ''
        const speciesId = group.speciesId || group.species_id || ''
        return {
          id,
          name: group.name || id,
          speciesId,
          speciesName: speciesMap[speciesId] || '',
          description: group.description || '',
          unitCount: unitsByGroup[id] || 0,
          updatedAtLabel: formatDateLabel(group.updatedAt)
        }
      })
      this.setData({ groups, speciesOptions, speciesMap })
    } catch (err) {
      console.warn('load groups failed', err)
      wx.showToast({ title: getErrorMessage(err, '数据加载失败'), icon: 'none' })
    } finally {
      if (showLoading) this.setData({ loading: false })
      wx.stopPullDownRefresh()
    }
  },
  onPullDownRefresh() {
    this.loadData(false)
  },
  onCreateTap() {
    if (!this.data.speciesOptions.length) {
      wx.showToast({ title: '请先创建物种', icon: 'none' })
      return
    }
    this.setData({
      editorMode: 'create',
      showEditor: true,
      editorForm: {
        id: '',
        name: '',
        speciesId: this.data.speciesOptions[0].id,
        speciesName: this.data.speciesOptions[0].name,
        description: ''
      },
      editorSpeciesIndex: 0
    })
  },
  onEditTap(e) {
    const index = e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.index : -1
    const target = index >= 0 ? this.data.groups[index] : null
    if (!target) return
    const speciesIndex = this.data.speciesOptions.findIndex((item) => item.id === target.speciesId)
    this.setData({
      editorMode: 'edit',
      showEditor: true,
      editorForm: {
        id: target.id,
        name: target.name,
        speciesId: target.speciesId,
        speciesName: target.speciesName,
        description: target.description || ''
      },
      editorSpeciesIndex: speciesIndex >= 0 ? speciesIndex : 0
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
    this.setData({
      editorSpeciesIndex: index,
      'editorForm.speciesId': option.id,
      'editorForm.speciesName': option.name
    })
  },
  async onEditorSubmit() {
    if (this.data.disabled) return
    const { editorForm, editorMode } = this.data
    if (!editorForm.speciesId) {
      wx.showToast({ title: '请选择物种', icon: 'none' })
      return
    }
    if (!editorForm.name || !editorForm.name.trim()) {
      wx.showToast({ title: '请填写名称', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    try {
      await resources.saveGroup({
        tenantId: this.data.tenantId,
        id: editorMode === 'edit' ? editorForm.id : '',
        speciesId: editorForm.speciesId,
        name: editorForm.name.trim(),
        description: editorForm.description ? editorForm.description.trim() : ''
      })
      wx.showToast({ title: editorMode === 'create' ? '已新增' : '已保存' })
      this.setData({ showEditor: false })
      await this.loadData()
    } catch (err) {
      console.error('save group failed', err)
      wx.showToast({ title: getErrorMessage(err, '保存失败'), icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },
  onBatchConfigTap() {
    wx.navigateTo({
      url: `/pages/admin/tenant/group-unit/index?tenantId=${encodeURIComponent(this.data.tenantId)}&tenantName=${encodeURIComponent(this.data.tenantName)}&disabled=${this.data.disabled}`
    })
  },
  onViewUnits(e) {
    const groupId = e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.groupId : ''
    const groupName = e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.groupName : ''
    wx.navigateTo({
      url: `/pages/admin/tenant/units/index?tenantId=${encodeURIComponent(this.data.tenantId)}&tenantName=${encodeURIComponent(this.data.tenantName)}&disabled=${this.data.disabled}&groupId=${encodeURIComponent(groupId || '')}&groupName=${encodeURIComponent(groupName || '')}`
    })
  }
})
