const clock = require('./record-time')
const { displayError } = require('./labels')
const object = value => !!value && typeof value === 'object' && !Array.isArray(value)
const text = value => typeof value === 'string' && value.length > 0
const integer = value => Number.isSafeInteger(value) && value >= 0
const identifier = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const nullableId = value => value === null || identifier(value)
const permissionKeys = ['can_read', 'can_generate', 'can_download', 'can_read_lab', 'can_edit_lab', 'can_read_standards', 'can_configure_standards']
const jobs = { PENDING: '等待生成', RUNNING: '正在生成', SUCCEEDED: '已生成', FAILED: '生成失败' }
const outcomes = { PASS: '符合', FAIL: '不符合', INSUFFICIENT: '资料不足' }
const qualifiers = [{ code: 'VALUE', name: '明确数值' }, { code: 'LT', name: '小于' }, { code: 'LE', name: '不大于' }, { code: 'GT', name: '大于' }, { code: 'GE', name: '不小于' }, { code: 'NOT_DETECTED', name: '未检出' }, { code: 'UNREADABLE', name: '未识别' }, { code: 'MISSING', name: '未提供' }]
function invalid(message = '报告资料未完整读取，请重新读取') { throw new Error(message) }
function permissions(value) { if (!object(value) || permissionKeys.some(key => typeof value[key] !== 'boolean')) invalid('报告权限未完整读取，请重新读取'); return value }
function date(value, optional = false) {
  if (optional && (value === null || value === '')) return true
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  try { clock.advanced(value + 'T12:00:00Z'); return true } catch (_) { return false }
}
function options(value) {
  if (!object(value) || !Array.isArray(value.unit_options) || !Array.isArray(value.batch_options)) invalid('报告对象目录未完整读取，请重试')
  permissions(value.permissions)
  if (value.unit_options.some(row => !object(row) || !identifier(row.unit_id) || !identifier(row.station_id) || typeof row.can_generate!=='boolean' || typeof row.can_edit_lab!=='boolean' || !(row.code === null || typeof row.code === 'string') || !text(row.name) || typeof row.base_name !== 'string' || !(row.business_timezone === null || text(row.business_timezone)) || !(row.timezone_version === null || integer(row.timezone_version))) || new Set(value.unit_options.map(row => row.unit_id)).size !== value.unit_options.length) invalid('报告塘口目录未完整读取，请重试')
  if (value.batch_options.some(row => !object(row) || !identifier(row.batch_id) || typeof row.can_generate!=='boolean' || typeof row.can_edit_lab!=='boolean' || !text(row.batch_code) || !Array.isArray(row.unit_ids) || !row.unit_ids.every(identifier) || !['ACTIVE', 'COMPLETED'].includes(row.status) || !date(row.start_date, true) || !date(row.end_date, true)) || new Set(value.batch_options.map(row => row.batch_id)).size !== value.batch_options.length) invalid('报告批次目录未完整读取，请重试')
  return { ...value, unit_options: value.unit_options.map(row => ({ ...row, choiceLabel: [row.base_name, row.name].filter(Boolean).join(' · '),zoneLabel:clock.zoneLabel(row.business_timezone) })), batch_options: value.batch_options.map(row => ({ ...row, choiceLabel: [row.species_name, row.batch_code].filter(Boolean).join(' · ') })) }
}
function report(value) {
  if (!object(value) || !identifier(value.report_id) || !['POND_PERIOD', 'BATCH'].includes(value.report_type) || !text(value.title) || !nullableId(value.unit_id) || !nullableId(value.batch_id) || !Array.isArray(value.unit_ids) || !value.unit_ids.every(identifier) || !date(value.date_from) || !date(value.date_to) || !text(value.time_zone) || !(value.latest_version === null || integer(value.latest_version) && value.latest_version > 0) || typeof value.pending_update !== 'boolean') invalid()
  if (!['PENDING','RUNNING','FAILED','CURRENT'].includes(value.update_state) || !nullableId(value.current_job_id) || !nullableId(value.last_job_id) || typeof value.update_error !== 'string') invalid('报告更新状态未完整读取，请重试')
  if(Object.prototype.hasOwnProperty.call(value,'awaiting_batch_completion')&&typeof value.awaiting_batch_completion!=='boolean'||Object.prototype.hasOwnProperty.call(value,'batch_status')&&value.batch_status!==null&&!['PLANNED','ACTIVE','COMPLETED','CANCELLED'].includes(value.batch_status))invalid('批次报告等待状态未完整读取，请重新读取')
  return { ...value, typeLabel: value.report_type === 'BATCH' ? '批次报告' : '塘口报告', periodLabel: value.date_from + ' 至 ' + value.date_to, zoneLabel: clock.zoneLabel(value.time_zone), stateLabel: value.awaiting_batch_completion===true?'仍在养，完整报告待再次结批':{PENDING:value.latest_version?'等待生成新版':'等待生成',RUNNING:value.latest_version?'正在生成新版':'正在生成',FAILED:value.latest_version?'新版生成失败':'生成失败',CURRENT:value.latest_version?'正式版':'正在准备'}[value.update_state], errorLabel:value.update_error?displayError({message:value.update_error},'新版生成暂未完成，请重新读取'):'' }
}
function page(value, parser = row => row) {
  if (!object(value) || !Array.isArray(value.items) || typeof value.has_more !== 'boolean' || value.has_more && !text(value.next_cursor)) invalid('报告列表分页未完整读取，请重试')
  return { ...value, items: value.items.map(parser) }
}
function job(value, expected = {}) {
  if (!object(value) || !identifier(value.job_id) || !identifier(value.report_id) || !Object.prototype.hasOwnProperty.call(jobs, value.status) || expected.job_id && value.job_id !== expected.job_id || expected.report_id && value.report_id !== expected.report_id) invalid('生成任务回执不匹配，请重新读取')
  return { ...value, stateLabel: jobs[value.status], errorLabel: value.error ? displayError({ message: value.error }, '报告生成暂未完成，请稍后重新读取') : '' }
}
function created(value) {
  if (!object(value) || !identifier(value.report_id) || !identifier(value.job_id) || !Object.prototype.hasOwnProperty.call(jobs, value.status) || typeof value.replayed !== 'boolean') invalid('生成请求回执尚未确认，请继续原请求')
  return value
}
function preview(value) {
  if (!object(value) || value.available !== true || !object(value.counts) || ['production_records', 'photos', 'lab_documents'].some(key => !integer(value.counts[key])) || !(value.counts.valid_samples === null || integer(value.counts.valid_samples)) || !Array.isArray(value.issues)) invalid('资料预览未完整读取，请重试')
  return value
}
function observedEnvironment(value) {
 if(value===undefined)return value
 const error=()=>invalid('报告环境实测未完整读取或数据不一致，请重新读取'),numeric=v=>v===null||typeof v==='string'&&/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v)
 const totals=(row,validKey,excludedKey)=>object(row)&&integer(row.sample_count)&&integer(row[validKey])&&row[validKey]<=row.sample_count&&(!excludedKey||integer(row[excludedKey])&&row[validKey]+row[excludedKey]===row.sample_count)
 const instant=v=>{if(v===null)return true;try{clock.advanced(v);return true}catch(_){return false}}
 const values=row=>totals(row,'valid_count','excluded_count')&&['minimum','maximum','mean','range'].every(key=>numeric(row[key]))&&(numeric(row.last_value)||typeof row.last_value==='number'&&Number.isFinite(row.last_value))&&instant(row.last_at)
 if(!object(value)||!['CONFIGURED_GOVERNED_ENVIRONMENT_METRICS','CONFIGURED_NINE_WEATHER_METRICS'].includes(value.scope)||!totals(value,'valid_samples')||!text(value.basis)||!Array.isArray(value.stations))error()
 let count=0,valid=0;const stations=new Set()
 for(const station of value.stations){if(!object(station)||!identifier(station.station_id)||stations.has(station.station_id)||!text(station.station_name)||!totals(station,'valid_samples','excluded_samples')||!['AVAILABLE','NO_CONFIGURED_SOURCE','NO_PROVABLE_OBSERVATIONS','NO_VALID_OBSERVATIONS'].includes(station.state)||!['COMPLETE','PARTIAL','NOT_CONFIGURED'].includes(station.source_coverage_state)||!['KNOWN','TIME_ZONE_UNKNOWN'].includes(station.daily_state)||!(station.business_timezone===null||text(station.business_timezone))||!['REPORT_SNAPSHOT','UNKNOWN_REPORT_TIME_ZONE','UNKNOWN_MULTIBASE_TIME_ZONES'].includes(station.time_zone_basis)||!Array.isArray(station.channels))error()
  if(station.state==='AVAILABLE'&&station.valid_samples===0||station.state!=='AVAILABLE'&&station.valid_samples>0||station.time_zone_basis==='REPORT_SNAPSHOT'&&station.business_timezone===null)error()
  if(station.daily_state==='KNOWN'&&(!station.business_timezone||station.time_zone_basis!=='REPORT_SNAPSHOT')||station.daily_state==='TIME_ZONE_UNKNOWN'&&station.business_timezone!==null)error()
  stations.add(station.station_id);let stationCount=0,stationValid=0;const channels=new Set()
  for(const row of station.channels){if(!object(row)||!text(row.key)||channels.has(row.key)||!text(row.label)||!text(row.unit)||!values(row)||!['SAMPLE_VALUES','RAW_LAST_ONLY'].includes(row.statistic_kind)||!text(row.statistic_note)||!object(row.excluded_reasons)||Object.values(row.excluded_reasons).some(v=>!integer(v))||Object.values(row.excluded_reasons).reduce((sum,n)=>sum+n,0)!==row.excluded_count||!Array.isArray(row.daily))error()
   channels.add(row.key);stationCount+=row.sample_count;stationValid+=row.valid_count
   if(station.daily_state==='TIME_ZONE_UNKNOWN'&&row.daily.length)error()
   for(const day of row.daily){if(!object(day)||!date(day.date)||!values(day)||!Array.isArray(day.hours)||day.hours.some(hour=>!object(hour)||!text(hour.name)||!values(hour))||day.hours.reduce((sum,hour)=>sum+hour.sample_count,0)!==day.sample_count||day.hours.reduce((sum,hour)=>sum+hour.valid_count,0)!==day.valid_count)error()}
   if(station.daily_state==='KNOWN'&&(row.daily.reduce((sum,day)=>sum+day.sample_count,0)!==row.sample_count||row.daily.reduce((sum,day)=>sum+day.valid_count,0)!==row.valid_count))error()
  }
  if(stationCount!==station.sample_count||stationValid!==station.valid_samples)error();count+=stationCount;valid+=stationValid
 }
 if(count!==value.sample_count||valid!==value.valid_samples)error();return value
}
function version(value, expected = {}, metadata = false) {
  if (!object(value) || !identifier(value.report_id) || !integer(value.version) || value.version < 1 || value.status !== 'FORMAL' || !text(value.title) || !date(value.date_from) || !date(value.date_to) || !text(value.time_zone) || !identifier(value.asset_id) || !['pdf_sha256', 'sources_sha256', 'content_sha256'].every(key => typeof value[key] === 'string' && /^[a-f0-9]{64}$/i.test(value[key])) || expected.report_id && value.report_id !== expected.report_id || expected.version && value.version !== expected.version) invalid('正式报告版本未完整读取，请重试')
  if (!metadata && object(value.summary)&&object(value.summary.weather)&&Object.prototype.hasOwnProperty.call(value.summary.weather,'observed')) {if(!['AVAILABLE','NO_CONFIGURED_SOURCE','NO_PROVABLE_OBSERVATIONS','NO_VALID_OBSERVATIONS'].includes(value.summary.weather.observed_state))invalid('报告环境实测状态未完整读取，请重新读取');observedEnvironment(value.summary.weather.observed)}
  if (!metadata && (!object(value.summary) || !object(value.narrative) || !Array.isArray(value.narrative.items) || !Array.isArray(value.evidence))) invalid('报告正文未完整读取，请重试')
  if(!metadata&&(!object(value.summary.monitoring)||!Array.isArray(value.summary.monitoring.standard_comparisons)||!object(value.summary.lab)||!Array.isArray(value.summary.lab.results)||value.summary.lab.results.some(row=>!object(row)||!Array.isArray(row.comparisons)||!Object.prototype.hasOwnProperty.call(outcomes,row.outcome))))invalid('报告标准对照未完整读取，请重试')
  return value
}
function detail(value, id, selectedVersion) {
  if (!object(value)) invalid()
  const current = report(value.report); if (current.report_id !== id) invalid('报告对象不匹配，请从列表重新进入')
  permissions(value.permissions)
  return { ...value, report: current, version: value.version === null ? null : version(value.version, { report_id: id, version: selectedVersion }) }
}
function generate(unit, from, to, commandId) {
  if (!unit || !identifier(unit.unit_id)) invalid('请先选择授权塘口')
  if(unit.can_generate!==true)invalid('这口塘仅可查看报告，没有生成权限')
  if (!date(from) || !date(to) || from > to) invalid('请填写正确的起止日期，结束不能早于开始')
  if (!text(unit.business_timezone)) invalid('基地时区尚未配置，请在后台完善后再生成')
  const body = { client_command_id: commandId, report_type: 'POND_PERIOD', unit_id: unit.unit_id, date_from: from, date_to: to }
  if (integer(unit.timezone_version)) body.expected_timezone_version = unit.timezone_version
  return body
}
function query(values = {}) { const pairs = Object.entries(values).filter(([, value]) => value !== '' && value !== null && value !== undefined); return pairs.length ? '?' + pairs.map(([key, value]) => encodeURIComponent(key) + '=' + encodeURIComponent(value)).join('&') : '' }
function createReports(api) { return {
  options: async () => options(await api.get('/quality-report-options')),
  reports: async values => page(await api.get('/quality-reports' + query(values)), report),
  preview: async values => preview(await api.get('/quality-report-preview' + query(values))),
  generate: async body => created(await api.post('/quality-reports', body)),
  detail: async (id, number) => detail(await api.get('/quality-reports/' + encodeURIComponent(id) + (number ? '/versions/' + encodeURIComponent(number) : '')), id, number),
  versions: async (id, cursor) => page(await api.get('/quality-reports/' + encodeURIComponent(id) + '/versions' + query({ cursor })), row => version(row, { report_id: id }, true)),
  job: async (id, reportId) => job(await api.get('/quality-report-jobs/' + encodeURIComponent(id)), { job_id: id, report_id: reportId }),
  labs: async values => { const result = page(await api.get('/lab-documents' + query(values)),labRow); permissions(result.permissions); return result },
  lab: async (id,number) => { const value = await api.get('/lab-documents/' + encodeURIComponent(id)+(number?'/versions/'+encodeURIComponent(number):'')); if (!object(value) || typeof value.can_open_original!=='boolean' || !object(value.document) || value.document.document_id !== id || !object(value.version) || value.version.document_id !== id || !integer(value.document.current_version) || !integer(value.version.version)||value.version.version<1 || (number?value.version.version!==number||value.document.current_version<number||typeof value.is_historical!=='boolean':value.version.version!==value.document.current_version)) invalid('检测资料未完整读取，请重试'); labVersion(value.version); permissions(value.permissions); return value },
  saveLab: (id, body) => api.post('/lab-documents' + (id ? '/' + encodeURIComponent(id) + '/versions' : ''), body)
  ,receipt: id => api.get('/sync/receipts/'+encodeURIComponent(id))
} }
function known(error) { return !!error && [400,409,413,415,422].includes(error.status) }
function amount(value, unit = '') { return value === null || value === undefined || value === '' ? '未提供' : String(value) + unit }
function outcome(value) { return Object.prototype.hasOwnProperty.call(outcomes, value) ? outcomes[value] : '结论待核对' }
function at(value, zone) { if (!value) return '未提供'; const result = clock.inspect(value, zone); return result.display ? result.display + ' ' + result.zoneLabel : '时间待核对' }
function labRow(row){if(!object(row)||!identifier(row.document_id)||!text(row.title)||!nullableId(row.unit_id)||!nullableId(row.batch_id)||!integer(row.current_version)||row.current_version<1||!['ACTIVE','INACTIVE'].includes(row.status))invalid('检测资料列表未完整读取，请重试');return{...row,stateLabel:row.status==='ACTIVE'?'直接引用':'已停用'}}
function labVersion(row){if(!object(row)||!identifier(row.asset_id)||!text(row.title)||!object(row.sample)||!Array.isArray(row.results)||!object(row.asset)||row.asset.asset_id!==row.asset_id||!['application/pdf','image/jpeg','image/png'].includes(row.asset.content_type)||!integer(row.asset.byte_size)||row.asset.byte_size<1||!/^[a-f0-9]{64}$/i.test(row.asset.sha256||'')||!(row.asset.filename===null||typeof row.asset.filename==='string'))invalid('检测原件资料未完整读取，请重试');return row}
function evidenceRoute(row){if(!row||row.can_open!==true||typeof row.path!=='string')return'';const match=/^\/(records|photos|lab-documents)\/([0-9a-f-]{36})(?:\/versions\/([1-9]\d*))?$/i.exec(row.path);if(!match||!identifier(match[2])||match[1]==='lab-documents'&&!match[3])return'';if(match[3]&&(match[1]!=='lab-documents'||!Number.isSafeInteger(Number(match[3]))||row.source_version!==Number(match[3])))return'';return({records:'/pages/edit/index',photos:'/pages/gallery/detail/index','lab-documents':'/pages/reports/materials/edit/index'})[match[1]]+'?id='+encodeURIComponent(match[2])+(match[3]?'&version='+match[3]:'')}
const later=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id)
function knownOffline(platform){return new Promise(resolve=>{try{platform.getNetworkType({success:value=>resolve(!!value&&value.networkType==='none'),fail:()=>resolve(false)})}catch(_){resolve(false)}})}
module.exports = { createReports, options, report, page, job, created, preview, version, detail, generate, date, query, known, amount, outcome, at, qualifiers, permissions, identifier,observedEnvironment,labRow,labVersion,evidenceRoute,later,cancel,knownOffline }
