const { modeOf } = require('./admin-auth')
const s=require('./reports')
const clock=require('./record-time')
const precisions=[{code:'UNKNOWN',name:'未知'},{code:'DATE',name:'仅知日期'},{code:'INSTANT',name:'准确时刻'}]
const sampleFields=['institution','report_number','sample_number','sample_matrix','species_name','sampled_at','sample_date','report_date','sampling_location']
const resultFields=['name','raw_result','qualifier','value','unit','method','lod','loq','page','analyte_form']
const decimal=value=>typeof value==='string'&&/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)
const emptySample=()=>Object.fromEntries(sampleFields.map(key=>[key,null]))
const emptyResult=()=>({name:'',raw_result:'',qualifier:'MISSING',value:null,unit:null,method:null,lod:null,loq:null,page:null,analyte_form:null})
const nullable=value=>value===null||value===undefined||value===''?null:String(value)
function result(value){const row=Object.fromEntries(resultFields.map(key=>[key,key==='name'||key==='raw_result'?String(value[key]||''):nullable(value[key])]))
 if(!row.name.trim())throw Error('请填写检测项目名称')
 if(!s.qualifiers.some(option=>option.code===row.qualifier))throw Error('请选择检测结果的表达方式')
 for(const key of ['value','lod','loq'])if(row[key]!==null&&!decimal(row[key]))throw Error('数值、检出限和定量限请填写数字，未知可留空')
 if(row.page!==null){if(!/^\d+$/.test(row.page)||Number(row.page)<1||!Number.isSafeInteger(Number(row.page)))throw Error('原件页码应为大于零的整数');row.page=Number(row.page)}
 return row
}
function sample(value){const row=Object.fromEntries(sampleFields.map(key=>[key,nullable(value[key])]))
 for(const key of ['sample_date','report_date'])if(row[key]!==null&&!s.date(row[key]))throw Error('请填写正确的采样日期或报告日期')
 if(row.sampled_at!==null){if(row.sample_date!==null)throw Error('准确采样时刻与仅知日期不能同时填写');clock.advanced(row.sampled_at)}
 return row
}
function mime(name){return/\.pdf$/i.test(name)?'application/pdf':/\.png$/i.test(name)?'image/png':/\.jpe?g$/i.test(name)?'image/jpeg':''}
function file(value,scope){if(!value||modeOf({authMode:value.owner_auth_mode})!==modeOf(scope)||value.owner_user_id!==scope.userId||value.owner_organization_id!==scope.organizationId||!s.identifier(value.client_asset_id)||!s.identifier(value.complete_command_id)||typeof value.local_path!=='string'||!value.local_path.trim()||!['application/pdf','image/jpeg','image/png'].includes(value.mime)||!Number.isSafeInteger(value.size)||value.size<1||value.size>20_000_000)throw Error('检测原件未完整保存或不属于当前账号公司，请重新选择');return value}
function saved(value,body,id){if(body.schema_version===2&&(!value||value.schema_version!==2))throw Error('多样本保存回执未确认，请核对原请求');if(!value||!s.identifier(value.document_id)||id&&value.document_id!==id||value.version!==body.expected_version+1||value.current_version!==value.version||value.review_status!=='NONE'||typeof value.replayed!=='boolean')throw Error('检测资料保存回执待确认，请继续原请求');return value}
function target(catalog,unitId,batchId){if(!!unitId===!!batchId)return null;if(unitId)return catalog.unit_options.find(row=>row.unit_id===unitId)||null;return catalog.batch_options.find(row=>row.batch_id===batchId)||null}
function editableTarget(catalog,unitId,batchId){const row=target(catalog,unitId,batchId);return row&&row.can_edit_lab===true?row:null}
function allowedTarget(catalog,unitId,batchId,original,canEditOriginal){return!!editableTarget(catalog,unitId,batchId)||!!(canEditOriginal&&original&&(original.unit_id||original.batch_id)&&(original.unit_id||'')===(unitId||'')&&(original.batch_id||'')===(batchId||''))}
module.exports={precisions,allowedTarget,editableTarget,sampleFields,resultFields,emptySample,emptyResult,result,sample,mime,file,saved,target,nullable}
const v2=require('./lab-v2')
module.exports.v2=v2
module.exports.readLab=v2.readLab
