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
    onEnter(e) {
      const { id } = e.currentTarget.dataset || {}
      if (!id) return
      this.triggerEvent('enter', { id })
    },
    onEdit(e) {
      const { id } = e.currentTarget.dataset || {}
      if (!id) return
      this.triggerEvent('edit', { id })
    },
    onToggle(e) {
      const { id } = e.currentTarget.dataset || {}
      if (!id) return
      const detail = e.detail
      const checked = typeof detail === 'boolean'
        ? detail
        : (detail && typeof detail.value === 'boolean')
          ? detail.value
          : !!detail
      this.triggerEvent('toggle', { id, disabled: !checked })
    },
    onSetAdmin(e) {
      const { id, name } = e.currentTarget.dataset || {}
      if (!id) return
      this.triggerEvent('setadmin', { id, name: name || '' })
    }
  }
})
