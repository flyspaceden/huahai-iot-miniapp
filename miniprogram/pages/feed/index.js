const f=require('../../services/farm')
const {quantity}=require('../../services/production')
const recordTime=require('../../services/record-time')
const {zoneForStation}=require('../history/display')
const {INVENTORY_PERMISSIONS}=require('../../services/permissions')
const {bindingsForIssue,bindingsForAllocation,allItems}=require('../../services/feed-sources')
const MODES=[{code:'ISSUE',name:'领料'},{code:'ALLOCATE',name:'分给各塘'},{code:'RETURN',name:'退料'},{code:'PURCHASE',name:'采购入库'},{code:'TRANSFER',name:'仓库调拨'}]
const onlyFeeding=permissions=>permissions['production.feed']&&!permissions['inventory.read']&&!Object.values(INVENTORY_PERMISSIONS).some(code=>permissions[code])
function summaryViews(rows,boot,directory,sources,previous){
 const units=new Map([...(directory.units||[]),...(boot.units||[])].map(x=>[x.unit_id,x])),groups=new Map([...(directory.groups||[]),...(boot.groups||[])].map(x=>[x.group_id,x])),open=new Set(previous.filter(x=>x.details_open).map(x=>x.issue_line_id))
 const labels={...boot,feed_lots:[...(sources.lots||[]),...(boot.feed_lots||[])]}
 return rows.map(row=>{const issue=sources.issues.find(x=>x.line_id===row.issue_line_id),unit=units.get(row.unit_id),group=groups.get(row.group_id),recipient=row.unit_id?(unit&&unit.name)||row.unit_name||'生产单元 编号末8位 '+row.unit_id.slice(-8):row.group_id?(group&&group.name)||row.group_name||'管理组 编号末8位 '+row.group_id.slice(-8):'未提供领用去向';return {...row,display_recipient:recipient,display_feed_label:f.labels.feedLabel({lot_id:row.lot_id||(issue&&issue.lot_id)},labels),show_unallocated:row.unallocated_kg!==null&&row.unallocated_kg!==undefined,details_open:open.has(row.issue_line_id)}})
}
Page({
 data:{modeIndex:-1,fromIndex:-1,toIndex:-1,groupIndex:-1,recipientIndex:-1,issueIndex:-1,allocationIndex:-1,mode:'ISSUE',warehouses:[],lots:[],issues:[],allocations:[],summary:[],units:[],groups:[],from:null,to:null,recipient_unit:null,recipient_group:null,lines:[],targets:[],issue:null,allocation:null,return_kg:'',occurred_at:new Date().toISOString(),recordTimeZone:'',recordTimeStationName:'',note:'',error:'',success:'',offline:false,loading:false,saving:false,pendingCommandId:null,pendingState:'',pendingQueueState:'',pendingOperationName:'',pendingQuantityText:'',modes:MODES},
 onShow(){return this.reload()},onHide(){this.feedingNavigation=null},
 expired(error,scope,sequence){if(sequence!==this.sequence||error.status!==401||!f.sessionExpired(error,scope))return false;this.sequence++;this.setData({session:{},permissions:{},warehouses:[],lots:[],issues:[],allocations:[],summary:[],units:[],groups:[],modes:[],loading:false,saving:false,recordTimeStationName:'',error:error.message});return true},
 showSources(offline){const boot=f.session.load('bootstrap',{}),d=f.session.load('directory',{units:[],groups:[]}),sources=f.feedSources.directory(),labels={...boot,feed_lots:[...sources.lots,...(boot.feed_lots||[])]},label=x=>({...x,label:f.labels.feedLabel(x,labels)+(x.pending?' · 本机待同步':'')});this.setData({warehouses:sources.warehouses,lots:sources.lots.map(label),issues:sources.issues.map(label),allocations:sources.allocations.map(label),summary:summaryViews(sources.summary,boot,d,sources,this.data.summary),units:Array.isArray(boot.units)?boot.units:d.units||[],groups:Array.isArray(boot.groups)?boot.groups:d.groups||[],offline});this.updateRecordTimeContext()},
 toggleSummary(e){const id=e.currentTarget.dataset.id;this.setData({summary:this.data.summary.map(x=>x.issue_line_id===id?{...x,details_open:!x.details_open}:x)})},
 async reload(){
  if(!f.requireCompany(this))return
  const scope=f.session.snapshot(),sequence=(this.sequence||0)+1;this.sequence=sequence
  if(this.submitGeneration!==undefined&&this.submitGeneration!==scope.generation)this.setData({saving:false})
  if(onlyFeeding(f.permissions())){this.setData({modes:[],warehouses:[],lots:[],issues:[],allocations:[],summary:[],loading:false,error:''});this.forwardFeeding(scope);return}
  const pendingId=f.session.load('inventory-command',null),pending=pendingId&&f.queue.list().find(x=>x.id===pendingId);if(pending)this.showPending(pending);else this.setData({pendingCommandId:null,pendingState:'',pendingQueueState:'',pendingOperationName:'',pendingQuantityText:''})
  const active=()=>sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  const modes=MODES.filter(x=>f.permissions()[INVENTORY_PERMISSIONS[x.code]]);this.setData({modes});if(!modes.some(x=>x.code===this.data.mode)&&modes.length)this.setData({mode:modes[0].code});this.syncSelectionIndexes();this.setData({loading:true,error:''});const sourceRead=f.feedSources.beginRead()
  try{const [w,l,i,a,s]=await Promise.all(['/warehouses','/feed-lots','/material-issues','/material-allocations','/material-destination-summary'].map(path=>allItems(f.api,path)));if(!active())return;f.feedSources.save({warehouses:w,lots:l,issues:i,allocations:a,summary:s},sourceRead);this.showSources(false)}
  catch(e){if(this.expired(e,scope,sequence))return;if(!active())return;if(e.reason_code==='NETWORK_ERROR'){this.showSources(true);this.setData({error:'当前离线，使用本账号、本公司的已缓存目录。领料、分料和投喂会依次同步。'})}else{this.setData({warehouses:[],lots:[],issues:[],allocations:[],summary:[],issue:null,allocation:null});f.error(this,e)}}finally{if(active()){this.syncSelectionIndexes();this.setData({loading:false})}}
 },
 mode(e){if(this.data.pendingCommandId){this.setData({error:'这一笔已经保存。请先查看同步结果；另一件实际领退料请点击记录下一次领退料。'});return}this.setData({mode:this.data.modes[Number(e.detail.value)].code,lines:[],targets:[],error:'',success:''});this.updateRecordTimeContext()},input(e){this.setData({[e.currentTarget.dataset.field]:e.detail.value})},
 from(e){this.setData({from:this.data.warehouses[Number(e.detail.value)]});this.updateRecordTimeContext()},to(e){this.setData({to:this.data.warehouses[Number(e.detail.value)]});this.updateRecordTimeContext()},recipient(e){this.setData({recipient_unit:this.data.units[Number(e.detail.value)],recipient_group:null});this.updateRecordTimeContext()},group(e){this.setData({recipient_group:this.data.groups[Number(e.detail.value)],recipient_unit:null});this.updateRecordTimeContext()},
 lot(e){const lot=this.data.lots[Number(e.detail.value)];this.setData({lines:this.data.lines.concat({line_id:f.uuid(),lot_id:lot.lot_id,name:lot.lot_number,quantity_kg:''})})},line(e){this.setData({['lines['+e.currentTarget.dataset.index+'].quantity_kg']:e.detail.value})},remove(e){this.setData({lines:this.data.lines.filter((_,i)=>i!==Number(e.currentTarget.dataset.index))})},
 issue(e){this.setData({issue:this.data.issues[Number(e.detail.value)],allocation:null,targets:[]});this.updateRecordTimeContext()},allocation(e){const allocation=this.data.allocations[Number(e.detail.value)],issue=this.data.issues.find(i=>i.line_id===allocation.source_issue_line_id);this.setData({allocation,issue});this.updateRecordTimeContext()},target(e){const unit=this.data.units[Number(e.detail.value)];this.setData({targets:this.data.targets.concat({unit_id:unit.unit_id,name:unit.name,quantity_kg:''})});this.updateRecordTimeContext()},targetQty(e){this.setData({['targets['+e.currentTarget.dataset.index+'].quantity_kg']:e.detail.value})},removeTarget(e){this.setData({targets:this.data.targets.filter((_,i)=>i!==Number(e.currentTarget.dataset.index))});this.updateRecordTimeContext()},
 syncSelectionIndexes(){
  const d=this.data,index=(rows,key,item)=>item&&item[key]?rows.findIndex(row=>row[key]===item[key]):-1,ref=d.allocation&&d.allocation.allocation_ref
  let allocationIndex=index(d.allocations,'allocation_id',d.allocation)
  if(allocationIndex<0&&ref&&ref.command_id&&Number.isInteger(ref.position)&&ref.position>=0){
   const command=f.queue.list().find(row=>row.id===ref.command_id&&row.path==='/material-allocations'),receipt=command&&((command.result||{}).records||[])[ref.position],recordId=receipt&&receipt.record_id
   allocationIndex=d.allocations.findIndex(row=>!!(recordId&&row.allocation_id===recordId)||!!(row.allocation_ref&&row.allocation_ref.command_id===ref.command_id&&row.allocation_ref.position===ref.position))
  }
  this.setData({modeIndex:d.modes.findIndex(row=>row.code===d.mode),fromIndex:index(d.warehouses,'warehouse_id',d.from),toIndex:index(d.warehouses,'warehouse_id',d.to),groupIndex:index(d.groups,'group_id',d.recipient_group),recipientIndex:index(d.units,'unit_id',d.recipient_unit),issueIndex:index(d.issues,'line_id',d.issue),allocationIndex})
 },
 recordTimeChange(e){if(this.data.saving||this.data.pendingCommandId||!this.data.modes.length||e.detail.value===this.data.occurred_at)return;this.input({currentTarget:{dataset:{field:'occurred_at'}},detail:{value:e.detail.value}})},
 updateRecordTimeContext(){
  const d=this.data,ids=new Set(),boot=f.session.load('bootstrap',{}),directory=f.session.load('directory',{})
  let unresolved=false
  const add=(item,warehouse=false)=>{if(!item)return;if(item.station_id)ids.add(item.station_id);else if(!warehouse||item.warehouse_type!=='COMPANY')unresolved=true}
  const lookup=(id,catalog,key,warehouse=false)=>{if(!id)return;const item=(catalog||[]).find(x=>x[key]===id);if(item)add(item,warehouse);else unresolved=true}
  if(d.mode==='PURCHASE')add(d.to,true)
  if(d.mode==='TRANSFER'){add(d.from,true);add(d.to,true)}
  if(d.mode==='ISSUE'){add(d.from,true);add(d.recipient_unit);add(d.recipient_group)}
  if(d.mode==='ALLOCATE'||d.mode==='RETURN'){
   if(d.issue){lookup(d.issue.from_warehouse_id,d.warehouses,'warehouse_id',true);lookup(d.issue.recipient_unit_id,d.units,'unit_id');lookup(d.issue.recipient_group_id,d.groups,'group_id')}
   if(d.mode==='RETURN'){add(d.to,true);if(d.allocation)lookup(d.allocation.to_unit_id,d.units,'unit_id')}
   else(d.targets||[]).forEach(x=>lookup(x.unit_id,d.units,'unit_id'))
  }
  const id=unresolved?'UNKNOWN':ids.size===1?[...ids][0]:null
  this.setData({recordTimeZone:zoneForStation(id,boot),recordTimeStationName:id&&([...(boot.stations||[]),...(directory.stations||[])].find(x=>x.station_id===id)||{}).name||''});this.syncSelectionIndexes()
 },
 showPending(item){const p=item.payload||{},mode=p.document_type||(item.path==='/material-allocations'?'ALLOCATE':''),lines=p.lines||p.allocations||[],parts=lines.map((x,index)=>(lines.length>1?'明细'+(index+1)+'：':'本次数量 ')+x.quantity_kg+' 公斤'),review=(item.result||{}).review_status,success=item.state==='SYNCED'?(review==='EXEMPT'?'已记录，免复核':review==='VERIFIED'?'已记录，已复核':review==='PENDING'||review==='REQUIRED'?'已记录，待事后复核':'已记录并生效，复核状态以同步结果为准'):'';this.setData({pendingCommandId:item.id,pendingState:f.queue.states[item.state],pendingQueueState:item.state,pendingOperationName:(MODES.find(x=>x.code===mode)||{}).name||'本次领退料／分料',pendingQuantityText:parts.join('；'),success})},
 async submit(){if(this.data.saving)return;if(this.data.pendingCommandId){this.setData({error:'这一笔已经保存，请在同步页查看结果或重试，不要重复登记。'});return}const scope=f.session.snapshot(),active=()=>scope.generation===f.session.snapshot().generation;this.submitGeneration=scope.generation;this.setData({saving:true,error:'',success:''});try{const d=this.data;f.requireAction(INVENTORY_PERMISSIONS[d.mode]);const base={occurred_at:recordTime.advanced(d.occurred_at),note:d.note};let path='/inventory/documents',payload,sourceBindings=[]
 if(d.mode==='ALLOCATE'){if(!d.issue||!d.issue.recipient_group_id)throw new Error('请选择原组领料行');if(!d.targets.length)throw new Error('添加实际分到的各塘及数量');payload={...base,issue_line_id:d.issue.line_id,source_binding_revision_id:d.issue.revision_id,allocations:d.targets.map(x=>({unit_id:x.unit_id,quantity_kg:quantity(x.quantity_kg,'分配公斤')}))};sourceBindings=bindingsForIssue(d.issue,'issue_line_id','source_binding_revision_id');path='/material-allocations'}
 else if(d.mode==='RETURN'){if(!d.issue||!d.to)throw new Error('请明确原领料来源和退回仓库');payload={...base,document_type:'RETURN',lines:[{line_id:f.uuid(),lot_id:d.issue.lot_id,quantity_kg:quantity(d.return_kg,'退料公斤'),to_warehouse_id:d.to.warehouse_id,return_issue_line_id:d.issue.line_id,return_issue_revision_id:d.issue.revision_id,...(d.allocation?{return_allocation_id:d.allocation.allocation_id,return_allocation_revision_id:d.allocation.revision_id}:{})}]};sourceBindings=bindingsForIssue(d.issue,'lines.0.return_issue_line_id','lines.0.return_issue_revision_id').concat(bindingsForAllocation(d.allocation,'lines.0.return_allocation_id','lines.0.return_allocation_revision_id'))}
 else {if(!d.lines.length)throw new Error('至少添加一个饲料批号');if(d.mode!=='PURCHASE'&&!d.from)throw new Error('请选择来源仓库');if(d.mode!=='ISSUE'&&!d.to)throw new Error('请选择目标仓库');if(d.mode==='ISSUE'&&!d.recipient_unit&&!d.recipient_group)throw new Error('请选择领到管理组还是直接领到塘');payload={...base,document_type:d.mode,lines:d.lines.map(x=>({line_id:x.line_id||f.uuid(),lot_id:x.lot_id,quantity_kg:quantity(x.quantity_kg,'本次公斤'),...(d.mode==='PURCHASE'||d.mode==='TRANSFER'?{to_warehouse_id:d.to.warehouse_id}:{}),...(d.mode==='ISSUE'||d.mode==='TRANSFER'?{from_warehouse_id:d.from.warehouse_id}:{}),...(d.mode==='ISSUE'?(d.recipient_unit?{recipient_unit_id:d.recipient_unit.unit_id}:{recipient_group_id:d.recipient_group.group_id}):{})}))}}
 const item=f.queue.add({path,payload,sourceBindings});f.session.save('inventory-command',item.id);this.showPending(item);await f.queue.synchronize();if(!active())return;const r=f.queue.list().find(x=>x.id===item.id);this.showPending(r);this.setData({lines:[],targets:[],return_kg:''});await this.reload()
 }catch(e){if(active())f.error(this,e)}finally{if(active())this.setData({saving:false})}},async nextRecord(){if(this.data.saving)return;f.session.save('inventory-command',null);this.setData({pendingCommandId:null,pendingState:'',pendingQueueState:'',pendingOperationName:'',pendingQuantityText:'',from:null,to:null,recipient_unit:null,recipient_group:null,issue:null,allocation:null,lines:[],targets:[],return_kg:'',note:'',occurred_at:new Date().toISOString(),error:'',success:''});await this.reload()},
 forwardFeeding(scope=f.session.snapshot()){
  const current=f.session.snapshot();if(current.generation!==scope.generation||current.userId!==scope.userId||current.organizationId!==scope.organizationId)return
  const inventory=row=>['/inventory/documents','/material-allocations'].includes(row.path)&&row.state!=='SYNCED',rows=f.queue.list(),previous=f.session.load('inventory-command',null),pending=rows.find(row=>row.id===previous&&inventory(row))||rows.slice().reverse().find(inventory)
  const url=pending?'/pages/sync/index':f.selectedUnit()?'/pages/daily/index?type=FEED':'/pages/daily/context/index',key=[scope.userId,scope.organizationId,scope.generation,url].join(':')
  if(this.feedingNavigation===key)return
  this.feedingNavigation=key;if(pending)this.showPending(pending)
  if(url==='/pages/daily/context/index'||typeof wx.redirectTo!=='function')f.route(url)
  else wx.redirectTo({url,fail:()=>{if(f.session.snapshot().generation===scope.generation){this.feedingNavigation=null;f.error(this,new Error('入口未打开，请重试'))}}})
 },
 feed(){try{f.requireAction('production.feed');if(onlyFeeding(f.permissions()))this.forwardFeeding();else f.route('/pages/daily/index?type=FEED')}catch(e){f.error(this,e)}},sync(){f.route('/pages/sync/index')}
})
