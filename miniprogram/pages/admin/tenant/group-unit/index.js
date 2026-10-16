const resources = require('../../../../services/resources')

function extractLastNumber(text) {
  if (!text || typeof text !== 'string') return null
  const match = text.match(/(\d+)(?!.*\d)/)
  if (!match || !match[1]) return null
  const num = Number(match[1])
  return Number.isFinite(num) ? num : null
}

function resolveGroupOrder(doc, fallbackOrder) {
  if (doc && Number.isFinite(doc.order) && doc.order > 0) return doc.order
  if (doc && doc.code) {
    const codeNum = extractLastNumber(doc.code)
    if (codeNum && codeNum > 0) return codeNum
  }
  if (doc && doc.id) {
    const idNum = extractLastNumber(doc.id)
    if (idNum && idNum > 0) return idNum
  }
  if (doc && doc.name) {
    const nameNum = extractLastNumber(doc.name)
    if (nameNum && nameNum > 0) return nameNum
  }
  return fallbackOrder
}

function resolveUnitOrder(doc, fallbackOrder) {
  if (doc && Number.isFinite(doc.order) && doc.order > 0) return doc.order
  if (doc && doc.code) {
    const codeNum = extractLastNumber(doc.code)
    if (codeNum && codeNum > 0) return codeNum
  }
  if (doc && doc.id) {
    const idNum = extractLastNumber(doc.id)
    if (idNum && idNum > 0) return idNum
  }
  if (doc && doc.name) {
    const nameNum = extractLastNumber(doc.name)
    if (nameNum && nameNum > 0) return nameNum
  }
  return fallbackOrder
}

