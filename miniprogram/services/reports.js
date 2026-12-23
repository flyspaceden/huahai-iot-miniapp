const clock = require('./record-time')
const { displayError } = require('./labels')
const category = require('./lab-category')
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
function selection(value) {
 if(value===undefined||value===null)return undefined
 if(!object(value)||!['PREVIOUS_EQUAL_DAYS','CUSTOM'].includes(value.mode)||Object.keys(value).some(key=>!['mode','date_from','date_to'].includes(key)))invalid('对比期设置未完整读取，请重新核对')
 if(value.mode==='CUSTOM'){if(!date(value.date_from)||!date(value.date_to)||value.date_from>value.date_to)invalid('请选择对比期起止日期，结束不能早于开始');return{mode:'CUSTOM',date_from:value.date_from,date_to:value.date_to}}
 if(value.date_from!=null||value.date_to!=null)invalid('上一等长时段不接受自选日期')
 return{mode:'PREVIOUS_EQUAL_DAYS'}
}
function comparisonWindow(value){if(!object(value)||!text(value.time_zone))invalid('时段对比范围未完整读取，请重新读取');try{clock.advanced(value.time_from);clock.advanced(value.time_to)}catch(_){invalid('时段对比时间未完整读取，请重新读取')}if(Date.parse(value.time_from)>=Date.parse(value.time_to))invalid('时段对比范围不正确，请重新读取');return value}
function comparisonSpec(value){if(!object(value)||value.version!==1||!date(value.date_from)||!date(value.date_to)||value.date_from>value.date_to||!selection(value.selector))invalid('对比期范围未完整读取，请重新读取');comparisonWindow(value);return value}
function periodComparison(value){
 const num=v=>v==null||typeof v==='string'&&/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v),notes=v=>Array.isArray(v)&&v.every(row=>object(row)&&typeof row.message==='string')
 const side=v=>v===null||object(v)&&integer(v.sample_count)&&integer(v.valid_count)&&integer(v.excluded_count)&&v.valid_count+v.excluded_count===v.sample_count&&['minimum','maximum','mean','range'].every(key=>num(v[key]))&&(num(v.last_value)||typeof v.last_value==='number'&&Number.isFinite(v.last_value))
 const states=['MATCHED','UNPAIRED','NO_VALID_SAMPLES','RAW_ONLY','STATISTICS_UNKNOWN','VALUES_UNKNOWN']
 const channel=v=>object(v)&&text(v.key)&&text(v.label)&&states.includes(v.state)&&side(v.current)&&side(v.reference)&&object(v.differences)&&Object.values(v.differences).every(num)&&notes(v.notes)
 const alert=v=>object(v)&&['involved','forecast','newly_triggered','continuing'].every(key=>integer(v[key]))
 if(!object(value)||!['READY','PARTIAL','INSUFFICIENT'].includes(value.state)||!object(value.windows)||!identifier(value.windows.current&&value.windows.current.unit_id)||value.windows.current.unit_id!==(value.windows.reference||{}).unit_id||value.windows.current.time_zone!==value.windows.reference.time_zone||!Array.isArray(value.water)||!value.water.every(channel)||!Array.isArray(value.environment)||!value.environment.every(channel)||!Array.isArray(value.production)||value.production.some(row=>!object(row)||!text(row.field)||!text(row.label)||!['RECORDED_ONLY','NO_RECORDS','UNKNOWN_UNIT','UNKNOWN'].includes(row.state)||!['current','reference','difference','percentage'].every(key=>num(row[key]))||!notes(row.notes))||!object(value.alerts)||!alert(value.alerts.current)||!alert(value.alerts.reference)||!integer(value.alerts.shared_event_count)||!notes(value.alerts.notes)||!notes(value.limitations))invalid('时段对比资料未完整读取，请重新读取')
 comparisonWindow(value.windows.current);comparisonWindow(value.windows.reference);try{clock.advanced(value.data_cutoff_at)}catch(_){invalid('对比资料截止未完整读取，请重新读取')}return value
}
// 系统编的批次号是一长串，光看它分不清：写上品种、在哪口塘、哪天开始，按塘名也搜得到
function batchLabel(row, units) {
  const names = units.filter(unit => row.unit_ids.includes(unit.unit_id)).map(unit => unit.name), code = row.batch_code
  return [row.species_name, names.length > 3 ? names.slice(0, 3).join('、') + '等 ' + names.length + ' 口' : names.join('、'), (row.start_date || '').slice(0, 10),
    '批次 ' + (code.startsWith('FARM-') ? code.slice(-8) : code), row.status === 'COMPLETED' ? '已结束' : ''].filter(Boolean).join(' · ')
}
function options(value) {
  if (!object(value) || !Array.isArray(value.unit_options) || !Array.isArray(value.batch_options)) invalid('报告对象目录未完整读取，请重试')
  permissions(value.permissions)
  if (value.unit_options.some(row => !object(row) || !identifier(row.unit_id) || !identifier(row.station_id) || typeof row.can_generate!=='boolean' || typeof row.can_edit_lab!=='boolean' || !(row.code === null || typeof row.code === 'string') || !text(row.name) || typeof row.base_name !== 'string' || !(row.business_timezone === null || text(row.business_timezone)) || !(row.timezone_version === null || integer(row.timezone_version))) || new Set(value.unit_options.map(row => row.unit_id)).size !== value.unit_options.length) invalid('报告塘口目录未完整读取，请重试')
  // 单元类型：旧后端不带；带了必须是文字（塘口 POND / 地块 FIELD）
  if (value.unit_options.some(row => row.unit_type !== undefined && row.unit_type !== null && typeof row.unit_type !== 'string')) invalid('报告对象目录未完整读取，请重试')
  if (value.batch_options.some(row => !object(row) || !identifier(row.batch_id) || typeof row.can_generate!=='boolean' || typeof row.can_edit_lab!=='boolean' || !text(row.batch_code) || !Array.isArray(row.unit_ids) || !row.unit_ids.every(identifier) || !['ACTIVE', 'COMPLETED'].includes(row.status) || !date(row.start_date, true) || !date(row.end_date, true)) || new Set(value.batch_options.map(row => row.batch_id)).size !== value.batch_options.length) invalid('报告批次目录未完整读取，请重试')
  return { ...value, unit_options: value.unit_options.map(row => ({ ...row, choiceLabel: row.unit_type ? category.unitOptionLabel(row) : [row.base_name, row.name].filter(Boolean).join(' · '),zoneLabel:clock.zoneLabel(row.business_timezone) })), batch_options: value.batch_options.map(row => ({ ...row, choiceLabel: batchLabel(row, value.unit_options) })) }
}
function report(value) {
  if(object(value)&&value.comparison!==undefined)comparisonSpec(value.comparison)
  if (!object(value) || !identifier(value.report_id) || !['POND_PERIOD', 'BATCH'].includes(value.report_type) || !text(value.title) || !nullableId(value.unit_id) || !nullableId(value.batch_id) || !Array.isArray(value.unit_ids) || !value.unit_ids.every(identifier) || !date(value.date_from) || !date(value.date_to) || !text(value.time_zone) || !(value.latest_version === null || integer(value.latest_version) && value.latest_version > 0) || typeof value.pending_update !== 'boolean') invalid()
  if (!['PENDING','RUNNING','FAILED','CURRENT'].includes(value.update_state) || !nullableId(value.current_job_id) || !nullableId(value.last_job_id) || typeof value.update_error !== 'string') invalid('报告更新状态未完整读取，请重试')
  if(Object.prototype.hasOwnProperty.call(value,'awaiting_batch_completion')&&typeof value.awaiting_batch_completion!=='boolean'||Object.prototype.hasOwnProperty.call(value,'batch_status')&&value.batch_status!==null&&!['PLANNED','ACTIVE','COMPLETED','CANCELLED'].includes(value.batch_status))invalid('批次报告等待状态未完整读取，请重新读取')
  return { ...value, typeLabel: value.report_type === 'BATCH' ? '批次报告' : '塘口报告', periodLabel: value.date_from + ' 至 ' + value.date_to, zoneLabel: clock.zoneLabel(value.time_zone), stateLabel: value.awaiting_batch_completion===true?'仍在养，完整报告待再次结批':{PENDING:value.latest_version?'等待生成新版':'等待生成',RUNNING:value.latest_version?'正在生成新版':'正在生成',FAILED:value.latest_version?'新版生成失败':'生成失败',CURRENT:value.latest_version?'正式版':'正在准备'}[value.update_state], errorLabel:value.update_error?displayError({message:value.update_error},'新版生成暂未完成，请重新读取'):'' }
}
// 按页码取的带总数、没有游标；按游标取的还有下一页就必须给游标
function page(value, parser = row => row) {
  if (!object(value) || !Array.isArray(value.items) || typeof value.has_more !== 'boolean' || value.has_more && !text(value.next_cursor) && !integer(value.total)) invalid('报告列表分页未完整读取，请重试')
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
  if(object(value)&&value.comparison!==undefined)comparisonSpec(value.comparison)
  if(object(value)&&value.current_period!==undefined)comparisonWindow(value.current_period)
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
  if(!metadata&&object(value)&&object(value.summary)&&value.summary.comparison!==undefined)periodComparison(value.summary.comparison)
  if (!object(value) || !identifier(value.report_id) || !integer(value.version) || value.version < 1 || value.status !== 'FORMAL' || !text(value.title) || !date(value.date_from) || !date(value.date_to) || !text(value.time_zone) || !identifier(value.asset_id) || !['pdf_sha256', 'sources_sha256', 'content_sha256'].every(key => typeof value[key] === 'string' && /^[a-f0-9]{64}$/i.test(value[key])) || expected.report_id && value.report_id !== expected.report_id || expected.version && value.version !== expected.version) invalid('正式报告版本未完整读取，请重试')
  if (!metadata && object(value.summary)&&object(value.summary.weather)&&Object.prototype.hasOwnProperty.call(value.summary.weather,'observed')) {if(!['AVAILABLE','NO_CONFIGURED_SOURCE','NO_PROVABLE_OBSERVATIONS','NO_VALID_OBSERVATIONS'].includes(value.summary.weather.observed_state))invalid('报告环境实测状态未完整读取，请重新读取');observedEnvironment(value.summary.weather.observed)}
  if (!metadata && (!object(value.summary) || !object(value.narrative) || !Array.isArray(value.narrative.items) || !Array.isArray(value.evidence))) invalid('报告正文未完整读取，请重试')
  if(!metadata&&(!object(value.summary.monitoring)||!Array.isArray(value.summary.monitoring.standard_comparisons)||!object(value.summary.lab)||!Array.isArray(value.summary.lab.results)||value.summary.lab.results.some(row=>!object(row)||!Array.isArray(row.comparisons)||!Object.prototype.hasOwnProperty.call(outcomes,row.outcome))))invalid('报告标准对照未完整读取，请重试')
  if(!metadata){
   const lab=value.summary.lab,docs=lab.documents||[]
   const key=row=>row.document_id+':'+row.document_version+(row.sample_id?':'+row.sample_id:'')
   const ref=row=>object(row)&&((row.sample_id===undefined&&row.sample_version===undefined)||(identifier(row.sample_id)&&integer(row.sample_version)&&row.sample_version>0&&identifier(row.document_id)&&integer(row.document_version)&&row.document_version>0))
   if(!Array.isArray(docs)||!docs.every(ref)||new Set(docs.map(key)).size!==docs.length||!lab.results.every(row=>ref(row)&&(!row.sample_id||docs.some(doc=>key(doc)===key(row)))))invalid('报告样本关联未完整读取，请重新读取')
  }
  return value
}
function detail(value, id, selectedVersion) {
  if (!object(value)) invalid()
  const current = report(value.report); if (current.report_id !== id) invalid('报告对象不匹配，请从列表重新进入')
  permissions(value.permissions)
  return { ...value, report: current, version: value.version === null ? null : version(value.version, { report_id: id, version: selectedVersion }) }
}
function generate(unit, from, to, commandId, comparison) {
  if (!unit || !identifier(unit.unit_id)) invalid('请先选择授权塘口')
  if(unit.can_generate!==true)invalid('这口塘仅可查看报告，没有生成权限')
  if (!date(from) || !date(to) || from > to) invalid('请填写正确的起止日期，结束不能早于开始')
  if (!text(unit.business_timezone)) invalid('基地时区尚未配置，请在后台完善后再生成')
  const body = { client_command_id: commandId, report_type: 'POND_PERIOD', unit_id: unit.unit_id, date_from: from, date_to: to }
  if (integer(unit.timezone_version)) body.expected_timezone_version = unit.timezone_version
  const chosen=selection(comparison);if(chosen)body.comparison=chosen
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
  // AI 分析报告列表（公司开通后才有内容）；原样返回，由 ai-report-view 整理
  ,aiReports: () => api.get('/ai-reports')
} }
function known(error) { return !!error && [400,409,413,415,422].includes(error.status) }
function amount(value, unit = '') { return value === null || value === undefined || value === '' ? '未提供' : String(value) + unit }
function outcome(value) { return Object.prototype.hasOwnProperty.call(outcomes, value) ? outcomes[value] : '结论待核对' }
function at(value, zone) { if (!value) return '未提供'; const result = clock.inspect(value, zone); return result.display ? [result.display, result.zoneLabel].filter(Boolean).join(' ') : '时间待核对' }
// 分类与归属：旧资料不带这些字段，按 检测报告 + 本塘 显示；带了就必须是合法值
function labRow(row){const has=key=>object(row)&&row[key]!==undefined&&row[key]!==null;if(!object(row)||!identifier(row.document_id)||!text(row.title)||!nullableId(row.unit_id)||!nullableId(row.batch_id)||!integer(row.current_version)||row.current_version<1||!['ACTIVE','INACTIVE'].includes(row.status)||has('category')&&!category.CATEGORIES.includes(row.category)||has('scope_level')&&!category.SCOPES.includes(row.scope_level)||has('station_ids')&&(!Array.isArray(row.station_ids)||!row.station_ids.every(identifier))||has('valid_until')&&!date(row.valid_until))invalid('检测资料列表未完整读取，请重试')
 const kind=category.categoryOf(row.category),scope=category.scopeOf(row.scope_level),validUntil=kind==='QUALIFICATION'&&has('valid_until')?row.valid_until:null
 return{...row,category:kind,scope_level:scope,station_ids:has('station_ids')?row.station_ids:[],valid_until:validUntil,stateLabel:row.status==='ACTIVE'?'直接引用':'已停用',categoryLabel:category.CATEGORY_LABELS[kind],scopeLabel:category.SCOPE_LABELS[scope],expired:category.isExpired(validUntil,category.shanghaiToday())}}
