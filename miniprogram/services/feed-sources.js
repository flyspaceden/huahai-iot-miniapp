// 本地来源仅保留上游命令和行位置；真实修订编号必须来自服务端回执。
function bindingsForIssue(issue,linePath,revisionPath){return issue&&issue.source_ref?[{kind:'ISSUE',...issue.source_ref,line_path:linePath,revision_path:revisionPath}]:[]}
function bindingsForAllocation(allocation,linePath,revisionPath){return allocation&&allocation.allocation_ref?[{kind:'ALLOCATION',...allocation.allocation_ref,line_path:linePath,revision_path:revisionPath}]:[]}
function feedBindings(feeds){return feeds.flatMap((line,index)=>bindingsForIssue(line,'feeds.'+index+'.issue_line_id','feeds.'+index+'.source_binding_revision_id').concat(bindingsForAllocation(line,'feeds.'+index+'.allocation_id','feeds.'+index+'.allocation_revision_id')))}
const {allItems}=require('./pagination')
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
  for(const item of commands.filter(x=>x.path==='/material-allocations'&&!(x.state==='SYNCED'&&(saved.reconciled_allocation_commands||[]).includes(x.id))))for(const [position,line] of item.payload.allocations.entries()){const receipt=((item.result||{}).records||[])[position]||{},sourceBinding=(item.sourceBindings||[]).find(x=>x.kind==='ISSUE'),issue=issues.find(x=>x.line_id===item.payload.issue_line_id||(sourceBinding&&x.source_ref&&x.source_ref.command_id===sourceBinding.command_id&&x.source_ref.position===sourceBinding.position));if(!issue||(receipt.record_id&&allocations.some(x=>x.allocation_id===receipt.record_id)))continue;allocations.push({allocation_id:receipt.record_id,revision_id:receipt.revision_id,source_issue_line_id:issue.line_id,source_binding_revision_id:issue.revision_id,to_unit_id:line.unit_id,from_group_id:issue.recipient_group_id,lot_id:issue.lot_id,quantity_kg:line.quantity_kg,source_ref:issue.source_ref,allocation_ref:{command_id:item.id,position},pending:item.state!=='SYNCED'})}
  return {...saved,warehouses:saved.warehouses||[],lots:saved.lots||[],summary:saved.summary||[],issues,allocations}
 }
 function forUnit(unitId){const d=directory();return d.issues.filter(x=>x.recipient_unit_id===unitId).map(x=>({...x,issue_line_id:x.line_id,source_binding_revision_id:x.revision_id})).concat(d.allocations.filter(x=>x.to_unit_id===unitId).map(x=>({...x,issue_line_id:x.source_issue_line_id,allocation_revision_id:x.revision_id})))}
 return {save,directory,forUnit,beginRead}
}
module.exports={createFeedSources,allItems,bindingsForIssue,bindingsForAllocation,feedBindings}
