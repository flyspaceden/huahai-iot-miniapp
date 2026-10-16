const layout = require('../../../../utils/layout')

Component({
  properties: {
    show: {
      type: Boolean,
      value: false
    },
    list: {
      type: Array,
      value: []
    },
    loading: {
      type: Boolean,
      value: false
    },
    searchKeyword: {
      type: String,
      value: ''
    },
    searchResults: {
      type: Array,
      value: []
    }
  },
  data: {
    popupHeights: layout.getPopupHeights()
  },
  methods: {
    onClose() {
      this.triggerEvent('close')
    },
    onInput(e) {
      const detail = e.detail && e.detail.value !== undefined ? e.detail.value : e.detail
      this.triggerEvent('input', { value: detail })
    },
    onSubmitSearch() {
      this.triggerEvent('search')
    },
    onAdd(e) {
      const { openid, nickname } = e.currentTarget.dataset || {}
      if (!openid) return
      this.triggerEvent('add', { openid, nickname: nickname || '' })
    },
    onRemove(e) {
      const { openid } = e.currentTarget.dataset || {}
      if (!openid) return
      this.triggerEvent('remove', { openid })
    }
  }
})
