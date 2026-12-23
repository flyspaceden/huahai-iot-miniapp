const recordTime=require('../../services/record-time')
const {statusNames,stateNames,eventNames,reviewNames}=require('../../services/labels')
const {compare}=require('../../services/list-view')
function zoneForStation(station,bootstrap={}){if(!station)return '';const zone=(bootstrap.business_timezones||{})[station];return typeof zone==='string'&&zone.trim()?zone.trim():'UNKNOWN'}
function stationFor(row,bootstrap={},directory={}){if(row&&Object.prototype.hasOwnProperty.call(row,'time_station_id'))return row.time_station_id;if(row&&row.station_id)return row.station_id;const unitId=row&&(row.unit_id||row.primary_unit_id);const unit=[...(bootstrap.units||[]),...(directory.units||[])].find(x=>x.unit_id===unitId);return unit&&unit.station_id||(unitId||row&&row.cycle_id||row&&row.primary_cycle_id||row&&row.source&&row.source.cycle_id?'UNKNOWN':null)}
function recordResource(detail,bootstrap={},directory={}){
 const record=detail.record||{},payload=detail.payload||{},resource={...payload,...record,unit_id:record.unit_id||payload.unit_id,station_id:record.station_id||payload.station_id},stations=new Set(),base=stationFor(resource,bootstrap,directory)
 const units=[...(bootstrap.units||[]),...(directory.units||[])],groups=[...(bootstrap.groups||[]),...(directory.groups||[])],warehouses=[...(bootstrap.warehouses||[]),...(directory.warehouses||[])]
 let unresolved=false
 if(base&&base!=='UNKNOWN')stations.add(base)
 for(const line of detail.production_lines||[]){const station=stationFor(line,bootstrap,directory);if(station&&station!=='UNKNOWN')stations.add(station);else unresolved=true}
 for(const line of detail.inventory_lines||[]){
  if(line.station_id)stations.add(line.station_id)
  for(const [key,catalog,idKey] of [['recipient_unit_id',units,'unit_id'],['recipient_group_id',groups,'group_id'],['from_warehouse_id',warehouses,'warehouse_id'],['to_warehouse_id',warehouses,'warehouse_id']])if(line[key]){const item=catalog.find(x=>x[idKey]===line[key]);if(!item)unresolved=true;else if(item.station_id)stations.add(item.station_id);else if(idKey!=='warehouse_id'||item.warehouse_type!=='COMPANY')unresolved=true}
 }
 return {...resource,time_station_id:unresolved?'UNKNOWN':stations.size===1?[...stations][0]:stations.size>1?null:base}
}
function timeView(value,row,bootstrap={},directory={}){
 const station=stationFor(row,bootstrap,directory),zone=zoneForStation(station,bootstrap),view=recordTime.inspect(value,zone)
 return view.date&&view.time?{time_text:view.date+' '+view.clockText,time_basis:view.basis==='STATION'&&view.zoneLabel?'基地时间 · '+view.zoneLabel:view.zoneLabel}:{time_text:value||'',time_basis:value?'原始时间 · 时区或时间无法转换':'',time_unverified:Boolean(value)}
}
function batchView(row){const code=String(row.batch_code||row.batch_id||''),status=row.lifecycle_issue_state==='CLOSURE_CONFLICT'?'CONFLICT':row.status;return{...row,short_code:code?code.slice(-8):'编号未提供',species_label:row.species_name||row.species||'生产批次',display_status:status,display_status_text:status==='CONFLICT'?'结束依据冲突':statusNames[status]||({CANCELLED:'已作废'})[status]||(status?'状态待核对':'状态未提供')}}
// 数据库给的是带小数位的文本：25.000 → 25
const amount=value=>value===null||value===undefined||value===''||!Number.isFinite(+value)?'':String(+(+value).toFixed(3))
// 逐次作业的一行：哪口塘、多少、什么时候。正常的状态不写，只写要留意的。
function eventView(row,bootstrap,directory){
 const feed=amount(row.feed_kg),count=amount(row.count),weight=amount(row.weight_kg),voided=row.effect_status==='VOIDED'
 return {record_id:row.record_id,event_type:row.event_type,occurred_at:row.occurred_at,name:eventNames[row.event_type]||'生产作业',unit_name:row.unit_name||'',note:row.note||'',voided,
  amount_text:row.event_type==='FEED'?feed&&feed+' 公斤':[count&&count+' 尾',weight&&weight+' 公斤'].filter(Boolean).join(' · '),
  review_text:['EXEMPT','NONE'].includes(row.review_status)||voided?'':reviewNames[row.review_status]||'复核状态待核对',review_done:row.review_status==='VERIFIED',...timeView(row.occurred_at,row,bootstrap,directory)}
}
// 本机目录里的塘 → 筛选选项；两个基地有同名的塘时前面加基地名
function unitOptions(bootstrap={},directory={}){
 const units=new Map([...(directory.units||[]),...(bootstrap.units||[])].map(row=>[row.unit_id,row])),stations=new Map([...(directory.stations||[]),...(bootstrap.stations||[])].map(row=>[row.station_id,row.name])),names={}
 units.forEach(row=>{names[row.name]=(names[row.name]||0)+1})
 return [...units.values()].map(row=>({value:row.unit_id,label:names[row.name]>1&&stations.get(row.station_id)?stations.get(row.station_id)+' '+row.name:row.name||'未命名'})).sort((a,b)=>compare(a.label,b.label))
}
const dateIssueNames={EVENT_BEFORE_CYCLE_START:'开始前仍有作业',EVENT_AFTER_CYCLE_END:'结束后仍有作业',CYCLE_START_AFTER_END:'开始晚于结束',CYCLE_DATE_OVERLAP:'养殖轮次重叠'}
function cycleView(row,bootstrap,directory){const opened=timeView(row.opened_at,row,bootstrap,directory),closed=timeView(row.closed_at,row,bootstrap,directory);return{...row,date_issue_text:(Array.isArray(row.date_issue_codes)?row.date_issue_codes:[]).map(code=>dateIssueNames[code]||'日期需核对').join('；'),state_text:stateNames[row.state]||({VOIDED:'已作废'})[row.state]||'轮次状态待核对',opened_time_text:opened.time_text,closed_time_text:closed.time_text||(row.state==='OPEN'?'进行中':row.state==='CONFLICT'?'结束依据待核对':row.state==='VOIDED'?'已作废':'结束时间未提供'),time_basis:opened.time_basis||closed.time_basis}}
module.exports={zoneForStation,stationFor,recordResource,timeView,batchView,cycleView,eventView,unitOptions}
