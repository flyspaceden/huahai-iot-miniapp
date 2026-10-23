const clock=require('./record-time')
const readRights=['iot.alerts.read','iot.alerts.configure','iot.alerts.standard_configure','iot.alerts.species_configure']
const resolutions={ACTUAL_TIME_REQUIRED:'实际时间待补记',DATE_UNCERTAIN:'仅知日期，日内阶段无法判断',CONFLICT:'实际阶段冲突',KNOWN:'实际阶段已明确',INACTIVE:'本塘已无此来源',STAGE_UNSET:'阶段待确定',SOURCE_UNAVAILABLE:'来源待核对'}
const reviews={PENDING:'已生效，待负责人复核',VERIFIED:'已复核',EXEMPT:'已生效，免复核',NEEDS_CORRECTION:'需更正'}
function canRead(f){return readRights.some(key=>f.permissions()[key])}
function createSourceStages(api){return{read:id=>api.get('/units/'+encodeURIComponent(id)+'/species-stage-changes'),save:(id,body)=>api.post('/units/'+encodeURIComponent(id)+'/species-stage-changes',body)}}
function read(value,id){if(!value||value.unit_id!==id||!Number.isSafeInteger(value.version)||!Array.isArray(value.sources)||!value.permissions||!Array.isArray(value.standard_options))throw Error('实际阶段资料未完整读取，请重新读取');return value}
function display(value,zone){if(!value)return '时间待补记';const view=clock.inspect(value,zone||'UTC');return view.display?view.display+' '+view.zoneLabel:String(value)+'（时区未转换）'}
function changeView(row,options,zone){const standard=options.find(item=>item.standard_id===row.standard_id);return{change_id:row.change_id,version:row.version,operation:row.operation,operationText:({CREATE:'新增',CORRECT:'更正',VOID:'已作废'})[row.operation]||'待核对',stageName:row.standard_id?(standard&&standard.stage_name||'原阶段（目录待核对）'):'阶段待确定',active:row.active,precision:row.precision,actualText:row.precision==='DATE_ONLY'?row.actual_date+' · 仅知日期 · '+(row.business_timezone_snapshot||'基地时区待核对'):display(row.effective_at,zone),recordedText:display(row.recorded_at,row.business_timezone_snapshot||zone),reason:row.reason||'',reviewText:reviews[row.review_state]||'复核状态待核对'}}
function payload(form,value){
 const body={entry_id:form.entryId,operation:form.operation}
 if(!body.entry_id||!['CREATE','CORRECT','VOID'].includes(body.operation))throw Error('请选择来源与维护方式')
 if(body.operation!=='CREATE'){if(!form.changeId||!Number.isSafeInteger(form.changeVersion)||form.changeVersion<1)throw Error('请先读取原变化版本');body.change_id=form.changeId;body.expected_change_version=form.changeVersion}
 if(body.operation==='VOID')return body
 if(!Array.isArray(value.standard_options)||form.standardId&&!value.standard_options.some(row=>row.standard_id===form.standardId&&row.species_id===form.speciesId))throw Error('阶段标准不在当前鱼种目录，请核对后选择')
 body.standard_id=form.standardId||null;body.active=form.active===true;body.precision=form.precision
 if(form.precision==='DATE_ONLY'){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(form.actualDate))throw Error('请选择实际发生日期')
  clock.advanced(form.actualDate+'T12:00:00Z')
  if(!value.business_timezone||!Number.isSafeInteger(form.timezoneVersion)||form.timezoneVersion<1||form.timezoneVersion!==value.timezone_version)throw Error('请先核对基地业务时区版本')
  body.actual_date=form.actualDate;body.expected_timezone_version=form.timezoneVersion
 }else if(form.precision==='INSTANT')body.effective_at=clock.advanced(form.effectiveAt)
 else throw Error('请选择仅知道日期或准确时间')
 return body
}
function matches(row,change,version){if(row.protection_version!==version||row.operation!==change.operation||change.change_id&&row.change_id!==change.change_id||row.version!==(change.expected_change_version?change.expected_change_version+1:1))return false;if(change.operation==='VOID')return true;if(row.precision!==change.precision||row.active!==change.active||String(row.standard_id||'')!==String(change.standard_id||''))return false;return change.precision==='DATE_ONLY'?row.actual_date===change.actual_date&&row.timezone_version===change.expected_timezone_version:Date.parse(row.effective_at)===Date.parse(change.effective_at)}
function known(error){return error.status>=400&&error.status<500&&![408,429].includes(error.status)}
module.exports={createSourceStages,read,canRead,resolutions,reviews,display,changeView,payload,matches,known}
