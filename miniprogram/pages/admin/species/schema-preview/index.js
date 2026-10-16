Component({
  properties: {
    schema: {
      type: Object,
      value: { entry: [], exit: [], daily: [] }
    }
  },
  data: {
    valueTypeMap: {
      text: '文本',
      textarea: '多行文本',
      number: '数字',
      integer: '整数',
      decimal: '小数',
      date: '日期',
      time: '时间',
      picker: '选项',
      boolean: '是/否'
    },
    inputTypeMap: {
      text: '单行文本',
      textarea: '多行文本',
      number: '数字输入',
      digit: '整数字段',
      date: '日期选择',
      time: '时间选择',
      picker: '下拉选择',
      switch: '开关'
    }
  },
  methods: {}
})
