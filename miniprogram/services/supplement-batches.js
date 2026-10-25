const {batchView}=require('../pages/history/display')
let readScope='';const latestReads=new Map()
function beginRead(scope,unitId){
 const key=JSON.stringify([scope.userId,scope.organizationId,scope.generation]);if(key!==readScope){readScope=key;latestReads.clear()}
 const ticket={};latestReads.set(unitId,ticket);return ()=>readScope===key&&latestReads.get(unitId)===ticket
}
function choices(rows,unit,local=[]){
 const current=new Set(local.map(row=>row.batch_id)),byId=new Map()
 for(const row of [...local,...rows])if(row&&row.batch_id)byId.set(row.batch_id,{...(byId.get(row.batch_id)||{}),...row})
 return [...byId.values()].filter(row=>row.status!=='CANCELLED'&&(row.station_id===unit.station_id||!row.station_id&&current.has(row.batch_id))).map(row=>{
  const view=batchView(row)
  return {...row,label:[view.species_label,row.start_date,'批次 '+view.short_code,row.status==='COMPLETED'?'已结束':''].filter(Boolean).join(' · ')}
 }).sort((a,b)=>Number(current.has(b.batch_id))-Number(current.has(a.batch_id)))
}
const {allItems}=require('./pagination')
const present=value=>typeof value==='string'&&value.trim()!==''
async function readOptions(api,unitId){
 let cycles=null
 const seen=new Set(),fields=['batch_id','station_id','species_id','batch_code','species','start_date','end_date','status'],cycleFields=['cycle_id','unit_id','station_id','state','opened_at','closed_at']
 const rows=await allItems({get:async path=>{
  const value=await api.get(path)
  if(!value||value.unit_id!==unitId||!Array.isArray(value.cycles)||!Array.isArray(value.items)||typeof value.has_more!=='boolean')throw Error('补苗目录与当前塘口不匹配，请重新读取。')
  const ids=new Set(),nextCycles=value.cycles.map(row=>{if(!row||!['cycle_id','unit_id','station_id','state','opened_at'].every(key=>present(row[key]))||row.unit_id!==unitId||!['OPEN','CLOSED','CONFLICT'].includes(row.state)||row.closed_at!==null&&!present(row.closed_at)||ids.has(row.cycle_id))throw Error('养殖轮次目录不完整，请重新读取。');ids.add(row.cycle_id);return Object.fromEntries(cycleFields.map(key=>[key,row[key]]))})
  if(cycles&&JSON.stringify(cycles)!==JSON.stringify(nextCycles))throw Error('养殖轮次已更新，请重新读取补苗目录。')
  cycles=nextCycles
  return {...value,items:value.items.map(row=>{if(!row||!fields.filter(key=>key!=='end_date').every(key=>present(row[key]))||row.end_date!==null&&!present(row.end_date)||!['ACTIVE','COMPLETED'].includes(row.status)||seen.has(row.batch_id))throw Error('补苗原批次目录不完整，请重新读取。');seen.add(row.batch_id);return Object.fromEntries(fields.map(key=>[key,row[key]]))})}
 }},'/production/supplement-options?unit_id='+encodeURIComponent(unitId)+'&limit=200')
 return {cycles:cycles||[],items:rows}
}
module.exports={choices,readOptions,beginRead}
