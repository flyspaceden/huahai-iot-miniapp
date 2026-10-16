const cloud = require('../../../services/cloud')
const resources = require('../../../services/resources')
const storage = require('../../../services/storage')
const speciesConfig = require('../../../services/speciesConfig')
const { generateSectionId } = require('../../../utils/section')
const layout = require('../../../utils/layout')

const ROLE_SUPER_ADMIN = 'super_admin'
const ROLE_TENANT_ADMIN = 'tenant_admin'
const ROLE_MANAGER = 'manager'

const EXTRA_TYPES = [
  { text: '单行文本', value: 'text' },
  { text: '多行文本', value: 'textarea' },
  { text: '数字输入', value: 'number' },
  { text: '整数输入', value: 'digit' },
  { text: '日期选择', value: 'date' },
  { text: '时间选择', value: 'time' },
  { text: '下拉选择', value: 'picker' },
  { text: '开关', value: 'switch' }
]

const VALUE_TYPE_OPTIONS = [
  { text: '文本', value: 'text' },
  { text: '多行文本', value: 'textarea' },
  { text: '数字', value: 'number' },
  { text: '整数', value: 'integer' },
  { text: '小数', value: 'decimal' },
  { text: '日期', value: 'date' },
  { text: '时间', value: 'time' },
  { text: '选项', value: 'picker' },
  { text: '是/否', value: 'boolean' }
]

const EXTRA_TYPE_MAP = EXTRA_TYPES.reduce((map, item) => {
  map[item.value] = item.text
  return map
}, {})

const VALUE_TYPE_LABEL_MAP = VALUE_TYPE_OPTIONS.reduce((map, item) => {
  map[item.value] = item.text
  return map
}, {})

const FORM_SECTIONS = [
  { id: 'entry', name: '进栏信息', desc: '入栏字段' },
  { id: 'exit', name: '出栏信息', desc: '出栏字段' },
  { id: 'daily', name: '每日记录', desc: '日常巡检' },
  { id: 'preview', name: '实时预览', desc: '查看整体效果' }
]

let extraUid = 0

function nextExtraKey(prefix = 'extra') {
  extraUid += 1
  const timestamp = Date.now().toString(36)
  return `${prefix}-${timestamp}-${extraUid}`
}

function generateSectionKey(speciesName = '', label = '') {
  return generateSectionId(speciesName, label || '分组')
}

function deduceBaseType(key) {
  const numericKeys = [
    'entryQuantity', 'entryFeedWeight', 'initialChickenAge',
    'exitQuantity', 'exitWeight',
    'feedSupplementWeight', 'totalFeed', 'currentQuantity',
    'remainingFeed', 'deaths'
  ]
  const dateKeys = ['entryTime', 'exitTime', 'harvestTime']
  if (numericKeys.includes(key)) return 'digit'
  if (dateKeys.includes(key)) return 'date'
  return 'text'
}

function formatCodeDate(date = new Date()) {
  const pad = value => `${value}`.padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
}

function buildAutoSpeciesCode(companyName = '', speciesName = '', date = new Date()) {
  const companyPart = (companyName || '').replace(/\s+/g, '')
  const speciesPart = (speciesName || '').replace(/\s+/g, '')
  return `${companyPart}${speciesPart}${formatCodeDate(date)}`
}

function buildEmptyInfoForm(categoryId) {
  return {
    id: '',
    name: '',
    category: categoryId || '',
    applyTemplate: true,
    templateId: ''
  }
}

function normalizeSchemaArray(schema) {
  if (!Array.isArray(schema)) return []
  return schema
    .map(item => {
      if (!item || typeof item !== 'object') return null
      const nodeType =
        item.nodeType === 'section' ||
        (item.type && item.type.toLowerCase() === 'section')
          ? 'section'
          : 'field'
      const key = typeof item.key === 'string' ? item.key : ''
      if (!key) return null
      if (nodeType === 'section') {
        return {
          nodeType: 'section',
          id: item.id || key,
          key,
          label: item.label || key,
          description: item.description || ''
        }
      }
      return {
        nodeType: 'field',
        key,
        label: item.label,
        placeholder: item.placeholder,
        required: !!item.required,
        type: item.type || deduceBaseType(item.key),
        valueType: item.valueType || item.type || deduceBaseType(item.key),
        defaultValue:
          item.defaultValue !== undefined ? item.defaultValue : '',
        rows: item.rows,
        options: Array.isArray(item.options) ? item.options : [],
        sectionId:
          typeof item.sectionId === 'string'
            ? item.sectionId.trim()
            : (typeof item.groupId === 'string' ? item.groupId.trim() : '')
      }
    })
    .filter(Boolean)
}

