const {allItems}=require('./pagination')
const {advanced}=require('./record-time')
const {permissionState}=require('./permissions')
const KINDS={PURCHASE:['warehouses','lots'],TRANSFER:['warehouses','lots'],ISSUE:['warehouses','lots','groups','units'],RETURN:['warehouses','sources','units','groups'],ALLOCATE:['sources','units']}
const FIELDS={
 warehouses:['warehouse_id','name','warehouse_type','station_id','station_name','business_timezone'],
 lots:['lot_id','lot_number','product_id','feed_name','brand'],
 groups:['group_id','name','station_id','station_name','business_timezone'],
 units:['unit_id','name','unit_type','group_id','group_name','station_id','station_name','business_timezone'],
 sources:['source_kind','source_id','issue_line_id','source_binding_revision_id','allocation_id','allocation_revision_id','lot_id','feed_name','brand','lot_number','source_quantity_kg','occurred_at','recipient_unit_id','recipient_unit_name','recipient_group_id','recipient_group_name','station_id','station_name','business_timezone','from_warehouse_id','from_warehouse_name']
}
const present=value=>typeof value==='string'&&value.trim()!==''
const nullable=value=>value===null||present(value)
const exact=(value,fields)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===fields.length&&fields.every(key=>Object.prototype.hasOwnProperty.call(value,key))
function invalid(){throw Error('库存操作选项不完整或已变化，请重新读取；原输入和已保存命令保留。')}
function zone(value){if(value===null)return true;if(!present(value))return false;try{if(typeof Intl!=='undefined')new Intl.DateTimeFormat('en',{timeZone:value}).format(0);return true}catch(_){return false}}
function option(kind,row){
 const fields=FIELDS[kind];if(!exact(row,fields))invalid()
 if(kind==='warehouses'){
  if(!present(row.warehouse_id)||!present(row.name)||!['COMPANY','BASE'].includes(row.warehouse_type)||!nullable(row.station_id)||!nullable(row.station_name)||Boolean(row.station_id)!==Boolean(row.station_name)||!zone(row.business_timezone)||(row.warehouse_type==='BASE'&&!row.station_id)||(row.warehouse_type==='COMPANY'&&row.station_id))invalid()
 }else if(kind==='lots'){
  if(!['lot_id','lot_number','product_id','feed_name'].every(key=>present(row[key]))||typeof row.brand!=='string')invalid()
 }else if(kind==='groups'||kind==='units'){
  if(!fields.filter(key=>key!=='business_timezone').every(key=>present(row[key]))||!zone(row.business_timezone)||kind==='units'&&!['POND','COOP','FIELD','OTHER'].includes(row.unit_type))invalid()
 }else{
  if(!['ISSUE','ALLOCATION'].includes(row.source_kind)||!['source_id','issue_line_id','source_binding_revision_id','lot_id','feed_name','lot_number','station_id','station_name'].every(key=>present(row[key]))||typeof row.brand!=='string'||typeof row.source_quantity_kg!=='string'||!/^\d+(?:\.\d+)?$/.test(row.source_quantity_kg)||!zone(row.business_timezone))invalid()
  for(const [id,name] of [['recipient_unit_id','recipient_unit_name'],['recipient_group_id','recipient_group_name'],['from_warehouse_id','from_warehouse_name']])if(!nullable(row[id])||!nullable(row[name])||Boolean(row[id])!==Boolean(row[name]))invalid()
  if(row.source_kind==='ISSUE'&&(row.source_id!==row.issue_line_id||row.allocation_id!==null||row.allocation_revision_id!==null||Boolean(row.recipient_unit_id)===Boolean(row.recipient_group_id)))invalid()
  if(row.source_kind==='ALLOCATION'&&(row.source_id!==row.allocation_id||!present(row.allocation_id)||!present(row.allocation_revision_id)||!row.recipient_unit_id||!row.recipient_group_id))invalid()
  try{advanced(row.occurred_at)}catch(_){invalid()}
 }
 return Object.fromEntries(fields.map(key=>[key,row[key]]))
}
async function readOperationOptions(api,operation){
 const kinds=KINDS[operation];if(!kinds)invalid()
 const result={warehouses:[],lots:[],groups:[],units:[],sources:[]}
 await Promise.all(kinds.map(async kind=>{
  const seen=new Set();let count=0
  result[kind]=await allItems({get:async path=>{
   const value=await api.get(path)
   if(!exact(value,['operation','kind','items','has_more','next_cursor'])||value.operation!==operation||value.kind!==kind||!Array.isArray(value.items)||typeof value.has_more!=='boolean'||(value.has_more?!present(value.next_cursor):value.next_cursor!==null))invalid()
   count+=value.items.length;if(count>10000)throw Error('库存操作选项超过一万条，请缩小授权范围后重新读取；不会截断为可用目录。')
   return {...value,items:value.items.map(row=>{const item=option(kind,row),id=kind==='sources'?item.source_kind+':'+item.source_id:item[({warehouses:'warehouse_id',lots:'lot_id',groups:'group_id',units:'unit_id'})[kind]];if(seen.has(id)||operation==='ALLOCATE'&&kind==='sources'&&(item.source_kind!=='ISSUE'||!item.recipient_group_id))invalid();seen.add(id);return item})}
  }},'/inventory/operation-options?operation='+operation+'&kind='+kind+'&limit=200')
 }))
 if(operation==='RETURN'&&result.sources.some(row=>!row.from_warehouse_id||!result.warehouses.some(warehouse=>warehouse.warehouse_id===row.from_warehouse_id)))invalid()
 return result
}
function createOperationOptions(session,queue,beginRead){
 let scopeKey='',allocationFallback=null;const latest=new Map(),key=operation=>'inventory-operation-options:v1:'+operation
 function beginOperation(operation){if(!KINDS[operation])invalid();const read=beginRead(),scope=JSON.stringify([read.userId,read.organizationId,read.generation]);if(scope!==scopeKey){scopeKey=scope;latest.clear();allocationFallback=null}latest.set(operation,read.sequence);return read}
 function current(operation,read){const now=session.snapshot();return read&&now.generation===read.generation&&now.userId===read.userId&&now.organizationId===read.organizationId&&latest.get(operation)===read.sequence}
 function saveOperation(operation,data,read,blocked=false){if(!current(operation,read))return false;session.save(key(operation),{operation,data,blocked,sequence:read.sequence});return true}
 function operationBlocked(operation){return (session.load(key(operation),{})||{}).blocked===true}
 function operationOptions(operation){
  const saved=session.load(key(operation),null),fallback=allocationFallback&&current('ALLOCATE',allocationFallback.read)&&permissionState(session.load('bootstrap',{}))['inventory.read']?allocationFallback.data:null;if(saved&&saved.blocked)return null;const original=saved&&saved.data||operation==='ALLOCATE'&&fallback;if(!original)return null
  const data=JSON.parse(JSON.stringify(original)),all=Object.keys(KINDS).flatMap(mode=>{const item=session.load(key(mode),null);return item&&!item.blocked&&item.data?[item.data]:mode==='ALLOCATE'&&fallback&&!(item&&item.blocked)?[fallback]:[]}),commands=queue.list().filter(row=>!['SYNCED','NEEDS_ATTENTION'].includes(row.state))
  if(!['RETURN','ALLOCATE'].includes(operation))return data
  const find=(kind,id,field)=>all.flatMap(item=>item[kind]||[]).find(row=>row[field]===id),localIssues=[],sources=data.sources.slice(),seen=new Set(sources.map(row=>row.source_kind+':'+row.source_id))
  function append(row){if(operation==='RETURN'&&(!row.from_warehouse_id||!data.warehouses.some(w=>w.warehouse_id===row.from_warehouse_id)||(row.recipient_unit_id?!data.units.some(unit=>unit.unit_id===row.recipient_unit_id):!data.groups.some(group=>group.group_id===row.recipient_group_id))))return;if(operation==='ALLOCATE'&&(row.source_kind!=='ISSUE'||!row.recipient_group_id||!data.units.some(u=>u.station_id===row.station_id)))return;const id=row.source_kind+':'+row.source_id;if(!seen.has(id)){seen.add(id);sources.push(row)}}
  for(const command of commands.filter(row=>row.path==='/inventory/documents'&&row.payload.document_type==='ISSUE'))for(const [position,line] of (command.payload.lines||[]).entries()){
   const warehouse=find('warehouses',line.from_warehouse_id,'warehouse_id'),lot=find('lots',line.lot_id,'lot_id'),unit=line.recipient_unit_id&&find('units',line.recipient_unit_id,'unit_id'),group=line.recipient_group_id&&find('groups',line.recipient_group_id,'group_id'),target=unit||group
   if(!warehouse||!lot||!target||!line.line_id||Boolean(unit)===Boolean(group))continue
   const candidate={source_kind:'ISSUE',source_id:line.line_id,issue_line_id:line.line_id,source_binding_revision_id:(command.result||{}).revision_id,allocation_id:null,allocation_revision_id:null,lot_id:line.lot_id,feed_name:lot.feed_name,brand:lot.brand,lot_number:lot.lot_number,source_quantity_kg:line.quantity_kg,occurred_at:command.payload.occurred_at,recipient_unit_id:unit?unit.unit_id:null,recipient_unit_name:unit?unit.name:null,recipient_group_id:group?group.group_id:null,recipient_group_name:group?group.name:null,station_id:target.station_id,station_name:target.station_name,business_timezone:target.business_timezone,from_warehouse_id:warehouse.warehouse_id,from_warehouse_name:warehouse.name,source_ref:{command_id:command.id,position},pending:true};localIssues.push(candidate);append(candidate)
  }
  if(operation==='RETURN')for(const command of commands.filter(row=>row.path==='/material-allocations'))for(const [position,line] of (command.payload.allocations||[]).entries()){
   const binding=(command.sourceBindings||[]).find(row=>row.kind==='ISSUE'),source=[...sources,...localIssues,...all.flatMap(item=>item.sources||[])].find(row=>row.source_kind==='ISSUE'&&(!command.attempted&&binding&&row.source_ref?row.source_ref.command_id===binding.command_id&&row.source_ref.position===binding.position:row.issue_line_id===command.payload.issue_line_id&&row.source_binding_revision_id===command.payload.source_binding_revision_id)),unit=data.units.find(unit=>unit.unit_id===line.unit_id),receipt=((command.result||{}).records||[])[position]||{}
   if(!source||!unit||unit.station_id!==source.station_id)continue
   append({...source,source_kind:'ALLOCATION',source_id:receipt.record_id||command.id+':'+position,allocation_id:receipt.record_id,allocation_revision_id:receipt.revision_id,source_quantity_kg:line.quantity_kg,occurred_at:command.payload.occurred_at,recipient_unit_id:unit.unit_id,recipient_unit_name:unit.name,source_ref:!command.attempted?source.source_ref:undefined,allocation_ref:{command_id:command.id,position},pending:true})
  }
  return {...data,sources}
 }
 function fullAllocationFallback(read){
  if(!current('ALLOCATE',read)||!permissionState(session.load('bootstrap',{}))['inventory.read']||session.load(key('ALLOCATE'),null))return false
  const saved=session.load('feed-directory:v1',null);if(!saved)return false
  if(typeof saved!=='object'||Array.isArray(saved)||!['warehouses','lots','issues'].every(key=>Array.isArray(saved[key])))throw Error('离线目录不完整，请联网重新读取；原输入和已保存记录保留。')
  let incomplete=false
  const records=value=>{if(!Array.isArray(value)){incomplete=true;return[]}return value.filter(row=>{if(row&&typeof row==='object'&&!Array.isArray(row))return true;incomplete=true;return false})}
  const boot=session.load('bootstrap',{})||{},directory=session.load('directory',{})||{},stations=[...records(boot.stations||[]),...records(directory.stations||[])],groups=[...records(boot.groups||[]),...records(directory.groups||[])],units=records(Array.isArray(boot.units)?boot.units:directory.units||[]),products=records(boot.feed_products||[])
  const station=id=>stations.find(row=>row.station_id===id),zone=id=>(boot.business_timezones||{})[id]||(station(id)||{}).business_timezone||null
  const context=row=>({station_name:(station(row.station_id)||{}).name||row.station_name||(present(row.station_id)?'基地（编号末'+row.station_id.slice(-8)+'）':undefined),business_timezone:zone(row.station_id)})
  const clean=(kind,rows,project)=>records(rows).flatMap(row=>{try{const value=project(row);return value?[option(kind,value)]:[]}catch(_){incomplete=true;return[]}})
  const data={
   warehouses:clean('warehouses',saved.warehouses,row=>({warehouse_id:row.warehouse_id,name:row.name,warehouse_type:row.warehouse_type,station_id:row.station_id||null,station_name:row.station_id?context(row).station_name:null,business_timezone:row.station_id?zone(row.station_id):null})),
   lots:clean('lots',saved.lots,row=>{const product=products.find(product=>product.product_id===row.product_id)||{};return{lot_id:row.lot_id,lot_number:row.lot_number,product_id:row.product_id,feed_name:row.feed_name||product.name,brand:row.brand===undefined?product.brand:row.brand}}),
   groups:clean('groups',groups,row=>({group_id:row.group_id,name:row.name,station_id:row.station_id,...context(row)})),
   units:clean('units',units,row=>({unit_id:row.unit_id,name:row.name,unit_type:row.unit_type,group_id:row.group_id,group_name:(groups.find(group=>group.group_id===row.group_id)||{}).name||row.group_name||(present(row.group_id)?'管理组（编号末'+row.group_id.slice(-8)+'）':undefined),station_id:row.station_id,...context(row)})),sources:[]
  }
  for(const unit of data.units)if(!data.groups.some(group=>group.group_id===unit.group_id))data.groups.push({group_id:unit.group_id,name:unit.group_name,station_id:unit.station_id,station_name:unit.station_name,business_timezone:unit.business_timezone})
  data.sources=clean('sources',saved.issues,row=>{
   if(!row.recipient_group_id)return null
   const group=data.groups.find(group=>group.group_id===row.recipient_group_id),lot=data.lots.find(lot=>lot.lot_id===row.lot_id),warehouse=data.warehouses.find(warehouse=>warehouse.warehouse_id===row.from_warehouse_id)
   if(!group||!data.units.some(unit=>unit.group_id===group.group_id&&unit.station_id===group.station_id))return null
   if(!lot||!warehouse||warehouse.station_id!==group.station_id){incomplete=true;return null}
   return{source_kind:'ISSUE',source_id:row.line_id,issue_line_id:row.line_id,source_binding_revision_id:row.revision_id,allocation_id:null,allocation_revision_id:null,lot_id:lot.lot_id,feed_name:lot.feed_name,brand:lot.brand,lot_number:lot.lot_number,source_quantity_kg:row.quantity_kg,occurred_at:row.occurred_at,recipient_unit_id:null,recipient_unit_name:null,recipient_group_id:group.group_id,recipient_group_name:group.name,station_id:group.station_id,station_name:group.station_name,business_timezone:group.business_timezone,from_warehouse_id:warehouse.warehouse_id,from_warehouse_name:warehouse.name}
  })
  data.local_incomplete=incomplete;allocationFallback={read,data};return true
 }
 return {beginOperation,operationReadCurrent:current,saveOperation,operationBlocked,operationOptions,fullAllocationFallback}
}
module.exports={KINDS,readOperationOptions,createOperationOptions}
