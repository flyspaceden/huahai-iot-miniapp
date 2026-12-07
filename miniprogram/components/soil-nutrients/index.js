// 土壤养分（氮磷钾）化验值卡片。value 用 services/soil-nutrients.js 的 nutrientView 结果；养殖公司地块详情和保险公司看地块共用。
// 点“查看化验单”只把原件标识交给页面，由页面走各自的看原件流程。
Component({
  properties: { value: { type: Object, value: null }, opening: { type: Boolean, value: false } },
  methods: {
    open() { const value = this.properties.value; if (value && value.assetId) this.triggerEvent('open', { assetId: value.assetId }) },
  },
})
