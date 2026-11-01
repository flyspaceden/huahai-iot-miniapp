const {displayError}=require('../../../services/labels')
const f=require('../../../services/farm')
const {batchView,timeView,cycleView}=require('../../history/display')
const lifecycleReasonNames={ALL_DESTINATIONS_CLOSED:'所有养殖去向已结束',LATE_NEW_DESTINATION:'补传记录表明仍有养殖去向',CLOSE_BASIS_REVOKED_NEW_CYCLE:'结束依据已撤销，但已有新一轮养殖',CLOSE_BASIS_REVOKED:'原结束依据已撤销',INITIAL_STOCK_VOIDED_NO_DOWNSTREAM:'首次放养已撤销，且没有后续作业'}
const lifecycleNames={AUTO_COMPLETE:'批次自动结束',AUTO_REOPEN:'批次恢复进行中',CLOSURE_CONFLICT:'批次结束依据冲突'}
Page({
 data:{batch:{},trace:[],cycles:[],error:'',loading:false,showFullCode:false},
 onLoad(o){this.id=o.id},onShow(){this.reportEntryHidden=false;return this.reload()},onHide(){this.reportEntryHidden=true},onUnload(){this.reportEntryHidden=true},
 async reload(){
  if(!f.requireCompany(this))return
  if(!this.id){this.setData({batch:{},cycles:[],trace:[],error:'缺少批次标识，请从批次与历史页面重新进入。'});return}
  const scope=f.session.snapshot(),id=this.id,sequence=(this.sequence||0)+1;this.sequence=sequence
  const active=()=>sequence===this.sequence&&id===this.id&&scope.generation===f.session.snapshot().generation
  this.setData({loading:true,error:'',batch:{},trace:[],cycles:[]})
  try{
   const t=await f.api.get('/batches/'+id+'/trace');if(!active())return
   if(!t||!t.batch||typeof t.batch.batch_id!=='string'||t.batch.batch_id.toLowerCase()!==id.toLowerCase()||!['cycles','edges','intakes','lifecycle_events'].every(key=>Array.isArray(t[key]))){this.setData({error:'批次来源与去向未完整读取，请重试'});return}
   const boot=f.session.load('bootstrap',{}),directory=f.session.load('directory',{}),units=[...(boot.units||[]),...(directory.units||[])],cycles=(t.cycles||[]).map(c=>({...cycleView(c,boot,directory),unit_name:c.unit_name||(units.find(u=>u.unit_id===c.unit_id)||{}).name||'未提供单元名称'})),cycleName=id=>(cycles.find(c=>c.cycle_id===id)||{}).unit_name||id
   const trace=(t.edges||[]).map(x=>({...x,entry_id:x.edge_id||[x.record_id,x.from_cycle_id,x.to_cycle_id].join(':'),event_type:'TRANSFER',source_name:cycleName(x.from_cycle_id),destination_name:cycleName(x.to_cycle_id)})).concat((t.intakes||[]).map(x=>({...x,entry_id:x.intake_id,event_type:x.intake_kind,occurred_at:x.arrival_at}))).concat((t.lifecycle_events||[]).map(x=>({...x,entry_id:x.lifecycle_event_id,record_id:x.trigger_record_id,event_label:lifecycleNames[x.action]||'批次状态变更',occurred_at:x.occurred_at||x.computed_at,note:lifecycleReasonNames[x.reason_code]||(x.reason_code?'状态依据待负责人核对':'')}))).sort((a,b)=>String(a.occurred_at).localeCompare(String(b.occurred_at)))
   this.setData({batch:batchView({...t.batch,source_precision:t.source_precision}),cycles,trace:trace.map(x=>({...x,...timeView(x.occurred_at,x,boot,directory)}))})
  }catch(e){if(e.status===401&&sequence===this.sequence&&id===this.id&&f.sessionExpired(e,scope)){this.setData({session:{},permissions:{},loading:false,error:displayError(e)});return}if(active()){this.setData({batch:{},cycles:[],trace:[]});f.error(this,e)}}finally{if(active())this.setData({loading:false})}
 },
 report(){const scope=f.session.snapshot();if(!this.reportEntryHidden&&this.data.batch.batch_id&&this.data.session&&this.data.session.generation===scope.generation&&f.permissions()['reports.read'])f.route('/pages/reports/index'+f.query({batch_id:this.data.batch.batch_id}))},
 toggleCode(){this.setData({showFullCode:!this.data.showFullCode})},copyCode(){const code=this.data.batch.batch_code||this.data.batch.batch_id;if(code)wx.setClipboardData({data:code})},
 record(e){if(e.currentTarget.dataset.id)f.route('/pages/edit/index?id='+e.currentTarget.dataset.id)}
})
