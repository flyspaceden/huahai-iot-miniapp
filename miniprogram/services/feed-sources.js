// 本地来源仅保留上游命令和行位置；真实修订编号必须来自服务端回执。
function bindingsForIssue(issue,linePath,revisionPath){return issue&&issue.source_ref?[{kind:'ISSUE',...issue.source_ref,line_path:linePath,revision_path:revisionPath}]:[]}
function bindingsForAllocation(allocation,linePath,revisionPath){return allocation&&allocation.allocation_ref?[{kind:'ALLOCATION',...allocation.allocation_ref,line_path:linePath,revision_path:revisionPath}]:[]}
function feedBindings(feeds){return feeds.flatMap((line,index)=>bindingsForIssue(line,'feeds.'+index+'.issue_line_id','feeds.'+index+'.source_binding_revision_id').concat(bindingsForAllocation(line,'feeds.'+index+'.allocation_id','feeds.'+index+'.allocation_revision_id')))}
const {allItems}=require('./pagination')
const {createOperationOptions,readOperationOptions}=require('./inventory-options')
const present=value=>typeof value==='string'&&value.trim()!==''
function validProductionTimeZone(value){
 if(value===null)return true
 if(!present(value))return false
 if(typeof Intl==='undefined'||typeof Intl.DateTimeFormat!=='function')return true
 try{new Intl.DateTimeFormat('en',{timeZone:value}).format(0);return true}catch(_){return false}
}
function productionSource(row){
 if(!row||!['ISSUE','ALLOCATION'].includes(row.source_kind)||!['source_id','issue_line_id','source_binding_revision_id','lot_id'].every(key=>present(row[key]))||!['feed_name','brand','lot_number','source_quantity_kg','occurred_at'].every(key=>typeof row[key]==='string')||!/^\d+(?:\.\d+)?$/.test(row.source_quantity_kg)||!/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(row.occurred_at)||!Number.isFinite(Date.parse(row.occurred_at))||row.source_kind==='ISSUE'&&(row.source_id!==row.issue_line_id||row.allocation_id!==null||row.allocation_revision_id!==null)||row.source_kind==='ALLOCATION'&&(row.source_id!==row.allocation_id||!present(row.allocation_id)||!present(row.allocation_revision_id)))throw Error('投喂来源资料不完整，请重新读取；原作业已保留。')
 return Object.fromEntries(['source_kind','source_id','issue_line_id','source_binding_revision_id','allocation_id','allocation_revision_id','lot_id','feed_name','brand','lot_number','source_quantity_kg','occurred_at'].map(key=>[key,row[key]]))
}
async function readProductionSources(api,unitId){
 const seen=new Set()
 return allItems({get:async path=>{const value=await api.get(path);if(!value||value.unit_id!==unitId||!Array.isArray(value.items)||typeof value.has_more!=='boolean')throw Error('投喂来源与当前塘口不匹配，请重新读取。');return {...value,items:value.items.map(row=>{const source=productionSource(row),key=source.source_kind+':'+source.source_id;if(seen.has(key))throw Error('投喂来源重复，请重新读取。');seen.add(key);return source})}}},'/production/feed-sources?unit_id='+encodeURIComponent(unitId)+'&limit=200')
}
async function readProductionUnits(api,operation='feed'){
 if(!['feed','supplement'].includes(operation))throw Error('作业目录类型无效')
 const label=operation==='supplement'?'补苗':'投喂',seen=new Set()
 return allItems({get:async path=>{const value=await api.get(path);if(!value||!Array.isArray(value.items)||typeof value.has_more!=='boolean')throw Error(label+'塘口目录不完整，请重新读取。');return {...value,items:value.items.map(row=>{if(!row||!['unit_id','name','station_id','station_name','group_id','group_name','unit_type','status'].every(key=>present(row[key]))||!['POND','COOP','FIELD','OTHER'].includes(row.unit_type)||!['ACTIVE','INACTIVE'].includes(row.status)||!validProductionTimeZone(row.business_timezone)||seen.has(row.unit_id))throw Error(label+'塘口目录不完整，请重新读取。');seen.add(row.unit_id);return Object.fromEntries(['unit_id','name','station_id','station_name','group_id','group_name','unit_type','status','business_timezone'].map(key=>[key,row[key]]))})}}},'/production/'+operation+'-unit-options?limit=200')
}
function createFeedSources(session,queue){
 function beginRead(){const sequence=session.nextSequence('feed-read-sequence:v1');return {...session.snapshot(),sequence,command_ids:queue.list().filter(x=>x.state==='SYNCED').map(x=>x.id)}}
 function save(partial,read){
  const current=session.snapshot();if(read&&(read.generation!==current.generation||read.userId!==current.userId||read.organizationId!==current.organizationId))throw Object.assign(new Error('公司已切换，目录已丢弃'),{reason_code:'CONTEXT_CHANGED'})
  const saved=session.load('feed-directory:v1',{}),versions={...(saved.snapshot_sequences||{})},accepted={}
  for(const [domain,value] of Object.entries(partial)){if(read&&read.sequence<(versions[domain]||0))continue;accepted[domain]=value;if(read)versions[domain]=read.sequence}
  const synced=queue.list().filter(x=>x.state==='SYNCED'&&read&&read.command_ids.includes(x.id))
  session.save('feed-directory:v1',{...saved,...accepted,snapshot_sequences:versions,...(accepted.issues?{reconciled_issue_commands:Array.from(new Set((saved.reconciled_issue_commands||[]).concat(synced.filter(x=>x.path==='/inventory/documents'&&x.payload.document_type==='ISSUE').map(x=>x.id))))}:{}),...(accepted.allocations?{reconciled_allocation_commands:Array.from(new Set((saved.reconciled_allocation_commands||[]).concat(synced.filter(x=>x.path==='/material-allocations').map(x=>x.id))))}:{}),cached_at:new Date().toISOString()})
 }

 function directory(){const saved=session.load('feed-directory:v1',{}),issues=(saved.issues||[]).map(x=>({...x})),allocations=(saved.allocations||[]).map(x=>({...x})),commands=queue.list().filter(x=>x.state!=='NEEDS_ATTENTION')
  for(const item of commands.filter(x=>x.path==='/inventory/documents'&&x.payload.document_type==='ISSUE'&&!(x.state==='SYNCED'&&(saved.reconciled_issue_commands||[]).includes(x.id))))for(const [position,line] of item.payload.lines.entries()){const receipt=item.result||{},lineId=(receipt.line_ids||[])[position]||line.line_id;if(issues.some(x=>x.line_id===lineId))continue;issues.push({...line,line_id:lineId,revision_id:receipt.revision_id,record_id:receipt.record_id,source_ref:{command_id:item.id,position},pending:item.state!=='SYNCED'})}
  for(const item of commands.filter(x=>x.path==='/material-allocations'&&!(x.state==='SYNCED'&&(saved.reconciled_allocation_commands||[]).includes(x.id))))for(const [position,line] of item.payload.allocations.entries()){
   const receipt=((item.result||{}).records||[])[position]||{},sourceBinding=(item.sourceBindings||[]).find(x=>x.kind==='ISSUE'),upstream=sourceBinding&&commands.find(row=>row.id===sourceBinding.command_id&&row.path==='/inventory/documents'&&row.payload.document_type==='ISSUE'),original=upstream&&(upstream.payload.lines||[])[sourceBinding.position]
   const issue=issues.find(x=>x.line_id===item.payload.issue_line_id||(sourceBinding&&x.source_ref&&x.source_ref.command_id===sourceBinding.command_id&&x.source_ref.position===sourceBinding.position))
   if(!issue||(receipt.record_id&&allocations.some(x=>x.allocation_id===receipt.record_id)))continue
   const binding=item.payload.source_binding_revision_id||(!item.attempted&&upstream?(upstream.result||{}).revision_id:undefined),lot=original&&original.lot_id||binding===issue.revision_id&&issue.lot_id
   // 当前领料可能已更正；没有原版本批号依据时等待服务端目录，不推测旧分料。
   if(!lot||!binding&&!upstream)continue
   allocations.push({allocation_id:receipt.record_id,revision_id:receipt.revision_id,source_issue_line_id:issue.line_id,source_binding_revision_id:binding,to_unit_id:line.unit_id,from_group_id:original?original.recipient_group_id:binding===issue.revision_id?issue.recipient_group_id:null,lot_id:lot,quantity_kg:line.quantity_kg,source_ref:!item.attempted&&upstream?{command_id:sourceBinding.command_id,position:sourceBinding.position}:undefined,allocation_ref:{command_id:item.id,position},pending:item.state!=='SYNCED'})
  }
  return {...saved,warehouses:saved.warehouses||[],lots:saved.lots||[],summary:saved.summary||[],issues,allocations}
 }
 function forUnit(unitId){const d=directory();return d.issues.filter(x=>x.recipient_unit_id===unitId).map(x=>({...x,issue_line_id:x.line_id,source_binding_revision_id:x.revision_id})).concat(d.allocations.filter(x=>x.to_unit_id===unitId).map(x=>({...x,issue_line_id:x.source_issue_line_id,allocation_revision_id:x.revision_id})))}
 function saveProduction(unitId,items,read,blocked=false){const current=session.snapshot();if(!read||read.generation!==current.generation||read.userId!==current.userId||read.organizationId!==current.organizationId)throw Object.assign(Error('公司已切换，投喂来源已丢弃'),{reason_code:'CONTEXT_CHANGED'});const key='production-feed-sources:v1:'+unitId,saved=session.load(key,null);if(saved&&saved.sequence>read.sequence)return;session.save(key,{unit_id:unitId,items:items.map(productionSource),sequence:read.sequence,reconciled_commands:read.command_ids,blocked,cached_at:new Date().toISOString()})}
 function productionBlocked(unitId){return (session.load('production-feed-sources:v1:'+unitId,{})||{}).blocked===true}
 function productionForUnit(unitId){const saved=session.load('production-feed-sources:v1:'+unitId,null);if(saved&&saved.blocked)return[];const rows=saved&&saved.unit_id===unitId?saved.items.map(row=>({...row})):[],reconciled=saved&&saved.reconciled_commands||[];for(const row of forUnit(unitId)){const ref=row.allocation_ref||row.source_ref;if(!ref||reconciled.includes(ref.command_id))continue;const kind=row.allocation_ref||row.allocation_id?'ALLOCATION':'ISSUE',id=kind==='ALLOCATION'?row.allocation_id:row.issue_line_id;if(id&&rows.some(item=>item.source_kind===kind&&item.source_id===id))continue;rows.push({...row,source_kind:kind,source_id:id||ref.command_id+':'+ref.position})}return rows}
 return {save,directory,forUnit,beginRead,saveProduction,productionForUnit,productionBlocked,...createOperationOptions(session,queue,beginRead)}
}
module.exports={createFeedSources,allItems,readProductionSources,readProductionUnits,readOperationOptions,bindingsForIssue,bindingsForAllocation,feedBindings}