function countSections(schema) {
  if (!Array.isArray(schema)) return 0
  return schema.reduce((acc, item) => {
    if (!item || typeof item !== 'object') return acc
    const nodeType =
      typeof item.nodeType === 'string'
        ? item.nodeType.toLowerCase()
        : (typeof item.type === 'string'
            ? item.type.toLowerCase()
            : '')
    return nodeType === 'section' ? acc + 1 : acc
  }, 0)
}

function formatDateLabel(ts) {
  if (!Number.isFinite(ts)) return ''
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return ''
  const pad = value => `${value}`.padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function formatTemplateCounts(counts = {}) {
  const entry = counts.entry || 0
  const exit = counts.exit || 0
  const daily = counts.daily || 0
  return `进栏${entry} · 出栏${exit} · 每日${daily}`
}

function decomposeSchema(schema, type) {
  const baseDefs = speciesConfig.getBaseFieldDefinitions(type)
  const overrides = {}
  const extras = []
  const sections = []
  const baseSectionMap = {}
  const baseOrder = []
  const normalized = normalizeSchemaArray(schema)
  let currentSectionKey = ''
  normalized.forEach(field => {
    if (field.nodeType === 'section') {
      const sectionKey = field.key || nextExtraKey(`${type}-section`)
      sections.push({
        id: field.id || sectionKey,
        key: sectionKey,
        label: field.label || sectionKey,
        description: field.description || ''
      })
      currentSectionKey = sectionKey
      return
    }
    const key = field.key
    if (!key) return
    const sectionId = field.sectionId || currentSectionKey || ''
    if (baseDefs[key]) {
      overrides[key] = {
        label: field.label || baseDefs[key].label || key,
        placeholder: field.placeholder || baseDefs[key].placeholder || '',
        required:
          field.required !== undefined
            ? field.required
            : baseDefs[key].required || false,
        type: field.type || deduceBaseType(key),
        valueType:
          field.valueType || field.type || deduceBaseType(key),
        defaultValue:
          field.defaultValue !== undefined
            ? field.defaultValue
            : baseDefs[key].defaultValue
      }
      if (sectionId) {
        baseSectionMap[key] = sectionId
      }
      if (!baseOrder.includes(key)) baseOrder.push(key)
    } else {
      const extraKey = key || nextExtraKey(type)
      extras.push({
        key,
        label: field.label || key,
        placeholder: field.placeholder || '',
        required: !!field.required,
        type: field.type || 'text',
        valueType: field.valueType || field.type || 'text',
        defaultValue:
          field.defaultValue !== undefined ? field.defaultValue : '',
        rows: field.rows || 3,
        options: Array.isArray(field.options) ? field.options : [],
        __key: extraKey,
        sectionId: sectionId || ''
      })
    }
  })
  const fallbackOrder = Object.keys(baseDefs)
  const order = baseOrder.length ? baseOrder : fallbackOrder
  order.forEach(key => {
    if (!overrides[key]) {
      overrides[key] = {
        label: baseDefs[key].label || key,
        placeholder: baseDefs[key].placeholder || '',
        required: !!baseDefs[key].required,
        type: baseDefs[key].type || deduceBaseType(key),
        valueType:
          baseDefs[key].valueType ||
          baseDefs[key].type ||
          deduceBaseType(key),
        defaultValue: baseDefs[key].defaultValue
      }
    }
    if (!baseSectionMap[key]) {
      baseSectionMap[key] = ''
    }
  })
  return { overrides, extras, order, sections, baseSectionMap }
}

function buildSchemaFromState(type, state) {
  const baseDefs = speciesConfig.getBaseFieldDefinitions(type)
  const order = Array.isArray(state.order) && state.order.length
    ? state.order
    : Object.keys(baseDefs)
  const schema = []
  const sections = Array.isArray(state.sections) ? state.sections : []
  const extras = Array.isArray(state.extras) ? state.extras : []
  const baseSectionMap = state.baseSectionMap || {}
  const overrides = state.overrides || {}
  const usedBase = new Set()
  const usedExtras = new Set()

  const pushBaseField = key => {
    if (!baseDefs[key]) return
    const override = overrides[key] || {}
    const type = override.type || deduceBaseType(key)
    const valueType =
      override.valueType || type || deduceBaseType(key)
    const defaultValue =
      override.defaultValue !== undefined
        ? override.defaultValue
        : baseDefs[key].defaultValue
    schema.push({
      key,
      label: override.label || baseDefs[key].label || key,
      placeholder: override.placeholder || baseDefs[key].placeholder || '',
      required:
        override.required !== undefined
          ? !!override.required
          : !!baseDefs[key].required,
      type,
      valueType,
      defaultValue,
      sectionId: baseSectionMap[key] || ''
    })
  }

  const pushExtraField = (extra, index) => {
    if (!extra || !extra.key) return
    schema.push({
      key: extra.key,
      label: extra.label || extra.key,
      placeholder: extra.placeholder || '',
      required: !!extra.required,
      type: extra.type || 'text',
      valueType: extra.valueType || extra.type || 'text',
      defaultValue:
        extra.defaultValue !== undefined ? extra.defaultValue : '',
      rows: Number.isFinite(extra.rows) ? extra.rows : undefined,
      options: Array.isArray(extra.options) ? extra.options : [],
      sectionId: extra.sectionId || ''
    })
    usedExtras.add(index)
  }

  sections.forEach(section => {
    const sectionKey = section.key || section.id
    if (!sectionKey) return
    schema.push({
      nodeType: 'section',
      type: 'section',
      key: sectionKey,
      label: section.label || sectionKey,
      description: section.description || ''
    })
    order.forEach(key => {
      if (usedBase.has(key)) return
      if ((baseSectionMap[key] || '') === sectionKey) {
        pushBaseField(key)
        usedBase.add(key)
      }
    })
    extras.forEach((extra, index) => {
      if (usedExtras.has(index)) return
      if ((extra.sectionId || '') === sectionKey) {
        pushExtraField(extra, index)
      }
    })
  })

  order.forEach(key => {
    if (!usedBase.has(key)) {
      pushBaseField(key)
      usedBase.add(key)
    }
  })
  extras.forEach((extra, index) => {
    if (!usedExtras.has(index)) {
      pushExtraField(extra, index)
    }
  })
  return schema
}

Page({
  data: {
    loading: true,
    roleInfo: null,
    tenantId: '',
    tenantName: '',
    categories: [],
    templates: {},
    speciesList: [],
    groupedSpecies: [],
    notice: '',
    infoPopupVisible: false,
    formPopupVisible: false,
    infoForm: buildEmptyInfoForm(''),
    categoryLabel: '请选择',
    templateOptions: [],
    templatePickerIndex: 0,
    templateLabel: '默认模板',
    editingSpeciesId: '',
    formActiveView: 'entry',
    formState: {
      entry: { overrides: {}, extras: [], order: [], sections: [], baseSectionMap: {} },
      exit: { overrides: {}, extras: [], order: [], sections: [], baseSectionMap: {} },
      daily: { overrides: {}, extras: [], order: [], sections: [], baseSectionMap: {} }
    },
    formLayouts: {
      entry: [],
      exit: [],
      daily: []
    },
    formGroupCards: {
      entry: [],
      exit: [],
      daily: []
    },
    formActiveGroups: {
      entry: null,
      exit: null,
      daily: null
    },
    formActiveGroupFields: {
      entry: [],
      exit: [],
      daily: []
    },
    extraTypeMap: EXTRA_TYPE_MAP,
    fieldModalVisible: false,
    fieldModalMode: 'create',
    fieldModalSection: 'entry',
    fieldModalIndex: -1,
    fieldModalKey: '',
    fieldModalForm: {
      key: '',
      label: '',
      placeholder: '',
      required: false,
      type: 'text',
      valueType: 'text',
      defaultValue: '',
      sectionId: ''
    },
    fieldTypeOptions: EXTRA_TYPES,
    fieldTypeIndex: 0,
    fieldValueTypeOptions: VALUE_TYPE_OPTIONS,
    fieldValueTypeIndex: 0,
    fieldGroupOptions: [],
    fieldGroupIndex: 0,
    fieldModalKeyReadonly: false,
    valueTypeLabelMap: VALUE_TYPE_LABEL_MAP,
    formSections: FORM_SECTIONS,
    searchKeyword: '',
    activeCategory: 'all',
    categoryFilters: [],
    filteredSpecies: [],
    formContext: {
      id: '',
      name: '',
      code: '',
      categoryName: '',
      updatedAtLabel: ''
    },
    formHeaderCollapsed: false,
    templatePickerVisible: false,
    templatePickerOptions: [],
    templatePickerSelected: '',
    saving: false,
    deletingSpeciesId: '',
  groupModalVisible: false,
  groupModalSection: 'entry',
    groupModalForm: {
      id: '',
      label: '',
      description: ''
    },
    popupHeights: layout.getPopupHeights()
  },
  async onLoad(options = {}) {
    this.routeTenantId = options && options.tenantId ? decodeURIComponent(options.tenantId) : ''
    this.routeTenantName = options && options.tenantName ? decodeURIComponent(options.tenantName) : ''
    this.routeRoleCode = options && options.role ? decodeURIComponent(options.role) : ''
    this.setData({ tenantName: this.routeTenantName || '' })
    this.categoryTemplateMap = {}
    this.speciesTemplateMeta = []
    await this.initialize()
  },

  onShow() {
    if (this._shouldRefreshSpecies) {
      this._shouldRefreshSpecies = false
      this.loadSpecies().catch(err => {
        console.warn('refresh species after config failed', err)
      })
    }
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
        this.setData({ notice: '请先绑定授权企业后再管理物种' })
        return
      }
      if (role.role === ROLE_SUPER_ADMIN && !role.tenantId) {
        this.setData({ notice: '请先选择需要维护的授权企业' })
        return
      }
      this.setData({ roleInfo: role, tenantId: role.tenantId || '', tenantName: this.routeTenantName || this.data.tenantName })
      await Promise.all([this.loadMeta(), this.loadSpecies()])
    } catch (err) {
      console.warn('init species page failed', err)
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
  async loadMeta() {
    try {
      const meta = await resources.getSpeciesMeta()
      const categories = Array.isArray(meta.categories) ? meta.categories : []
      const templates = meta.templates || {}
      this.categoryTemplateMap = {}
      ;(meta.categoryTemplates || []).forEach(item => {
        if (item && item.categoryId) {
          this.categoryTemplateMap[item.categoryId] = item
        }
      })
      this.speciesTemplateMeta = Array.isArray(meta.speciesTemplates) ? meta.speciesTemplates : []
      this.setData({ categories, templates })
      this.updateCategoryLabel(this.data.infoForm.category)
      this.updateTemplateOptions(this.data.infoForm.category || (categories[0] && categories[0].id) || '')
      this.syncCategoryFilters()
      this.refreshFilteredSpecies()
    } catch (err) {
      console.warn('load species meta failed', err)
    }
  },
  async loadSpecies() {
    const params = { limit: 500 }
    if (this.data.roleInfo && this.data.roleInfo.tenantId) {
      params.tenantId = this.data.roleInfo.tenantId
    }
    const res = await resources.listSpecies(params)
    const list = Array.isArray(res.list) ? res.list : []
    const normalizedList = this.attachStableKeys(list, 'species')
    const grouped = this.groupByCategory(normalizedList)
    this.setData({ speciesList: normalizedList, groupedSpecies: grouped }, () => {
      this.syncCategoryFilters(normalizedList)
      this.refreshFilteredSpecies(normalizedList)
    })
  },
  groupByCategory(list) {
    const map = new Map()
    list.forEach(item => {
      const key = item.category || 'uncategorized'
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(item)
    })
    const categories = this.data.categories.length ? this.data.categories : []
    const ordered = []
    categories.forEach(cat => {
      const bucket = map.get(cat.id) || []
      if (bucket.length) {
        ordered.push({
          id: cat.id,
          name: cat.name,
          items: bucket
        })
        map.delete(cat.id)
      }
    })
    if (map.size) {
      map.forEach((items, id) => {
        ordered.push({
          id,
          name: id === 'uncategorized' ? '未分类' : id,
          items
        })
      })
    }
    ordered.forEach(group => {
      group.items.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    })
    return ordered
  },
  attachStableKeys(list = [], prefix = 'item') {
    return (list || []).map((item, index) => {
      if (!item) return item
      const key = item.__key || item._id || item.id || item.code || `${prefix}-${index}`
      return { ...item, __key: key }
    })
  },
  syncCategoryFilters(list) {
    const source = Array.isArray(list) ? list : (this.data.speciesList || [])
    const counts = source.reduce((acc, item) => {
      const key = item && item.category ? item.category : 'uncategorized'
      acc[key] = (acc[key] || 0) + 1
      acc.all = (acc.all || 0) + 1
      return acc
    }, {})
    const filters = [
      { id: 'all', name: '全部', count: counts.all || 0 }
    ]
    ;(this.data.categories || []).forEach(cat => {
      filters.push({
        id: cat.id,
        name: cat.name,
        count: counts[cat.id] || 0
      })
    })
    if (counts.uncategorized && !(this.data.categories || []).some(cat => cat.id === 'uncategorized')) {
      filters.push({
        id: 'uncategorized',
        name: '未分类',
        count: counts.uncategorized
      })
    }
    const hasActive = filters.some(filter => filter.id === this.data.activeCategory)
    this.setData({
      categoryFilters: filters,
      activeCategory: hasActive ? this.data.activeCategory : 'all'
    })
  },
  getCategoryNameById(categoryId) {
    if (!categoryId) return '未分类'
    const target = (this.data.categories || []).find(item => item.id === categoryId)
    return target ? target.name : '未分类'
  },
  refreshFilteredSpecies(list) {
    const keyword = (this.data.searchKeyword || '').trim().toLowerCase()
    const activeCategory = this.data.activeCategory || 'all'
    const source = Array.isArray(list) ? list : (this.data.speciesList || [])
    const filtered = source.filter(item => {
      if (!item) return false
      const category = item.category || ''
      if (activeCategory !== 'all') {
        if (activeCategory === 'uncategorized') {
          if (category) return false
        } else if (category !== activeCategory) {
          return false
        }
      }
      if (keyword) {
        const haystack = `${item.name || ''} ${item.code || ''}`.toLowerCase()
        if (!haystack.includes(keyword)) return false
      }
      return true
    })
    const enhanced = filtered.map(item => {
      const updatedTs = Number(item.updatedAt || item.createdAt || 0)
      return {
        ...item,
        displayName: item.name || '未命名物种',
        displayCode: item.code || '',
        categoryName: this.getCategoryNameById(item.category),
        updatedAtLabel: formatDateLabel(item.updatedAt || item.createdAt),
        entryCount: countSections(item.entrySchema),
        exitCount: countSections(item.exitSchema),
        dailyCount: countSections(item.dailySchema),
        updatedTs
      }
    })
    const sorted = enhanced.slice().sort((a, b) => (b.updatedTs || 0) - (a.updatedTs || 0))
    this.setData({ filteredSpecies: sorted })
  },
  onAddSpecies() {
    const defaultCategory = this.data.categories.length ? this.data.categories[0].id : ''
    this.setData({
      infoForm: buildEmptyInfoForm(defaultCategory),
      editingSpeciesId: '',
      infoPopupVisible: true
    })
    this.updateCategoryLabel(defaultCategory)
    this.updateTemplateOptions(defaultCategory)
  },
  onEditSpecies(e) {
    const { id } = e.currentTarget.dataset || {}
    const target = this.data.speciesList.find(item => item._id === id || item.id === id)
    if (!target) return
    this.setData({
      infoForm: {
        id: target._id || target.id,
        name: target.name || '',
        category: target.category || '',
        applyTemplate: false
      },
      editingSpeciesId: target._id || target.id,
      infoPopupVisible: true
    })
    this.updateCategoryLabel(target.category || '')
    this.updateTemplateOptions(target.category || '')
  },
  onInfoInput(e) {
    const field = e.currentTarget.dataset.field
    let value = e.detail
    if (value && value.detail !== undefined) value = value.detail
    if (!field) return
    this.setData({ [`infoForm.${field}`]: value })
    if (field === 'category') {
      this.updateCategoryLabel(value)
      this.updateTemplateOptions(value)
    }
  },
  onInfoTemplateToggle(e) {
    const value = !!(e.detail && e.detail.value !== undefined ? e.detail.value : e.detail)
    this.setData({ 'infoForm.applyTemplate': value })
    if (value) {
      this.updateTemplateOptions(this.data.infoForm.category)
    } else {
      this.setData({ 'infoForm.templateId': '' })
    }
  },
  updateCategoryLabel(categoryId) {
    const cat = (this.data.categories || []).find(item => item.id === categoryId)
    this.setData({ categoryLabel: cat ? cat.name : '请选择' })
  },
  updateTemplateOptions(categoryId) {
    const options = []
    const base =
      categoryId && this.categoryTemplateMap
        ? this.categoryTemplateMap[categoryId]
        : null
    if (base) {
      options.push({
        id: '',
        label: `${base.name || '默认模板'}（大类）`
      })
    } else {
      options.push({ id: '', label: '默认模板（大类）' })
    }
    const speciesList = (this.speciesTemplateMeta || []).filter(
      item => item && item.categoryId === categoryId
    )
    speciesList.forEach(item => {
      options.push({
        id: item._id || item.id || '',
        label: `${item.speciesName || item.name || '物种模板'}`
      })
    })
    const currentId = this.data.infoForm.templateId || ''
    let templateIndex = options.findIndex(opt => opt.id === currentId)
    if (templateIndex < 0) templateIndex = 0
    const templateId = options[templateIndex] ? options[templateIndex].id : ''
    this.setData({
      templateOptions: options,
      templatePickerIndex: templateIndex,
      templateLabel: options[templateIndex] ? options[templateIndex].label : '默认模板',
      'infoForm.templateId': templateId
    })
  },
  onTemplatePick(e) {
    const index = Number(e.detail.value)
    const option = this.data.templateOptions[index]
    if (!option) return
    this.setData({
      templatePickerIndex: index,
      templateLabel: option.label,
      'infoForm.templateId': option.id || ''
    })
  },
  onSearchInput(e) {
    const value =
      e.detail && e.detail.value !== undefined ? e.detail.value : e.detail
    this.setData({ searchKeyword: value || '' })
    this.refreshFilteredSpecies()
  },
  onSearchConfirm() {
    this.refreshFilteredSpecies()
  },
  onClearSearch() {
    if (!this.data.searchKeyword) return
    this.setData({ searchKeyword: '' })
    this.refreshFilteredSpecies()
  },
  onCategoryFilterTap(e) {
    const { id } = e.currentTarget.dataset || {}
    if (!id || id === this.data.activeCategory) return
    this.setData({ activeCategory: id })
    this.refreshFilteredSpecies()
  },
  async onRefreshSpecies() {
    if (this.data.loading) return
    wx.showLoading({ title: '刷新中', mask: true })
    try {
      await this.loadSpecies()
    } catch (err) {
      console.warn('manual refresh species failed', err)
      wx.showToast({ title: '刷新失败', icon: 'none' })
    } finally {
      wx.hideLoading()
    }
  },
  getTenantDisplayNameForCode() {
    const directName = this.data.tenantName
    if (directName && directName.trim()) return directName.trim()
    const roleInfo = this.data.roleInfo || {}
    if (roleInfo.tenant && roleInfo.tenant.name) {
      return roleInfo.tenant.name
    }
    if (roleInfo.company && roleInfo.company.name) {
      return roleInfo.company.name
    }
    return '企业'
  },
  onShowCategoryAction() {
    if (!this.data.categories.length) {
      wx.showToast({ title: '暂无大类配置', icon: 'none' })
      return
    }
    wx.showActionSheet({
      itemList: this.data.categories.map(item => item.name),
      success: res => {
        const selected = this.data.categories[res.tapIndex]
        if (!selected) return
        this.setData({ 'infoForm.category': selected.id })
        this.updateCategoryLabel(selected.id)
        this.updateTemplateOptions(selected.id)
      }
    })
  },
  async onSubmitInfo() {
    if (this.data.saving) return
    const { name, category } = this.data.infoForm
    const trimmedName = name ? name.trim() : ''
    if (!trimmedName) {
      wx.showToast({ title: '请填写物种名称', icon: 'none' })
      return
    }
    if (!category) {
      wx.showToast({ title: '请选择大类', icon: 'none' })
      return
    }
    const existing = this.data.editingSpeciesId
      ? this.data.speciesList.find(item => (item._id || item.id) === this.data.editingSpeciesId)
      : null
    const companyName = this.getTenantDisplayNameForCode()
    const generatedCode = buildAutoSpeciesCode(companyName, trimmedName)
    const finalCode = existing && existing.code ? existing.code : generatedCode
    const payload = {
      id: this.data.editingSpeciesId,
      name: trimmedName,
      code: finalCode,
      category,
      tenantId: this.data.tenantId || undefined
    }
    if (this.data.infoForm.applyTemplate) {
      payload.useTemplate = true
      if (this.data.infoForm.templateId) {
        payload.templateId = this.data.infoForm.templateId
      }
    }
    this.setData({ saving: true })
    try {
      await resources.saveSpecies(payload)
      wx.showToast({ title: '已保存' })
      this.setData({ infoPopupVisible: false })
      await this.loadSpecies()
      await resources.refreshResourceTree(this.data.tenantId)
    } catch (err) {
      console.warn('save species failed', err)
      wx.showToast({ title: err && err.message ? err.message : '保存失败', icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },
  closeInfoPopup() {
    this.setData({ infoPopupVisible: false })
  },
  onDeleteSpecies(e) {
    const { id, name } = e.currentTarget.dataset || {}
    if (!id || this.data.deletingSpeciesId) return
    wx.showModal({
      title: '删除物种',
      content: `确认删除「${name || '物种'}」吗？该操作不可恢复。`,
      confirmColor: '#ef4444',
      success: async res => {
        if (!res.confirm) return
        this.setData({ deletingSpeciesId: id })
        wx.showLoading({ title: '删除中', mask: true })
        try {
          await resources.deleteSpecies({ id, tenantId: this.data.tenantId })
          wx.showToast({ title: '已删除', icon: 'success' })
          await this.loadSpecies()
        } catch (err) {
          console.warn('delete species failed', err)
          wx.showToast({ title: err && err.message ? err.message : '删除失败', icon: 'none' })
        } finally {
          this.setData({ deletingSpeciesId: '' })
          wx.hideLoading()
        }
      }
    })
  },
  onOpenForm(e) {
    const { id } = e.currentTarget.dataset || {}
    if (!id) return
    const target = this.data.speciesList.find(item => (item._id || item.id) === id)
    if (!target) return
    const tenantId = this.data.tenantId || ''
    const tenantName = this.data.tenantName || ''
    wx.navigateTo({
      url: `/pages/company/species-config/index?speciesId=${id}&tenantId=${encodeURIComponent(tenantId)}&tenantName=${encodeURIComponent(tenantName)}`,
      success: res => {
        if (res.eventChannel) {
          res.eventChannel.emit('speciesConfigInit', {
            species: target,
            tenantId,
            tenantName,
            categories: this.data.categories || [],
            categoryTemplates: this.categoryTemplateMap || {},
            speciesTemplateMeta: this.speciesTemplateMeta || []
          })
        }
        this._shouldRefreshSpecies = true
      }
    })
  }
})
