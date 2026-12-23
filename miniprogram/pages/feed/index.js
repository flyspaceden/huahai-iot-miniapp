const {displayError}=require('../../services/labels')
const f=require('../../services/farm')
const {quantity}=require('../../services/production')
const recordTime=require('../../services/record-time')
const {zoneForStation}=require('../history/display')
const {INVENTORY_PERMISSIONS}=require('../../services/permissions')
const {allocationReceiptView}=require('../../services/inventory-receipt-view')
const {bindingsForIssue,bindingsForAllocation,allItems,readOperationOptions}=require('../../services/feed-sources')
const {createList,listEvents,listQuery,blank,compare,chinaDay}=require('../../services/list-view')
const TABS=[{value:'form',label:'领料与分料'},{value:'where',label:'领用去向'}]
// 没网时能看到的领用去向：只留最近这么多条
const WHERE_CACHE=50
// 选来源、选批号时最近的在前；本机刚记的还没有服务器时间，排最前
const recent=rows=>rows.map((row,index)=>({row,index,at:row.pending||!row.occurred_at?Infinity:Date.parse(row.occurred_at)})).sort((a,b)=>a.at===b.at?b.index-a.index:b.at-a.at).map(item=>item.row)
const FUTURE_FIELDS=['occurred_at','note','from','to','recipient_unit','recipient_group','lines','targets','issue','allocation','selectedSource','return_kg']
const futureKey=mode=>'inventory-future-draft:v1:'+mode
const actorKey=scope=>JSON.stringify([scope.userId,scope.organizationId])
const sameScope=scope=>{const current=f.session.snapshot();return scope.generation===current.generation&&actorKey(scope)===actorKey(current)}
const futureFields=data=>JSON.parse(JSON.stringify(Object.fromEntries(FUTURE_FIELDS.map(key=>[key,data[key]]))))
const MODES=[{code:'ISSUE',name:'领料'},{code:'ALLOCATE',name:'分给各塘'},{code:'RETURN',name:'退料'},{code:'PURCHASE',name:'采购入库'},{code:'TRANSFER',name:'仓库调拨'}]
const onlyFeeding=permissions=>permissions['production.feed']&&!permissions['inventory.read']&&!Object.values(INVENTORY_PERMISSIONS).some(code=>permissions[code])
const lotLabel=row=>[row.brand,row.feed_name,'批号 '+row.lot_number].filter(Boolean).join(' / ')
const sourceLabel=row=>{const time=recordTime.inspect(row.occurred_at,row.business_timezone||'UNKNOWN');return [row.station_name,lotLabel(row),row.source_kind==='ALLOCATION'?'分到塘':'原领料',row.source_quantity_kg+' 公斤',row.recipient_unit_name||row.recipient_group_name,time.date&&time.time?time.date+' '+time.time:row.occurred_at,row.pending?'本机待同步':''].filter(Boolean).join(' / ')}
// 目录是按编号给的，等于没有顺序：塘、管理组按名字，批号大的（一般是新进的）在前
const byName=rows=>rows.slice().sort((a,b)=>compare(a.label||a.name,b.label||b.name)),byLot=rows=>rows.slice().sort((a,b)=>compare(a.lot_number,b.lot_number,true))
const dayText=row=>{const at=Date.parse(row.occurred_at);return at?chinaDay(at):''}
const inventoryCommand=row=>['/inventory/documents','/material-allocations'].includes(row.path)
function continuations(queued){const ids=new Set(queued.filter(row=>inventoryCommand(row)&&row.state!=='SYNCED').map(row=>row.id)),saved=f.session.load('inventory-continued-after:v1',[]);return Array.isArray(saved)?saved.filter(id=>ids.has(id)):[]}
function summaryViews(rows,boot,directory,sources,previous){
 const units=new Map([...(directory.units||[]),...(boot.units||[])].map(x=>[x.unit_id,x])),groups=new Map([...(directory.groups||[]),...(boot.groups||[])].map(x=>[x.group_id,x])),open=new Set(previous.filter(x=>x.details_open).map(x=>x.issue_line_id)),openUnits=new Set(previous.filter(x=>x.units_open).map(x=>x.issue_line_id))
 const labels={...boot,feed_lots:[...(sources.lots||[]),...(boot.feed_lots||[])]}
 return rows.map(row=>{const issue=sources.issues.find(x=>x.line_id===row.issue_line_id),unit=units.get(row.unit_id),group=groups.get(row.group_id),recipient=row.unit_id?(unit&&unit.name)||row.unit_name||'生产单元 编号末8位 '+row.unit_id.slice(-8):row.group_id?(group&&group.name)||row.group_name||'管理组 编号末8位 '+row.group_id.slice(-8):'未提供领用去向';const unitSummaries=(row.units||[]).map(value=>({...value,negative_unused:Number(value.unused_kg)<0,display_name:(units.get(value.unit_id)||{}).name||value.unit_name||'塘口 编号末8位 '+value.unit_id.slice(-8)}));return {...row,day:dayText(row),display_recipient:recipient,display_feed_label:f.labels.feedLabel({lot_id:row.lot_id||(issue&&issue.lot_id)},labels),show_unallocated:row.unallocated_kg!==null&&row.unallocated_kg!==undefined,details_open:open.has(row.issue_line_id),unit_summaries:unitSummaries,show_unit_summaries:unitSummaries.length>1||!!row.group_id&&unitSummaries.length>0,units_open:openUnits.has(row.issue_line_id)}})
}
Page({
 ...listEvents,
 data:{tab:'form',tabs:{visible:false,tabs:[]},where:blank(),withheld:0,unitWord:'塘',futureDraftNotice:'',futureDraftBlocked:false,narrowOptions:false,operationReady:false,operationSources:[],selectedSource:null,sourceIndex:-1,modeIndex:-1,fromIndex:-1,toIndex:-1,groupIndex:-1,recipientIndex:-1,issueIndex:-1,allocationIndex:-1,mode:'ISSUE',warehouses:[],fromWarehouses:[],toWarehouses:[],lots:[],issues:[],allocations:[],units:[],groups:[],from:null,to:null,recipient_unit:null,recipient_group:null,lines:[],targets:[],issue:null,allocation:null,return_kg:'',occurred_at:new Date().toISOString(),recordTimeZone:'',recordTimeStationName:'',note:'',error:'',success:'',offline:false,loading:false,saving:false,pendingCommandId:null,pendingState:'',pendingQueueState:'',pendingOperationName:'',pendingQuantityText:'',modes:MODES},
 onShow(){this.pageSequence=(this.pageSequence||0)+1;this.hidden=false;this.setData({saving:false});const scope=f.session.snapshot();if(this.futureInputScope&&actorKey(scope)!==this.futureInputScope){this.futureDraftRecord=null;this.futureDraftWritePending=null;this.futureDraftReadFailed=false;this.futureInputScope=actorKey(scope);this.setData({mode:'ISSUE',occurred_at:new Date().toISOString(),note:'',from:null,to:null,recipient_unit:null,recipient_group:null,lines:[],targets:[],issue:null,allocation:null,selectedSource:null,return_kg:'',futureDraftNotice:'',futureDraftBlocked:false})}return this.reload()},
 onHide(){this.pageSequence=(this.pageSequence||0)+1;this.hidden=true;this.futureRestoreSequence=(this.futureRestoreSequence||0)+1;this.feedingNavigation=null;const scope=f.session.snapshot();if(this.futureDraftRecord&&!this.data.pendingCommandId)try{this.saveFutureDraft()}catch(error){if(sameScope(scope))this.setData({futureDraftNotice:displayError(error),futureDraftBlocked:true})}},
 onUnload(){this.onHide();this.dropWhere()},
 onReachBottom(){if(this.data.tab==='where'&&this.where)return this.where.more()},
 // 填单和看去向分两个标签；切换只换看的内容，填写中的不动
 showTab(tab){
  const both=this.data.modes.length>0&&!!f.permissions()['inventory.read'],next=both?tab:f.permissions()['inventory.read']?'where':'form'
  this.setData({tab:next,tabs:{visible:false,tabs:both?[{key:'tab',value:next,options:TABS}]:[]}})
 },
 switchTab(e){this.showTab(e.detail.values.tab);if(this.data.tab==='where')return this.readWhere()},
 dropWhere(){if(this.where)this.where.stop();this.where=null;this.setData({where:blank(),withheld:0})},
 // 塘名、批号要等本页目录读到才写得出来，正在读就先等着，readFeed 完了会再来
 readWhere(){
  if(!f.permissions()['inventory.read']){this.dropWhere();return}
  const scope=f.session.snapshot(),key=actorKey(scope)
  if(!this.where||this.whereKey!==key){this.dropWhere();this.whereKey=key;this.where=this.createWhere()}
  const boot=f.session.load('bootstrap',{}),directory=f.session.load('directory',{}),options=(kind,id)=>(boot[kind]||directory[kind]||[]).map(row=>({value:row[id],label:row.name||'未命名'})).sort((a,b)=>compare(a.label,b.label))
  this.whereScope=scope;this.setData({unitWord:f.words().unit})
  if(this.data.loading){this.where.wait();return}
  this.where.options('unit_id',options('units','unit_id'));this.where.options('group_id',options('groups','group_id'))
  return this.where.refresh()
 },
 createWhere(){
  // 牵涉看不到的塘的领料后端不给，只报有几条：页码按“后端数到哪”记，总数把它们减掉
  let next=0,withheld=0,ticket=0,kept=[]
  const load=async query=>{
   const scope=f.session.snapshot(),mine=++ticket,current=()=>mine===ticket&&sameScope(scope),usual=!Object.keys(query.values).length&&query.sort==='-occurred_at',plain=usual&&!query.offset
   let at=query.offset?next:0,hidden=query.offset?withheld:0,rows=[],total=0
   try{do{const page=await f.api.get('/material-destination-summary?'+listQuery({...query,offset:at}));rows=page.items;hidden+=page.withheld||0;total=page.total;at+=rows.length+(page.withheld||0);if(!rows.length&&!page.withheld)break}while(!rows.length&&at<total)}
   catch(error){
    if(error.reason_code!=='NETWORK_ERROR'||!plain||!current()||this.where.rows.length)throw error
    const saved=f.feedSources.directory().summary.slice(0,WHERE_CACHE);if(!saved.length)throw error
    return {items:this.whereRows(saved)}
   }
   if(!current())return {items:[]}
   next=at;withheld=hidden;if(this.data.withheld!==hidden)this.setData({withheld:hidden})
   // 没网时能看的就是已经翻过的这些
   if(usual&&(plain||kept.length<WHERE_CACHE))try{kept=(plain?[]:kept).concat(rows).slice(0,WHERE_CACHE);f.feedSources.save({summary:kept})}catch(_){/* 存不下只影响没网时看 */}
   return {items:this.whereRows(rows),total:Number.isInteger(total)?total-hidden:undefined}
  }
  return createList(this,'where',{
   name:'领用去向',unit:'条',batch:10,id:'issue_line_id',scope:()=>actorKey(f.session.snapshot()),load,errorText:displayError,
   filters:[{key:'unused',label:'剩余',options:[{value:'yes',label:'还有剩'},{value:'over',label:'用超了'}]},{key:'unit_id',label:'直接领到的'+f.words().unit},{key:'group_id',label:'领到的管理组'},{key:'time',label:'领料时间',kind:'time'}],
   sorts:[{key:'-occurred_at',label:'最近领的在前'},{key:'-unused_kg',label:'剩得多的在前'}],
   view:({units,...row})=>row,
   onError:error=>this.expired(error,this.whereScope,this.sequence),
  })
 },
 whereRows(rows){return summaryViews(rows,f.session.load('bootstrap',{}),f.session.load('directory',{}),f.feedSources.directory(),this.where?this.where.rows:[])},
 saveFutureDraft(){
  const scope=f.session.snapshot(),mode=this.data.mode,sequence=this.pageSequence,key=futureKey(mode),loaded=this.futureDraftRecord,pending=this.futureDraftWritePending,current=()=>sameScope(scope)&&sequence===this.pageSequence&&mode===this.data.mode
  if(!scope.userId||!scope.organizationId||!f.permissions()[INVENTORY_PERMISSIONS[mode]]||loaded&&actorKey(loaded)!==actorKey(scope))throw Error('身份或操作权限已变化，原输入未覆盖。')
  let old;try{old=f.session.load(key,null)}catch(_){if(current())this.futureDraftReadFailed=true;throw Error('本机草稿暂不可读取，当前输入保留，请重新读取后再提交。')}
  if(!current())return
  const retry=pending&&loaded&&pending.record.id===loaded.id&&pending.record.mode===mode&&actorKey(pending.record)===actorKey(scope)
  const expected=old?loaded&&old.id===loaded.id||retry&&old.id===pending.previousId:!loaded||retry&&pending.previousId===null
  if(!expected)throw Error('其他页面已处理或更新这份草稿，当前输入未覆盖。')
  const fields=futureFields(this.data)
  if(!retry&&old&&JSON.stringify(old.fields)===JSON.stringify(fields)){this.futureDraftRecord=old;return}
  const record={kind:'future-inventory-input-v1',id:retry?loaded.id:f.uuid(),userId:scope.userId,organizationId:scope.organizationId,mode,fields}
  // 写入异常不代表没有落盘；先保留同一候选身份，核对前不能退回普通新单。
  this.futureDraftRecord=record;this.futureDraftWritePending={record,previousId:old?old.id:null};this.futureInputScope=actorKey(scope)
  if(!loaded)this.futureRecoveryVerified=!!this.futureCatalogConfirmed&&!!f.feedSources.operationOptions(mode)
  try{f.session.save(key,record)}catch(_){
   if(!current())return
   let saved;try{saved=f.session.load(key,null)}catch(_){this.futureDraftReadFailed=true;throw Error('草稿写入结果尚未核对，当前输入保留，请重新读取后再提交。')}
   if(!current())return
   if(!saved||saved.id!==record.id||JSON.stringify(saved.fields)!==JSON.stringify(record.fields))throw Error(saved&&saved.id!==(old&&old.id)?'其他页面已更新草稿，当前输入未覆盖，请重新进入核对。':'本机未能保存草稿，当前输入仍保留，请勿退出。')
   this.futureDraftReadFailed=false;this.setData({futureDraftNotice:'原输入已保存在本机，请更正实际发生时间；尚未加入待同步。',futureDraftBlocked:false});return
  }
  if(!current())return
  this.futureDraftWritePending=null;this.futureDraftReadFailed=false;this.setData({futureDraftNotice:'原输入已保存在本机，请更正实际发生时间；尚未加入待同步。',futureDraftBlocked:false})
 },
 checkFutureDraft(){
  const record=this.futureDraftRecord,scope=f.session.snapshot();if(this.futureDraftWritePending)throw Error('草稿写入结果尚未核对，当前输入保留，请重新读取后再提交。');if(!record)return
  const current=f.session.load(futureKey(record.mode),null)
  if(actorKey(record)!==actorKey(scope)||record.mode!==this.data.mode||!current||current.id!==record.id)throw Error('这份草稿已在其他页面处理或更新，请重新进入核对；当前输入保留。')
  if(!this.futureCatalogConfirmed||!this.futureRecoveryVerified)throw Error('原草稿已保留，当前操作目录尚未在线确认，请重新读取。')
  this.validateOperationOptions.call({data:{...this.data,loading:false,operationReady:true}})
 },
 async restoreFutureDraft(forSubmit=false){
  if(this.data.pendingCommandId||this.data.saving&&!forSubmit)return
  const scope=f.session.snapshot(),mode=this.data.mode;if(!scope.userId||!scope.organizationId)return;let record;try{record=f.session.load(futureKey(mode),null);this.futureDraftReadFailed=false}catch(_){this.futureDraftReadFailed=true;this.setData({futureDraftNotice:'本机草稿暂不可读取，当前输入保留，请重新读取后再提交。',futureDraftBlocked:true});return}
  if(!record||record.kind!=='future-inventory-input-v1'||!record.id||actorKey(record)!==actorKey(scope)||record.mode!==mode||!record.fields||typeof record.fields!=='object')return
  if(!f.permissions()[INVENTORY_PERMISSIONS[mode]]){this.futureDraftRecord=null;this.setData({occurred_at:new Date().toISOString(),note:'',from:null,to:null,recipient_unit:null,recipient_group:null,lines:[],targets:[],issue:null,allocation:null,selectedSource:null,return_kg:'',futureDraftNotice:'原草稿已保留，当前没有此项操作权限。',futureDraftBlocked:true});return}
  const queued=f.queue.list().find(row=>row.id===record.id&&inventoryCommand(row));if(queued){this.showPending(queued);this.futureDraftRecord=record;try{this.clearFutureDraft(record)}catch(_){this.setData({futureDraftNotice:'该笔已进入同步记录，草稿尚未清理，请勿重复登记。'})}return}
  if(this.futureDraftRecord&&this.futureDraftRecord.mode===mode&&this.futureDraftRecord.id!==record.id){this.setData({futureDraftNotice:'其他页面已有新草稿，当前输入未覆盖，请重新进入核对。',futureDraftBlocked:true});return}
  this.futureRecoveryVerified=false;const sequence=this.futureRestoreSequence=(this.futureRestoreSequence||0)+1,pageSequence=this.pageSequence,active=()=>sequence===this.futureRestoreSequence&&pageSequence===this.pageSequence&&!this.hidden&&sameScope(scope)&&this.data.mode===mode
  if(!this.futureDraftRecord||this.futureDraftRecord.mode!==mode){this.setData(Object.fromEntries(FUTURE_FIELDS.filter(key=>Object.prototype.hasOwnProperty.call(record.fields,key)).map(key=>[key,record.fields[key]])));this.futureDraftRecord=record;this.futureInputScope=actorKey(scope);this.syncSelectionIndexes();this.updateRecordTimeContext()}
  try{
   if(!this.futureCatalogConfirmed)throw Error('操作目录尚未在线确认')
   if(!this.data.narrowOptions){const read=f.feedSources.beginOperation(mode),catalog=await readOperationOptions(f.api,mode);if(!active())return;if(!f.permissions()[INVENTORY_PERMISSIONS[mode]]||!f.feedSources.saveOperation(mode,catalog,read))throw Error('操作权限或目录已变化')}
   if(!active())return;this.futureRecoveryVerified=true;this.checkFutureDraft();this.setData({futureDraftNotice:'已恢复原输入，请更正时间并核对来源后保存；尚未加入待同步。',futureDraftBlocked:false})
  }catch(error){if(active())this.setData({futureDraftNotice:'原草稿已保留：'+displayError(error)+'；请重新读取或选择来源。',futureDraftBlocked:true})}
 },
 clearFutureDraft(record){if(!record||actorKey(record)!==actorKey(f.session.snapshot()))return;const key=futureKey(record.mode),current=f.session.load(key,null);if(current&&current.id===record.id)f.session.save(key,null);if(this.futureDraftRecord&&this.futureDraftRecord.id===record.id)this.futureDraftRecord=null;this.setData({futureDraftNotice:'',futureDraftBlocked:false})},
 expired(error,scope,sequence){if(sequence!==this.sequence||error.status!==401||!f.sessionExpired(error,scope))return false;this.sequence++;this.dropWhere();this.setData({tab:'form',tabs:{visible:false,tabs:[]},session:{},permissions:{},warehouses:[],lots:[],issues:[],allocations:[],units:[],groups:[],modes:[],loading:false,saving:false,recordTimeStationName:'',error:displayError(error)});return true},
 showSources(offline){this.futureCatalogConfirmed=!offline;const boot=f.session.load('bootstrap',{}),d=f.session.load('directory',{units:[],groups:[]}),sources=f.feedSources.directory(),labels={...boot,feed_lots:[...sources.lots,...(boot.feed_lots||[])]},units=byName(Array.isArray(boot.units)?boot.units:d.units||[]),groups=byName(Array.isArray(boot.groups)?boot.groups:d.groups||[]),target=x=>((x.to_unit_id||x.recipient_unit_id)?units.find(u=>u.unit_id===(x.to_unit_id||x.recipient_unit_id)):groups.find(g=>g.group_id===x.recipient_group_id))||{},label=x=>({...x,label:f.labels.feedLabel(x,labels)+(x.pending?' · 本机待同步':'')}),source=x=>{const row=label(x);return {...row,label:[row.label,dayText(x),target(x).name,x.quantity_kg?x.quantity_kg+' 公斤':''].filter(Boolean).join(' / ')}};this.setData({warehouses:sources.warehouses,lots:byLot(sources.lots).map(label),issues:recent(sources.issues).map(source),allocations:recent(sources.allocations).map(source),units,groups,offline});this.updateRecordTimeContext()},
 toggleRow(e,key){const row=this.where&&this.where.rows.find(x=>x.issue_line_id===e.currentTarget.dataset.id);if(row)this.where.patch(row.issue_line_id,{[key]:!row[key]})},
 toggleSummary(e){this.toggleRow(e,'details_open')},
 toggleUnits(e){if(f.permissions()['inventory.read'])this.toggleRow(e,'units_open')},
 showOperationOptions(catalog,offline=false){
  this.futureCatalogConfirmed=!offline
  const d=this.data,label=row=>({...row,label:[row.station_name,row.group_name,row.name].filter(Boolean).join(' / ')}),sources=recent(catalog.sources).map(row=>({...row,label:sourceLabel(row)})),fromWarehouses=catalog.warehouses.filter(row=>d.mode!=='ISSUE'||row.warehouse_type==='BASE'),from=fromWarehouses.find(row=>d.from&&row.warehouse_id===d.from.warehouse_id),toWarehouses=catalog.warehouses.filter(row=>d.mode!=='TRANSFER'||from&&row.warehouse_id!==from.warehouse_id&&row.warehouse_type!==from.warehouse_type)
  const groups=catalog.groups.filter(row=>d.mode!=='ISSUE'||from&&row.station_id===from.station_id),units=catalog.units.filter(row=>d.mode==='ALLOCATE'?d.selectedSource&&row.station_id===d.selectedSource.station_id:d.mode!=='ISSUE'||from&&row.station_id===from.station_id)
  this.setData({warehouses:catalog.warehouses,fromWarehouses,toWarehouses,lots:byLot(catalog.lots).map(row=>({...row,label:lotLabel(row)})),groups:byName(groups.map(label)),units:byName(units.map(label)),operationSources:sources,issues:[],allocations:[],offline,operationReady:true});this.updateRecordTimeContext()
 },
 async loadOperationOptions(){
  const scope=f.session.snapshot(),mode=this.data.mode,sequence=(this.operationSequence||0)+1;this.operationSequence=sequence
  const read=f.feedSources.beginOperation(mode),active=()=>sequence===this.operationSequence&&scope.generation===f.session.snapshot().generation&&this.data.mode===mode&&this.data.narrowOptions
  this.setData({loading:true,error:'',operationReady:false,warehouses:[],fromWarehouses:[],toWarehouses:[],lots:[],groups:[],units:[],operationSources:[]})
  try{const result=await readOperationOptions(f.api,mode);if(!active())return;if(!f.permissions()[INVENTORY_PERMISSIONS[mode]]||!f.feedSources.saveOperation(mode,result,read))throw Error('操作选项已有更新，请重新读取；原输入仍保留。');this.showOperationOptions(f.feedSources.operationOptions(mode))}
  catch(error){const now=f.session.snapshot(),denied=[403,404].includes(error.status)||error.reason_code==='CURSOR_INVALID';if(denied&&scope.generation===now.generation&&scope.userId===now.userId&&scope.organizationId===now.organizationId)f.feedSources.saveOperation(mode,null,read,true);if(this.expired(error,scope,this.sequence)||!active())return;if(error.reason_code==='NETWORK_ERROR'&&mode==='ALLOCATE'&&f.permissions()['inventory.read'])try{f.feedSources.fullAllocationFallback(read)}catch(cacheError){f.error(this,cacheError);return};const cached=error.reason_code==='NETWORK_ERROR'&&!f.feedSources.operationBlocked(mode)&&f.feedSources.operationOptions(mode);if(cached){this.showOperationOptions(cached,true);this.setData({error:cached.local_incomplete?'部分离线资料不完整，仅显示可核对的来源；请联网刷新。':'当前离线，使用本账号已缓存的必要选项。'})}else{this.setData({operationReady:false,warehouses:[],lots:[],groups:[],units:[],operationSources:[],...(denied?{permissions:f.permissions(),modes:MODES.filter(row=>f.permissions()[INVENTORY_PERMISSIONS[row.code]])}:{})});f.error(this,error)}}
  finally{if(active()){this.syncSelectionIndexes();this.setData({loading:false})}}
 },
 async reload(){const scope=f.session.snapshot(),sequence=this.pageSequence;await this.readFeed();if(this.hidden||sequence!==this.pageSequence||!sameScope(scope))return;await this.restoreFutureDraft();if(this.data.tab==='where'&&!this.hidden&&sameScope(scope))await this.readWhere()},
 async readFeed(){
  this.futureCatalogConfirmed=false
  if(!f.requireCompany(this))return
  const scope=f.session.snapshot(),sequence=(this.sequence||0)+1;this.sequence=sequence
  if(this.submitGeneration!==undefined&&this.submitGeneration!==scope.generation)this.setData({saving:false})
  if(onlyFeeding(f.permissions())){this.setData({modes:[],warehouses:[],lots:[],issues:[],allocations:[],loading:false,error:''});this.showTab('form');this.forwardFeeding(scope);return}
  const pendingId=f.session.load('inventory-command',null),queued=f.queue.list(),continued=continuations(queued),pending=queued.find(x=>x.id===pendingId&&inventoryCommand(x))||queued.slice().reverse().find(row=>inventoryCommand(row)&&row.state!=='SYNCED'&&!continued.includes(row.id));if(pending)this.showPending(pending);else this.setData({pendingCommandId:null,pendingState:'',pendingQueueState:'',pendingOperationName:'',pendingQuantityText:''})
  const active=()=>sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  const modes=MODES.filter(x=>f.permissions()[INVENTORY_PERMISSIONS[x.code]]),mode=modes.some(x=>x.code===this.data.mode)?this.data.mode:modes.length?modes[0].code:this.data.mode,narrowOptions=!f.permissions()['inventory.read']||mode==='ALLOCATE';this.setData({modes,mode,narrowOptions});this.showTab(this.data.tab);if(this.where&&(this.whereKey!==actorKey(scope)||!f.permissions()['inventory.read']))this.dropWhere();this.syncSelectionIndexes();if(narrowOptions){if(modes.length)await this.loadOperationOptions();else this.setData({loading:false,operationReady:false,warehouses:[],lots:[],issues:[],allocations:[],operationSources:[],units:[],groups:[]});return}this.operationSequence=(this.operationSequence||0)+1;this.setData({loading:true,error:''});const sourceRead=f.feedSources.beginRead()
  try{const [w,l,i,a]=await Promise.all(['/warehouses','/feed-lots','/material-issues','/material-allocations'].map(path=>allItems(f.api,path)));if(!active())return;if(!f.permissions()['inventory.read'])return this.reload();f.feedSources.save({warehouses:w,lots:l,issues:i,allocations:a},sourceRead);this.showSources(false)}
  catch(e){if(this.expired(e,scope,sequence))return;if(!active())return;if(e.reason_code==='NETWORK_ERROR'){if(!f.permissions()['inventory.read'])return this.reload();this.showSources(true);this.setData({error:'当前离线，使用本账号、本公司的已缓存目录。领料、分料和投喂会依次同步。'})}else{this.dropWhere();this.setData({warehouses:[],lots:[],issues:[],allocations:[],issue:null,allocation:null,...([403,404].includes(e.status)?{permissions:f.permissions(),modes:MODES.filter(row=>f.permissions()[INVENTORY_PERMISSIONS[row.code]])}:{})});f.error(this,e)}}finally{if(active()){this.syncSelectionIndexes();this.setData({loading:false})}}
 },
 mode(e){if(this.data.pendingCommandId){this.setData({error:'这一笔已经保存。请先查看同步结果；另一件实际领退料请点击记录下一次领退料。'});return}if(this.data.loading||this.data.saving)return;const index=Number(e.detail.value),mode=Number.isInteger(index)&&this.data.modes[index];if(!mode)return;if(this.futureDraftRecord)try{this.saveFutureDraft()}catch(error){this.setData({futureDraftNotice:displayError(error)});return}this.futureDraftRecord=null;this.futureDraftWritePending=null;this.setData({futureDraftNotice:'',futureDraftBlocked:false});const previous=this.data.narrowOptions,narrowOptions=!f.permissions()['inventory.read']||mode.code==='ALLOCATE';this.setData({mode:mode.code,narrowOptions,lines:[],targets:[],error:'',success:'',...(previous||narrowOptions?{from:null,to:null,recipient_unit:null,recipient_group:null,selectedSource:null,issue:null,allocation:null}:{} )});this.updateRecordTimeContext();if(narrowOptions)return this.loadOperationOptions().then(()=>this.restoreFutureDraft()).then(()=>this.data.tab==='where'?this.readWhere():undefined);if(previous)return this.reload();return this.restoreFutureDraft()},input(e){this.setData({[e.currentTarget.dataset.field]:e.detail.value})},
 operationSource(e){if(this.data.loading||this.data.saving||this.data.pendingCommandId||!this.data.operationReady)return;const index=Number(e.detail.value),source=Number.isInteger(index)&&this.data.operationSources[index];if(!source)return;const catalog=f.feedSources.operationOptions(this.data.mode);if(!catalog)return;const issue={line_id:source.issue_line_id,revision_id:source.source_binding_revision_id,lot_id:source.lot_id,recipient_unit_id:source.source_kind==='ISSUE'?source.recipient_unit_id:null,recipient_group_id:source.recipient_group_id,from_warehouse_id:source.from_warehouse_id,source_ref:source.source_ref},allocation=source.source_kind==='ALLOCATION'?{allocation_id:source.allocation_id,revision_id:source.allocation_revision_id,to_unit_id:source.recipient_unit_id,allocation_ref:source.allocation_ref}:null;this.setData({selectedSource:source,sourceIndex:index,issue,allocation,targets:[],...(this.data.mode==='RETURN'?{to:catalog.warehouses.find(row=>row.warehouse_id===source.from_warehouse_id)||null}:{})});this.showOperationOptions(catalog,this.data.offline)},
 optionAt(rows,e){if(this.data.loading||this.data.saving||this.data.pendingCommandId)return null;const index=Number(e.detail.value);return Number.isInteger(index)&&index>=0?rows[index]||null:null},
 from(e){const d=this.data,row=this.optionAt(d.narrowOptions?d.fromWarehouses:d.warehouses,e);if(!row)return;if(!d.narrowOptions){this.setData({from:row});this.updateRecordTimeContext();return}const catalog=f.feedSources.operationOptions(d.mode);if(!catalog)return;const change={from:row};if(d.mode==='TRANSFER'&&d.to&&!catalog.warehouses.some(item=>item.warehouse_id===d.to.warehouse_id&&item.warehouse_id!==row.warehouse_id&&item.warehouse_type!==row.warehouse_type))change.to=null;if(d.mode==='ISSUE'){if(d.recipient_group&&!catalog.groups.some(item=>item.group_id===d.recipient_group.group_id&&item.station_id===row.station_id))change.recipient_group=null;if(d.recipient_unit&&!catalog.units.some(item=>item.unit_id===d.recipient_unit.unit_id&&item.station_id===row.station_id))change.recipient_unit=null}this.setData(change);this.showOperationOptions(catalog,d.offline)},to(e){const row=this.optionAt(this.data.narrowOptions?this.data.toWarehouses:this.data.warehouses,e);if(row&&!(this.data.narrowOptions&&this.data.mode==='RETURN')){this.setData({to:row});this.updateRecordTimeContext()}},recipient(e){const row=this.optionAt(this.data.units,e);if(row){this.setData({recipient_unit:row,recipient_group:null});this.updateRecordTimeContext()}},group(e){const row=this.optionAt(this.data.groups,e);if(row){this.setData({recipient_group:row,recipient_unit:null});this.updateRecordTimeContext()}},
 lot(e){const lot=this.optionAt(this.data.lots,e);if(lot)this.setData({lines:this.data.lines.concat({line_id:f.uuid(),lot_id:lot.lot_id,name:lot.lot_number,quantity_kg:''})})},line(e){this.setData({['lines['+e.currentTarget.dataset.index+'].quantity_kg']:e.detail.value})},remove(e){this.setData({lines:this.data.lines.filter((_,i)=>i!==Number(e.currentTarget.dataset.index))})},
 issue(e){const row=this.optionAt(this.data.issues,e);if(row){this.setData({issue:row,allocation:null,targets:[]});this.updateRecordTimeContext()}},allocation(e){const allocation=this.optionAt(this.data.allocations,e);if(allocation){const issue={label:allocation.label,line_id:allocation.source_issue_line_id,revision_id:allocation.source_binding_revision_id,lot_id:allocation.lot_id,recipient_group_id:allocation.from_group_id,recipient_unit_id:null,source_ref:allocation.source_ref};this.setData({allocation,issue});this.updateRecordTimeContext()}},target(e){const unit=this.optionAt(this.data.units,e);if(unit){this.setData({targets:this.data.targets.concat({unit_id:unit.unit_id,name:unit.name,quantity_kg:''})});this.updateRecordTimeContext()}},targetQty(e){this.setData({['targets['+e.currentTarget.dataset.index+'].quantity_kg']:e.detail.value})},removeTarget(e){this.setData({targets:this.data.targets.filter((_,i)=>i!==Number(e.currentTarget.dataset.index))});this.updateRecordTimeContext()},
 syncSelectionIndexes(){
  const d=this.data,index=(rows,key,item)=>item&&item[key]?rows.findIndex(row=>row[key]===item[key]):-1,ref=d.allocation&&d.allocation.allocation_ref
  let allocationIndex=index(d.allocations,'allocation_id',d.allocation)
  if(allocationIndex<0&&ref&&ref.command_id&&Number.isInteger(ref.position)&&ref.position>=0){
   const command=f.queue.list().find(row=>row.id===ref.command_id&&row.path==='/material-allocations'),receipt=command&&((command.result||{}).records||[])[ref.position],recordId=receipt&&receipt.record_id
   allocationIndex=d.allocations.findIndex(row=>!!(recordId&&row.allocation_id===recordId)||!!(row.allocation_ref&&row.allocation_ref.command_id===ref.command_id&&row.allocation_ref.position===ref.position))
  }
  this.setData({modeIndex:d.modes.findIndex(row=>row.code===d.mode),fromIndex:index(d.narrowOptions?d.fromWarehouses:d.warehouses,'warehouse_id',d.from),toIndex:index(d.narrowOptions?d.toWarehouses:d.warehouses,'warehouse_id',d.to),groupIndex:index(d.groups,'group_id',d.recipient_group),recipientIndex:index(d.units,'unit_id',d.recipient_unit),issueIndex:index(d.issues,'line_id',d.issue),allocationIndex,sourceIndex:d.selectedSource?d.operationSources.findIndex(row=>row.source_kind===d.selectedSource.source_kind&&row.source_id===d.selectedSource.source_id&&row.source_binding_revision_id===d.selectedSource.source_binding_revision_id&&row.allocation_revision_id===d.selectedSource.allocation_revision_id):-1})
 },
 recordTimeChange(e){if(this.data.saving||this.data.pendingCommandId||!this.data.modes.length||e.detail.value===this.data.occurred_at)return;this.input({currentTarget:{dataset:{field:'occurred_at'}},detail:{value:e.detail.value}})},
 updateRecordTimeContext(){
  const d=this.data,ids=new Set(),boot=f.session.load('bootstrap',{}),directory=f.session.load('directory',{})
  const zones={...(boot.business_timezones||{})},names=new Map();for(const item of [...d.warehouses,...d.groups,...d.units,...(d.selectedSource?[d.selectedSource]:[])])if(item.station_id){if(d.narrowOptions)zones[item.station_id]=item.business_timezone||'UNKNOWN';if(item.station_name)names.set(item.station_id,item.station_name)}
  let unresolved=false
  const add=(item,warehouse=false)=>{if(!item)return;if(item.station_id)ids.add(item.station_id);else if(!warehouse||item.warehouse_type!=='COMPANY')unresolved=true}
  const lookup=(id,catalog,key,warehouse=false)=>{if(!id)return;const item=(catalog||[]).find(x=>x[key]===id);if(item)add(item,warehouse);else unresolved=true}
  if(d.mode==='PURCHASE')add(d.to,true)
  if(d.mode==='TRANSFER'){add(d.from,true);add(d.to,true)}
  if(d.mode==='ISSUE'){add(d.from,true);add(d.recipient_unit);add(d.recipient_group)}
  if(d.mode==='ALLOCATE'||d.mode==='RETURN'){
   if(d.narrowOptions)add(d.selectedSource);else if(d.issue&&!(d.mode==='RETURN'&&d.allocation)){lookup(d.issue.from_warehouse_id,d.warehouses,'warehouse_id',true);lookup(d.issue.recipient_unit_id,d.units,'unit_id');lookup(d.issue.recipient_group_id,d.groups,'group_id')}
   if(d.mode==='RETURN'){add(d.to,true);if(d.allocation&&!d.narrowOptions)lookup(d.allocation.to_unit_id,d.units,'unit_id')}
   else(d.targets||[]).forEach(x=>lookup(x.unit_id,d.units,'unit_id'))
  }
  const id=unresolved?'UNKNOWN':ids.size===1?[...ids][0]:null
  this.setData({recordTimeZone:zoneForStation(id,d.narrowOptions?{...boot,business_timezones:zones}:boot),recordTimeStationName:id&&(names.get(id)||([...(boot.stations||[]),...(directory.stations||[])].find(x=>x.station_id===id)||{}).name)||''});this.syncSelectionIndexes()
 },
 validateOperationOptions(){
  const d=this.data,catalog=f.feedSources.operationOptions(d.mode);if(d.loading||!d.operationReady||!catalog||f.feedSources.operationBlocked(d.mode))throw Error('本次操作选项尚未就绪，请重新读取；原输入保留。')
  const has=(kind,key,value)=>value&&catalog[kind].some(row=>row[key]===value[key]),require=(ok,message)=>{if(!ok)throw Error(message+'，请重新选择；原输入保留。')}
  if(['TRANSFER','ISSUE'].includes(d.mode))require(has('warehouses','warehouse_id',d.from),'来源仓库已不可选')
  if(['PURCHASE','TRANSFER','RETURN'].includes(d.mode))require(has('warehouses','warehouse_id',d.to),'目标仓库已不可选')
  if(['PURCHASE','TRANSFER','ISSUE'].includes(d.mode))for(const line of d.lines)require(catalog.lots.some(row=>row.lot_id===line.lot_id),'饲料批号已不可选')
  if(d.mode==='ISSUE'){const from=catalog.warehouses.find(row=>d.from&&row.warehouse_id===d.from.warehouse_id),recipient=d.recipient_unit?catalog.units.find(row=>row.unit_id===d.recipient_unit.unit_id):catalog.groups.find(row=>d.recipient_group&&row.group_id===d.recipient_group.group_id);require(from&&from.warehouse_type==='BASE'&&recipient&&recipient.station_id===from.station_id,'领料须由基地仓发往同基地的管理组或塘')}
  if(d.mode==='TRANSFER'){const from=catalog.warehouses.find(row=>d.from&&row.warehouse_id===d.from.warehouse_id),to=catalog.warehouses.find(row=>d.to&&row.warehouse_id===d.to.warehouse_id);require(from&&to&&from.warehouse_id!==to.warehouse_id&&from.warehouse_type!==to.warehouse_type,'调拨须在公司总仓与基地仓之间进行')}
  if(['RETURN','ALLOCATE'].includes(d.mode)){
   const source=d.selectedSource;require(source&&catalog.sources.some(row=>row.source_kind===source.source_kind&&row.source_id===source.source_id&&row.issue_line_id===source.issue_line_id&&row.source_binding_revision_id===source.source_binding_revision_id&&row.allocation_revision_id===source.allocation_revision_id&&JSON.stringify(row.source_ref||null)===JSON.stringify(source.source_ref||null)&&JSON.stringify(row.allocation_ref||null)===JSON.stringify(source.allocation_ref||null)),'原领料或分料版本已变化')
   if(d.mode==='RETURN')require(source.from_warehouse_id===d.to.warehouse_id,'退回仓库与原仓不一致')
   else for(const target of d.targets)require(catalog.units.some(row=>row.unit_id===target.unit_id&&row.station_id===source.station_id),'分料目标不属于原领料基地')
  }
 },
 showPending(item){const p=item.payload||{},mode=p.document_type||(item.path==='/material-allocations'?'ALLOCATE':''),allocation=allocationReceiptView(item),lines=p.lines||p.allocations||[],parts=allocation?[]:lines.map((x,index)=>(lines.length>1?'明细'+(index+1)+'：':'本次数量 ')+x.quantity_kg+' 公斤'),review=(item.result||{}).review_status,success=allocation?allocation.summary:item.state==='SYNCED'?(review==='EXEMPT'?'已记录，免复核':review==='VERIFIED'?'已记录，已复核':review==='PENDING'||review==='REQUIRED'?'已记录，待事后复核':'已记录并生效，复核状态以同步结果为准'):'';this.setData({pendingCommandId:item.id,pendingState:f.queue.states[item.state],pendingQueueState:item.state,pendingOperationName:allocation?allocation.name:(MODES.find(x=>x.code===mode)||{}).name||'本次领退料／分料',pendingQuantityText:allocation?allocation.quantityLabel:parts.join('；'),success})},
 async submit(){if(this.hidden||this.data.saving)return;if(this.data.pendingCommandId){this.setData({error:'这一笔已经保存，请在同步页查看结果或重试，不要重复登记。'});return}
 const scope=f.session.snapshot(),mode=this.data.mode,pageSequence=this.pageSequence,sequence=this.submitSequence=(this.submitSequence||0)+1,active=()=>!this.hidden&&pageSequence===this.pageSequence&&sequence===this.submitSequence&&sameScope(scope)&&mode===this.data.mode
 this.submitGeneration=scope.generation;this.setData({saving:true,error:'',success:''});try{
 const d={...this.data,...futureFields(this.data)},fields=JSON.stringify(futureFields(d));f.requireAction(INVENTORY_PERMISSIONS[mode])
 const queued=this.futureDraftRecord&&f.queue.list().find(row=>row.id===this.futureDraftRecord.id&&inventoryCommand(row));if(!active())return;if(queued){this.showPending(queued);this.setData({futureDraftNotice:'这一笔已经保存，请查看原操作；当前输入未重复登记。'});return}
 const base={occurred_at:recordTime.actual(d.occurred_at),note:d.note}
 if(this.futureDraftWritePending){this.saveFutureDraft();if(!active())return}
 if(this.futureDraftReadFailed)throw Error('本机草稿暂不可读取，请重新读取后再提交；当前输入保留。')
 if(this.futureDraftRecord&&!this.futureRecoveryVerified){await this.restoreFutureDraft(true);if(!active())return}
 if(this.data.pendingCommandId)return
 f.requireAction(INVENTORY_PERMISSIONS[mode]);if(fields!==JSON.stringify(futureFields(this.data)))throw Error('输入已变化，请核对当前内容后重新保存。')
 this.checkFutureDraft();if(d.narrowOptions)this.validateOperationOptions();let path='/inventory/documents',payload,sourceBindings=[]
 if(d.mode==='ALLOCATE'){if(!d.issue||!d.issue.recipient_group_id)throw new Error('请选择原组领料行');if(!d.targets.length)throw new Error('添加实际分到的各塘及数量');payload={...base,issue_line_id:d.issue.line_id,source_binding_revision_id:d.issue.revision_id,allocations:d.targets.map(x=>({unit_id:x.unit_id,quantity_kg:quantity(x.quantity_kg,'分配公斤')}))};sourceBindings=bindingsForIssue(d.issue,'issue_line_id','source_binding_revision_id');path='/material-allocations'}
 else if(d.mode==='RETURN'){if(!d.issue||!d.to)throw new Error('请明确原领料来源和退回仓库');payload={...base,document_type:'RETURN',lines:[{line_id:f.uuid(),lot_id:d.issue.lot_id,quantity_kg:quantity(d.return_kg,'退料公斤'),to_warehouse_id:d.to.warehouse_id,return_issue_line_id:d.issue.line_id,return_issue_revision_id:d.issue.revision_id,...(d.allocation?{return_allocation_id:d.allocation.allocation_id,return_allocation_revision_id:d.allocation.revision_id}:{})}]};sourceBindings=bindingsForIssue(d.issue,'lines.0.return_issue_line_id','lines.0.return_issue_revision_id').concat(bindingsForAllocation(d.allocation,'lines.0.return_allocation_id','lines.0.return_allocation_revision_id'))}
 else {if(!d.lines.length)throw new Error('至少添加一个饲料批号');if(d.mode!=='PURCHASE'&&!d.from)throw new Error('请选择来源仓库');if(d.mode!=='ISSUE'&&!d.to)throw new Error('请选择目标仓库');if(d.mode==='ISSUE'&&!d.recipient_unit&&!d.recipient_group)throw new Error('请选择领到管理组还是直接领到塘');payload={...base,document_type:d.mode,lines:d.lines.map(x=>({line_id:x.line_id||f.uuid(),lot_id:x.lot_id,quantity_kg:quantity(x.quantity_kg,'本次公斤'),...(d.mode==='PURCHASE'||d.mode==='TRANSFER'?{to_warehouse_id:d.to.warehouse_id}:{}),...(d.mode==='ISSUE'||d.mode==='TRANSFER'?{from_warehouse_id:d.from.warehouse_id}:{}),...(d.mode==='ISSUE'?(d.recipient_unit?{recipient_unit_id:d.recipient_unit.unit_id}:{recipient_group_id:d.recipient_group.group_id}):{})}))}}
 if(!active())return;f.requireAction(INVENTORY_PERMISSIONS[mode]);if(this.futureDraftRecord)this.saveFutureDraft();if(!active())return;this.checkFutureDraft();const record=this.futureDraftRecord,item=f.queue.add({path,payload,sourceBindings,...(record?{commandId:record.id}:{})});if(!active())return;this.showPending(item);try{this.clearFutureDraft(record)}catch(_){if(active())this.setData({futureDraftNotice:'该笔已进入待同步，草稿清理未完成，请查看原操作，不要重复登记。'})}f.session.save('inventory-command',item.id);await f.queue.synchronize();if(!active())return;const r=f.queue.list().find(x=>x.id===item.id);this.showPending(r);this.setData({lines:[],targets:[],return_kg:''});await this.reload()
 }catch(e){if(active()){if(e.reason_code==='ACTUAL_TIME_IN_FUTURE'){this.futureInputScope=actorKey(scope);try{this.saveFutureDraft()}catch(error){if(active())this.setData({futureDraftNotice:displayError(error),futureDraftBlocked:true})}}if(active())f.error(this,e)}}finally{if(active())this.setData({saving:false})}},async nextRecord(){if(this.data.saving)return;const queued=f.queue.list(),previous=queued.find(row=>row.id===this.data.pendingCommandId&&inventoryCommand(row)&&row.state!=='SYNCED');f.session.save('inventory-continued-after:v1',[...new Set([...continuations(queued),...(previous?[previous.id]:[])])]);f.session.save('inventory-command',null);this.setData({pendingCommandId:null,pendingState:'',pendingQueueState:'',pendingOperationName:'',pendingQuantityText:'',from:null,to:null,recipient_unit:null,recipient_group:null,selectedSource:null,issue:null,allocation:null,lines:[],targets:[],return_kg:'',note:'',occurred_at:new Date().toISOString(),error:'',success:''});await this.reload()},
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
