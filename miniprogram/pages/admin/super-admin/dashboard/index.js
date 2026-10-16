Component({
  properties: {
    stats: {
      type: Object,
      value: { tenants: 0, superAdmins: 0, species: 0 }
    },
    loading: {
      type: Boolean,
      value: false
    }
  },
  data: {
    cards: [
      {
        type: 'super-admin',
        title: '超级管理员管理',
        desc: '添加或移除平台超级管理员',
        icon: 'manager-o',
        tone: 'blue'
      },
      {
        type: 'tenant',
        title: '授权企业管理',
        desc: '查看公司列表并进入管理',
        icon: 'shop-o',
        tone: 'green'
      },
      {
        type: 'species',
        title: '物种模板',
        desc: '配置进栏、出栏与每日字段',
        icon: 'todo-list-o',
        tone: 'purple'
      },
      {
        type: 'audit',
        title: '操作记录',
        desc: '查看平台配置变更轨迹',
        icon: 'notes-o',
        tone: 'red'
      }
    ]
  },
  methods: {
    onAction(e) {
      const { type } = e.currentTarget.dataset || {}
      if (!type) return
      this.triggerEvent('action', { type })
    }
  }
})
