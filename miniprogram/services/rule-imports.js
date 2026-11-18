const {displayError}=require('./labels')
const {time}=require('./overview')
const names={QUEUED:'等待文字提取',RUNNING:'正在提取文字',READY:'原文已就绪',TEXT_REQUIRED:'缺少文字层',FAILED:'提取未完成',CANCELLED:'已取消提取',NEEDS_REVIEW:'待逐条核对',SKIPPED:'已跳过',DRAFT_CREATED:'已生成草稿'}
function canRead(f){const p=f.permissions();return !!(p['iot.alert_imports.read']||p['iot.alert_imports.edit'])}
function canEdit(f){return !!f.permissions()['iot.alert_imports.edit']}
function requireRead(f){if(!canRead(f))throw Error('暂无预警资料读取权限')}
function document(row){if(!row||typeof row.import_id!=='string'||typeof row.asset_id!=='string'||!Number.isSafeInteger(row.version)||!names[row.state])throw Error('资料回执待确认，请继续原请求');return {...row,stateText:names[row.state],error_message:row.error_message?displayError(row.error_message,'文字提取暂未完成，请核对资料后重试'):row.error_message}}
function candidate(row){if(!row||typeof row.candidate_id!=='string'||!Number.isSafeInteger(row.version)||!names[row.state]||!row.definition||Array.isArray(row.definition)||!Array.isArray(row.unresolved)||!Array.isArray(row.source_refs))throw Error('候选回执待确认，请继续原请求');return {...row,stateText:names[row.state]}}
function history(rows){if(!Array.isArray(rows))throw Error('候选历史未完整读取');return rows.map(row=>({...row,stateText:names[row.state]||'状态待核对',changedText:time(row.changed_at)}))}
const numeric=new Set(['metric_code','alignment_seconds','window_seconds','minimum_samples','max_gap_seconds','minimum_coverage_percent','baseline_version','forecast_hours','sustain_seconds','recovery_seconds','stale_after_seconds'])
function draft(value){if(Array.isArray(value))return value.map(draft);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k,v])=>k!=='rule_id'&&v!==''&&v!==undefined).map(([k,v])=>[k,numeric.has(k)&&/^-?\d+(?:\.\d+)?$/.test(String(v))?Number(v):draft(v)]));return value}
function known(error){return error.status>=400&&error.status<500&&![408,429].includes(error.status)}
module.exports={names,canRead,canEdit,requireRead,document,candidate,history,draft,known}
