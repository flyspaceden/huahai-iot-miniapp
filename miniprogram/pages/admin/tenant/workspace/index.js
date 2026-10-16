Component({
  properties: {
    tenantName: {
      type: String,
      value: ''
    },
    subtitle: {
      type: String,
      value: ''
    },
    disabled: {
      type: Boolean,
      value: false
    },
    stats: {
      type: Object,
      value: null
    },
    overview: {
      type: Object,
      value: { species: [], groups: [], units: [] }
    },
    tabs: {
      type: Array,
      value: [
        { key: 'overview', label: '概览' },
        { key: 'management', label: '配置' }
      ]
    },
    activeTab: {
      type: String,
      value: 'overview'
    },
    showBack: {
      type: Boolean,
      value: false
    }
  },
  data: {
    statItems: []
  },
  observers: {
    stats(value) {
      if (!value || typeof value !== 'object') {
        this.setData({ statItems: [] })
        return
      }
      const items = [
        { key: 'managers', label: '经理数', value: value.managers != null ? value.managers : '-' },
        { key: 'staff', label: '员工数', value: value.staff != null ? value.staff : '-' },
        { key: 'groups', label: '管理组', value: value.groups != null ? value.groups : '-' },
        { key: 'units', label: '养殖单元', value: value.units != null ? value.units : '-' }
      ]
      if (value.unassigned != null) {
        items.push({ key: 'unassigned', label: '未分配员工', value: value.unassigned })
      }
      this.setData({ statItems: items })
    }
  },
  methods: {
    onBackTap() {
      this.triggerEvent('back')
    },
    onTabChange(e) {
      const name = e && e.detail && e.detail.name ? e.detail.name : ''
      this.triggerEvent('tabchange', { key: name })
    }
  }
})