const ZH_REGEXP = /[\u4e00-\u9fa5]/
const ERROR_CODE_MAP = {
  TENANT_REQUIRED: '请先选择授权企业',
  TENANT_MISMATCH: '目标数据不属于当前授权企业',
  GROUP_NAME_REQUIRED: '管理组名称不能为空',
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
    tree: null,
    speciesOptions: [],
    speciesIndex: 0,
    form: {
      speciesId: '',
      speciesName: '',
      groupCount: 0,
      unitCount: 0,
      groupCountInput: '',
      unitCountInput: '',
      assignments: {},
      groupList: [],
      unitOptions: []
    }
  },
  onLoad(options = {}) {
    const tenantId = options.tenantId ? decodeURIComponent(options.tenantId) : ''
    const tenantName = options.tenantName ? decodeURIComponent(options.tenantName) : ''
    const disabled = options.disabled === 'true'
    this.setData({ tenantId, tenantName, disabled })
    wx.setNavigationBarTitle({ title: tenantName ? `${tenantName} - 批量配置` : '批量配置' })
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
      this.setData({ tree, speciesOptions })
      this.initializeForm(tree, speciesOptions)
    } catch (err) {
      console.warn('load bulk config failed', err)
      wx.showToast({ title: getErrorMessage(err, '数据加载失败'), icon: 'none' })
    } finally {
      if (showLoading) this.setData({ loading: false })
      wx.stopPullDownRefresh()
    }
  },
  onPullDownRefresh() {
    this.loadData(false)
  },
  onRefreshTap() {
    this.loadData()
  },
  initializeForm(tree, speciesOptions) {
    if (!speciesOptions.length) {
      this.setData({
        form: {
          speciesId: '',
          speciesName: '',
          groupCount: 0,
          unitCount: 0,
          groupCountInput: '',
          unitCountInput: '',
          assignments: {},
          groupList: [],
          unitOptions: []
        }
      })
      return
    }
    const speciesId = speciesOptions[0].id
    const form = this.buildBulkConfigState(tree, speciesId)
    form.speciesName = speciesOptions[0].name
    this.setData({
      speciesIndex: 0,
      form
    })
  },
  buildBulkConfigState(tree, speciesId) {
    if (!speciesId) {
      return {
        speciesId: '',
        speciesName: '',
        groupCount: 0,
        unitCount: 0,
        groupCountInput: '',
        unitCountInput: '',
        assignments: {},
        groupList: [],
        unitOptions: []
      }
    }
    const groups = (tree.groups || []).filter((item) => item && (item.speciesId === speciesId || item.species_id === speciesId))
    const units = (tree.units || []).filter((item) => item && (item.speciesId === speciesId || item.species_id === speciesId))
    const groupRecords = groups
      .map((item, idx) => resolveGroupOrder(item, idx + 1) || idx + 1)
      .filter((num) => Number.isFinite(num) && num > 0)
    const unitRecords = units
      .map((item, idx) => resolveUnitOrder(item, idx + 1) || idx + 1)
      .filter((num) => Number.isFinite(num) && num > 0)
    const groupCount = groupRecords.length ? Math.max(groupRecords.length, Math.max(...groupRecords)) : groups.length
    const unitCount = unitRecords.length ? Math.max(unitRecords.length, Math.max(...unitRecords)) : units.length
    const targetGroupCount = groupCount || groups.length || 0
    const targetUnitCount = unitCount || units.length || 0
    const groupList = targetGroupCount ? this.generateBulkGroupList(tree, speciesId, targetGroupCount) : []
    const unitOptions = targetUnitCount ? this.generateBulkUnitList(tree, speciesId, targetUnitCount) : []
    const groupIdToIndex = {}
    groupList.forEach((item) => {
      if (item && item.id) {
        groupIdToIndex[item.id] = item.index
      }
    })
    const assignments = {}
    unitOptions.forEach((item) => {
      if (!item || !item.groupId) return
      const groupIndex = groupIdToIndex[item.groupId]
      if (!groupIndex) return
      const key = String(groupIndex)
      if (!assignments[key]) assignments[key] = []
      assignments[key].push(String(item.index))
    })
    Object.keys(assignments).forEach((key) => {
      assignments[key] = Array.from(new Set(assignments[key].sort((a, b) => Number(a) - Number(b))))
    })
    return {
      speciesId,
      speciesName: '',
      groupCount: groupList.length,
      unitCount: unitOptions.length,
      groupCountInput: groupList.length ? String(groupList.length) : '0',
      unitCountInput: unitOptions.length ? String(unitOptions.length) : '0',
      assignments,
      groupList,
      unitOptions
    }
  },
  onSpeciesPick(e) {
    const index = Number(e.detail.value)
    if (Number.isNaN(index)) return
    const option = this.data.speciesOptions[index]
    if (!option) return
    const form = this.buildBulkConfigState(this.data.tree, option.id)
    form.speciesName = option.name
    this.setData({ speciesIndex: index, form }, () => {
      if (form.groupCountInput) this.onGroupCountInput({ detail: { value: form.groupCountInput } })
      if (form.unitCountInput) this.onUnitCountInput({ detail: { value: form.unitCountInput } })
    })
  },
  parseCountInput(value) {
    let text = ''
    if (typeof value === 'string') text = value.trim()
    else if (value !== undefined && value !== null) text = String(value).trim()
    else text = ''
    if (!text) return { display: '0', count: 0 }
    const num = Number(text)
    if (!Number.isFinite(num) || num < 0) return { display: '0', count: 0 }
    const count = Math.floor(num)
    return { display: String(count), count }
  },
  onGroupCountInput(e) {
    const { display, count } = this.parseCountInput(e.detail && e.detail.value !== undefined ? e.detail.value : e.detail)
    const groupList = count ? this.generateBulkGroupList(this.data.tree, this.data.form.speciesId, count) : []
    const assignments = this.normalizeBulkAssignments(this.data.form.assignments, count, this.data.form.unitCount)
    this.setData({
      'form.groupCountInput': display,
      'form.groupCount': count,
      'form.groupList': groupList,
      'form.assignments': assignments
    })
  },
  onUnitCountInput(e) {
    const { display, count } = this.parseCountInput(e.detail && e.detail.value !== undefined ? e.detail.value : e.detail)
    const unitOptions = count ? this.generateBulkUnitList(this.data.tree, this.data.form.speciesId, count) : []
    const assignments = this.normalizeBulkAssignments(this.data.form.assignments, this.data.form.groupCount, count)
    this.setData({
      'form.unitCountInput': display,
      'form.unitCount': count,
      'form.unitOptions': unitOptions,
      'form.assignments': assignments
    })
  },
  onAssignmentChange(e) {
    const groupIndex = Number(e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.index : 0)
    if (!Number.isFinite(groupIndex) || groupIndex <= 0) return
    const value = e.detail && e.detail.value !== undefined ? e.detail.value : e.detail
    const list = Array.isArray(value) ? value : []
    const normalized = list
      .map((item) => {
        const num = Number(item)
        if (!Number.isFinite(num) || num <= 0) return null
        return String(num)
      })
      .filter(Boolean)
    const assignments = {
      ...this.data.form.assignments,
      [String(groupIndex)]: Array.from(new Set(normalized))
    }
    const trimmed = this.normalizeBulkAssignments(assignments, this.data.form.groupCount, this.data.form.unitCount)
    const redistributed = this.redistributeAssignments(trimmed, groupIndex)
    this.setData({ 'form.assignments': redistributed })
  },
  onEvenDistribution() {
    if (this.data.disabled) return
    const { groupCount, unitCount } = this.data.form
    if (!groupCount || !unitCount) {
      wx.showToast({ title: '请先设置数量', icon: 'none' })
      return
    }
    const assignments = {}
    for (let unitIndex = 1; unitIndex <= unitCount; unitIndex += 1) {
      const groupIndex = ((unitIndex - 1) % groupCount) + 1
      const key = String(groupIndex)
      if (!assignments[key]) assignments[key] = []
      assignments[key].push(String(unitIndex))
    }
    this.setData({ 'form.assignments': assignments })
  },
  normalizeBulkAssignments(assignments, groupCount, unitCount) {
    if (!assignments || typeof assignments !== 'object') return {}
    const normalized = {}
    Object.keys(assignments).forEach((key) => {
      const groupIndex = Number(key)
      if (!Number.isFinite(groupIndex) || groupIndex <= 0) return
      if (groupCount && groupIndex > groupCount) return
      const list = Array.isArray(assignments[key]) ? assignments[key] : []
      const cleaned = list
        .map((item) => {
          const num = Number(item)
          if (!Number.isFinite(num) || num <= 0) return null
          if (unitCount && unitCount > 0 && num > unitCount) return null
          return String(num)
        })
        .filter(Boolean)
      if (cleaned.length) {
        normalized[String(groupIndex)] = Array.from(new Set(cleaned))
      }
    })
    return normalized
  },
  redistributeAssignments(assignments, changedIndex) {
    if (!assignments || typeof assignments !== 'object') return {}
    const result = {}
    const changedKey = String(changedIndex)
    const changedList = assignments[changedKey] ? assignments[changedKey].slice() : []
    const changedSet = new Set(changedList)
    Object.keys(assignments).forEach((key) => {
      if (key === changedKey) {
        result[key] = changedList
        return
      }
      const filtered = (assignments[key] || []).filter((item) => !changedSet.has(item))
      if (filtered.length) {
        result[key] = filtered
      }
    })
    return result
  },
  generateBulkGroupList(tree, speciesId, count) {
    if (!speciesId || !count) return []
    const groups = (tree.groups || []).filter((item) => item && (item.speciesId === speciesId || item.species_id === speciesId))
    const records = groups
      .map((item, idx) => ({
        doc: item,
        order: resolveGroupOrder(item, idx + 1) || idx + 1
      }))
      .sort((a, b) => a.order - b.order)
    const orderMap = {}
    records.forEach((record) => {
      const id = record.doc && (record.doc.id || record.doc._id || '')
      if (!orderMap[record.order]) {
        orderMap[record.order] = {
          id,
          name: record.doc && record.doc.name ? record.doc.name : `第${record.order}组`
        }
      }
    })
    const list = []
    for (let i = 1; i <= count; i += 1) {
      const matched = orderMap[i] || null
      list.push({
        index: i,
        id: matched ? matched.id : '',
        name: matched ? matched.name : `第${i}组`
      })
    }
    return list
  },
  generateBulkUnitList(tree, speciesId, count) {
    if (!speciesId || !count) return []
    const units = (tree.units || []).filter((item) => item && (item.speciesId === speciesId || item.species_id === speciesId))
    const records = units
      .map((item, idx) => ({
        doc: item,
        order: resolveUnitOrder(item, idx + 1) || idx + 1
      }))
      .sort((a, b) => a.order - b.order)
    const orderMap = {}
    records.forEach((record) => {
      const id = record.doc && (record.doc.id || record.doc._id || '')
      if (!orderMap[record.order]) {
        orderMap[record.order] = {
          id,
          name: record.doc && record.doc.name ? record.doc.name : `单元${record.order}`,
          groupId: record.doc && (record.doc.groupId || record.doc.group_id) ? (record.doc.groupId || record.doc.group_id) : ''
        }
      }
    })
    const list = []
    for (let i = 1; i <= count; i += 1) {
      const matched = orderMap[i] || null
      list.push({
        index: i,
        id: matched ? matched.id : '',
        name: matched ? matched.name : `单元${i}`,
        groupId: matched ? matched.groupId : ''
      })
    }
    return list
  },
  async onSubmit() {
    if (this.data.disabled) return
    const { form } = this.data
    if (!form.speciesId) {
      wx.showToast({ title: '请选择物种', icon: 'none' })
      return
    }
    if (!form.groupCount || !form.unitCount) {
      wx.showToast({ title: '请先设置数量', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    try {
      await resources.syncGroupUnitStructure({
        tenantId: this.data.tenantId,
        speciesId: form.speciesId,
        groupCount: form.groupCount,
        unitCount: form.unitCount,
        assignments: form.assignments
      })
      wx.showToast({ title: '同步成功' })
      wx.navigateBack({ delta: 1 })
    } catch (err) {
      console.error('sync group unit failed', err)
      wx.showToast({ title: getErrorMessage(err, '同步失败'), icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  }
})
