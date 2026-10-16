Component({
  properties: {
    list: {
      type: Array,
      value: []
    },
    loading: {
      type: Boolean,
      value: false
    },
    selectedId: {
      type: String,
      value: ''
    }
  },
  methods: {
    onAdd() {
      this.triggerEvent('add')
    },
    onSelect(e) {
      const { id } = e.currentTarget.dataset || {}
      if (!id) return
      this.triggerEvent('select', { id })
    },
    onConfig(e) {
      const { id } = e.currentTarget.dataset || {}
      if (!id) return
      this.triggerEvent('config', { id })
    },
    onEdit(e) {
      const { id } = e.currentTarget.dataset || {}
      if (!id) return
      this.triggerEvent('edit', { id })
    }
  }
})