function labVersion(row){if(!object(row)||!identifier(row.asset_id)||!text(row.title)||!object(row.sample)||!Array.isArray(row.results)||!object(row.asset)||row.asset.asset_id!==row.asset_id||!['application/pdf','image/jpeg','image/png'].includes(row.asset.content_type)||!integer(row.asset.byte_size)||row.asset.byte_size<1||!/^[a-f0-9]{64}$/i.test(row.asset.sha256||'')||!(row.asset.filename===null||typeof row.asset.filename==='string'))invalid('检测原件资料未完整读取，请重试');return row}
function evidenceRoute(row){
 if(!row||row.can_open!==true||typeof row.path!=='string')return''
 const record=/^\/records\/([0-9a-f-]{36})\?revision_id=([0-9a-f-]{36})$/i.exec(row.path)
 if(record)return identifier(record[1])&&identifier(record[2])&&row.source_id===record[1]&&row.revision_id===record[2]&&['PRODUCTION','INVENTORY'].includes(row.kind)?'/pages/edit/index?id='+record[1]+'&revision_id='+record[2]:''
 const match=/^\/(photos|lab-documents)\/([0-9a-f-]{36})(?:\/versions\/([1-9]\d*))?$/i.exec(row.path)
 if(!match||!identifier(match[2])||match[1]==='lab-documents'&&!match[3])return''
 if(match[3]&&(match[1]!=='lab-documents'||!Number.isSafeInteger(Number(match[3]))||row.source_version!==Number(match[3])))return''
 return(match[1]==='photos'?'/pages/gallery/detail/index':'/pages/reports/materials/edit/index')+'?id='+encodeURIComponent(match[2])+(match[3]?'&version='+match[3]:'')
}
const later=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id)
function knownOffline(platform){return new Promise(resolve=>{try{platform.getNetworkType({success:value=>resolve(!!value&&value.networkType==='none'),fail:()=>resolve(false)})}catch(_){resolve(false)}})}
module.exports = { selection,comparisonSpec,comparisonWindow,periodComparison,createReports, options, report, page, job, created, preview, version, detail, generate, date, query, known, amount, outcome, at, qualifiers, permissions, identifier,observedEnvironment,labRow,labVersion,evidenceRoute,later,cancel,knownOffline }
