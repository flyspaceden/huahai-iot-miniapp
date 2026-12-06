Component({
 properties:{unit:{type:Object,value:{}},detail:{type:Boolean,value:false}},
 methods:{open(){this.triggerEvent('openunit',{unit_id:this.properties.unit.unit_id})},monitor(e){this.triggerEvent('monitor',{unit_id:this.properties.unit.unit_id,gateway_id:e.currentTarget.dataset.gateway||'',channel_id:e.currentTarget.dataset.channel||'',metric_code:e.currentTarget.dataset.metric||'',unit_type:this.properties.unit.unit_type||''})},photos(){this.triggerEvent('photos',{unit_id:this.properties.unit.unit_id})}}
})
