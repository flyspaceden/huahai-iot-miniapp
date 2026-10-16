const layout = require('../../../../utils/layout')

Component({
  properties: {
    schema: {
      type: Object,
      value: { currentTab: 'entry', entry: [], exit: [], daily: [] }
    },
    visible: {
      type: Boolean,
      value: false
    }
  },
  data: {
    tabList: [
      { key: 'entry', label: '进栏字段' },
      { key: 'exit', label: '出栏字段' },
      { key: 'daily', label: '每日字段' }
    ],
    fieldTypeOptions: [
      { value: 'text', label: '单行文本' },
      { value: 'textarea', label: '多行文本' },
      { value: 'number', label: '数字' },
      { value: 'digit', label: '整数' },
      { value: 'date', label: '日期' },
      { value: 'time', label: '时间' },
      { value: 'picker', label: '下拉选择' }
    ],
    valueTypeOptions: [
      { value: 'text', label: '文本' },
      { value: 'number', label: '数字(可含小数)' },
      { value: 'integer', label: '整数' },
      { value: 'decimal', label: '小数' },
      { value: 'date', label: '日期' },
      { value: 'time', label: '时间' },
      { value: 'picker', label: '枚举值' },
      { value: 'boolean', label: '是/否' }
    ],
    formulaVariablePresets: [
      { key: 'prevRemaining', label: '昨日剩余' },
      { key: 'prevConsumption', label: '昨日消耗量' },
      { key: 'todayInbound', label: '今日进料' }
    ],
    activeTabIndex: 0,
    currentFields: [],
    editingField: null,
    fieldTypeIndex: 0,
    valueTypeIndex: 0,
    showFieldModal: false,
    popupHeights: layout.getPopupHeights()
  },
  observers: {
    schema(value) {
      this.refreshFromSchema(value)
    }
  },
  methods: {
    refreshFromSchema(schema) {
      const safeSchema = schema && typeof schema === 'object' ? schema : { entry: [], exit: [], daily: [], currentTab: 'entry' }
      const activeKey = safeSchema.currentTab || 'entry'
      const index = this.data.tabList.findIndex(item => item.key === activeKey)
      const fields = Array.isArray(safeSchema[activeKey]) ? safeSchema[activeKey] : []
      this.setData({
        activeTabIndex: index >= 0 ? index : 0,
        currentFields: fields
      })
    },
    triggerUpdate(payload) {
      this.triggerEvent('update', payload)
    },
    onClose() {
      this.triggerEvent('close')
    },
    onTabTap(e) {
      const index = Number(e.currentTarget.dataset.index)
      const tab = this.data.tabList[index]
      if (!tab) return
      this.setData({ activeTabIndex: index })
      this.triggerUpdate({ currentTab: tab.key })
    },
    onAddField() {
      this.openFieldModal({
        id: '',
        key: '',
        label: '',
        type: 'text',
        placeholder: '',
        required: false,
        options: []
      })
    },
    onEditField(e) {
      const { id } = e.currentTarget.dataset || {}
      if (!id) return
      const field = this.data.currentFields.find(item => item && item.id === id)
      if (!field) return
      this.openFieldModal(field)
    },
    onDeleteField(e) {
      const { id } = e.currentTarget.dataset || {}
      if (!id) return
      const tab = this.data.tabList[this.data.activeTabIndex].key
      const filtered = (this.data.currentFields || []).filter(item => item && item.id !== id)
      this.setData({ currentFields: filtered })
      this.triggerUpdate({ [tab]: filtered })
    },
    onMoveField(e) {
      const { direction, id } = e.currentTarget.dataset || {}
      if (!direction || !id) return
      const fields = (this.data.currentFields || []).slice()
      const index = fields.findIndex(item => item && item.id === id)
      if (index < 0) return
      const targetIndex = direction === 'up' ? index - 1 : index + 1
      if (targetIndex < 0 || targetIndex >= fields.length) return
      const temp = fields[targetIndex]
      fields[targetIndex] = fields[index]
      fields[index] = temp
      this.setData({ currentFields: fields })
      const tab = this.data.tabList[this.data.activeTabIndex].key
      this.triggerUpdate({ [tab]: fields })
    },
    openFieldModal(field) {
      const typeIndex = Math.max(0, this.data.fieldTypeOptions.findIndex(opt => opt.value === (field.type || 'text')))
      const valueType = field.valueType || field.type || 'text'
      const valueTypeIndex = Math.max(0, this.data.valueTypeOptions.findIndex(opt => opt.value === valueType))
      const compute = field.compute || {}
      const variablesText = Array.isArray(compute.variables)
        ? compute.variables
            .map(item => (item && item.key ? `${item.key}=${item.label || item.key}` : ''))
            .filter(Boolean)
            .join('\n')
        : ''
      this.setData({
        editingField: {
          ...field,
          key: field.key || '',
          label: field.label || '',
          placeholder: field.placeholder || '',
          required: !!field.required,
          options: Array.isArray(field.options) ? field.options : [],
          optionsText: Array.isArray(field.options) ? field.options.join('\n') : '',
          valueType,
          defaultValue: field.defaultValue === undefined ? '' : field.defaultValue,
          computeEnabled: !!compute.enabled,
          computeExpression: compute.expression || '',
          computeDescription: compute.description || '',
          computeSample: compute.sample || '',
          computeVariablesText: variablesText
        },
        fieldTypeIndex: typeIndex,
        valueTypeIndex,
        showFieldModal: true
      })
    },
    closeFieldModal() {
      this.setData({ editingField: null, showFieldModal: false })
    },
    onFieldInput(e) {
      const name = e.currentTarget.dataset.name
      const value = (e.detail && e.detail.value !== undefined) ? e.detail.value : e.detail
      this.setData({ editingField: { ...this.data.editingField, [name]: value } })
    },
    onFieldSwitch(e) {
      const name = e.currentTarget.dataset.name
      const value = e.detail && typeof e.detail === 'object' && e.detail.hasOwnProperty('value') ? !!e.detail.value : !!e.detail
      this.setData({ editingField: { ...this.data.editingField, [name]: value } })
    },
    onFieldTypeChange(e) {
      const index = Number(e.detail.value)
      const option = this.data.fieldTypeOptions[index]
      if (!option) return
      this.setData({
        fieldTypeIndex: index,
        editingField: { ...this.data.editingField, type: option.value }
      })
    },
    onValueTypeChange(e) {
      const index = Number(e.detail.value)
      const option = this.data.valueTypeOptions[index]
      if (!option) return
      this.setData({
        valueTypeIndex: index,
        editingField: { ...this.data.editingField, valueType: option.value }
      })
    },
    onOptionsInput(e) {
      const value = (e.detail && e.detail.value !== undefined) ? e.detail.value : e.detail
      this.setData({ editingField: { ...this.data.editingField, optionsText: value } })
    },
    onFormulaInput(e) {
      const name = e.currentTarget.dataset.name
      const value = (e.detail && e.detail.value !== undefined) ? e.detail.value : e.detail
      if (!name) return
      this.setData({ editingField: { ...this.data.editingField, [name]: value } })
    },
    onInsertFormulaToken(e) {
      const { token } = e.currentTarget.dataset || {}
      if (!token) return
      const current = this.data.editingField.computeExpression || ''
      const next = current ? `${current} ${token}` : token
      this.setData({ editingField: { ...this.data.editingField, computeExpression: next } })
    },
    confirmField() {
      const field = this.data.editingField
      if (!field) return
      if (!field.key || !field.key.trim()) {
        wx.showToast({ title: '请填写字段标识', icon: 'none' })
        return
      }
      if (!field.label || !field.label.trim()) {
        wx.showToast({ title: '请填写字段名称', icon: 'none' })
        return
      }
      const type = field.type || 'text'
      let options = []
      if (type === 'picker') {
        const text = field.optionsText || ''
        options = text
          .split('\n')
          .map(item => item.trim())
          .filter(Boolean)
      }
      let compute = null
      if (field.computeEnabled) {
        const expression = (field.computeExpression || '').trim()
        const description = (field.computeDescription || '').trim()
        const sample = (field.computeSample || '').trim()
        const variablesText = (field.computeVariablesText || '').split('\n').map(item => item.trim()).filter(Boolean)
        const variables = variablesText.map(line => {
          const [key, label] = line.split('=')
          const trimmedKey = (key || '').trim()
          if (!trimmedKey) return null
          return { key: trimmedKey, label: (label || trimmedKey).trim() }
        }).filter(Boolean)
        if (expression || variables.length || description || sample) {
          compute = {
            enabled: true,
            expression,
            description,
            sample,
            variables
          }
        }
      }
      const normalized = {
        id: field.id || `${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        key: field.key.trim(),
        label: field.label.trim(),
        type,
        placeholder: field.placeholder ? field.placeholder.trim() : '',
        required: !!field.required,
        options,
        valueType: field.valueType || this.data.valueTypeOptions[this.data.valueTypeIndex].value,
        defaultValue: field.defaultValue === undefined ? '' : field.defaultValue,
        compute
      }
      const fields = (this.data.currentFields || []).slice()
      const index = fields.findIndex(item => item && item.id === normalized.id)
      if (index >= 0) {
        fields[index] = normalized
      } else {
        fields.push(normalized)
      }
      this.setData({ currentFields: fields })
      const tab = this.data.tabList[this.data.activeTabIndex].key
      this.triggerUpdate({ [tab]: fields })
      this.closeFieldModal()
    }
  }
})
