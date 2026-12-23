const p=require('../shared')
// 接口给的是整口塘的采样，本设备的可能在后面几批：接着读到读完，先找到的先显示。
async function readings(page,ctx){
 const row=page.deviceRaw,deployment=row&&row.current_deployment
 if(!deployment||!p.id(String(deployment.unit_id))||!p.id(String(deployment.station_id))){ctx.set({sampleState:'设备归属尚未确认，无法读取塘口采样。'});return}
 const channels=new Set((row.channels||[]).map(row=>row.channel_id)),mine=sample=>String(sample.gateway_id)===String(row.gateway_id)&&(row.kind==='GATEWAY'||String(sample.physical_asset_id)===String(row.physical_asset_id)&&channels.has(sample.channel_id))
 const samples=new Map(),seen=new Set();let cursor='',more=true
 while(more){
  const result=p.pageResult(await ctx.adminPage('/telemetry/latest'+p.query({station_id:deployment.station_id,unit_id:deployment.unit_id,limit:200,cursor})))
  if(!ctx.active())return
  cursor=result.next_cursor||'';more=result.has_more
  if(more&&seen.has(cursor))throw Error('分页游标未前进，请重新读取。')
  seen.add(cursor)
  for(const sample of result.items.filter(mine)){const id=String(sample.observation_event_id||sample.telemetry_id||sample.event_id||[sample.channel_id,sample.observed_at].join(':'));samples.set(id,{id,metric:sample.metric_name||sample.metric_label||'指标 '+p.text(sample.metric_code),value:p.text(sample.original&&sample.original.value_text!==undefined?sample.original.value_text:sample.value_text!==undefined?sample.value_text:sample.value),unit:sample.unit||'',at:p.chinaTime(sample.observed_at),source:p.label(sample.source_type||sample.original&&sample.original.source_type),truth:sample.truth_label||p.label(sample.data_truth),channel:p.text(sample.channel_id),quality:p.label(sample.quality||sample.quality_flags&&sample.quality_flags.quality||sample.original&&sample.original.quality_flags&&sample.original.quality_flags.quality)})}
  if(samples.size||!more)ctx.set({samples:[...samples.values()],sampleState:samples.size?'':'这台设备最近没有采样'})
 }
}
Page({...p.define({org:'',company:null,device:null,channels:[],samples:[],sampleState:'',sampleLoading:false},async function(ctx){if(!this.params.org||!this.params.target)throw Error('设备路径不完整，请从设备目录进入。');ctx.set({sampleLoading:false});if(!await p.selectedCompany(this,ctx))return;const kind=this.params.kind,target=this.params.target;const row=await ctx.farm(this.data.org,'/collection/equipment/'+(kind==='GATEWAY'?'gateways/':'sensors/')+encodeURIComponent(target));if(!row||row.equipment_id!==target||row.kind!==kind||!row.technical_sync||!Array.isArray(row.channels))throw Error('设备详情返回不完整');if(!ctx.active())return;this.deviceRaw=row;const current=row.current_deployment,sync=row.technical_sync;ctx.set({device:{name:row.name,id:target,kind:kind==='GATEWAY'?'网关':'探头',location:current?[current.unit_code,current.unit_name].filter(Boolean).join(' '):'未确认',sync:p.label(sync.status),desired:p.text(sync.desired_revision),reported:p.text(sync.reported_revision),discrepancy:p.label(row.discrepancy&&row.discrepancy.state),control:p.label(row.control&&row.control.state)},channels:row.channels.map(row=>({id:row.channel_instance_id,channel:p.text(row.channel_id),metric:p.text(row.metric_code),unit:row.unit||'',config:p.text(row.config_revision),binding:p.text(row.binding_revision)}))})}),
 async loadSamples(){if(!this.ctx||!this.ctx.active()||this.data.sampleLoading)return;const ctx=this.ctx;ctx.set({sampleLoading:true,sampleState:'',error:''});try{await readings(this,ctx)}catch(e){ctx.set({sampleState:p.err(e)})}finally{ctx.set({sampleLoading:false})}},retryOriginal(){return p.retry(this)}
})
