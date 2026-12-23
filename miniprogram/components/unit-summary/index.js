Component({
 properties:{unit:{type:Object,value:{}},detail:{type:Boolean,value:false},
  // 选塘页在卡片上放的按钮文字；空着就不放
  choose:{type:String,value:''},busy:{type:Boolean,value:false}},
 // 正在切换作业塘时按钮点不动，这一下会落到整张卡上：也不打开详情
 methods:{open(){if(!this.properties.busy)this.triggerEvent('openunit',{unit_id:this.properties.unit.unit_id})},choose(){this.triggerEvent('choose',{unit_id:this.properties.unit.unit_id})},monitor(e){this.triggerEvent('monitor',{unit_id:this.properties.unit.unit_id,gateway_id:e.currentTarget.dataset.gateway||'',channel_id:e.currentTarget.dataset.channel||'',metric_code:e.currentTarget.dataset.metric||'',unit_type:this.properties.unit.unit_type||''})},photos(){this.triggerEvent('photos',{unit_id:this.properties.unit.unit_id})}}
})
