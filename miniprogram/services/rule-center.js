const {zoneLabel}=require('./record-time')
const {time}=require('./overview')
const {telemetrySourceNames,qualityNames,calibrationNames}=require('./labels')
const stateNames={CONFIRMED:'已确认',RESOLVED:'已核实',UNPROVEN:'依据待核',CONFLICT:'存在冲突',DRAFT:'草稿',ENABLED:'已启用',DISABLED:'已停用',CANDIDATE:'待核对',UNKNOWN:'无法判断',TRUE:'满足',FALSE:'不满足',AVAILABLE:'可判断',CONFIGURATION_REQUIRED:'来源待配置',NOT_CONFIGURED:'未接入',COMPLETED:'已完成'}
const sourceNames={WATER:'水质实测',WEATHER_OBSERVED:'气象实测',WEATHER_FORECAST:'天气预报'}
const statistics=[{code:'LATEST',name:'最新值'},{code:'MAX',name:'窗口最高值'},{code:'MIN',name:'窗口最低值'},{code:'DAY_RANGE',name:'当日振幅'},{code:'RANGE',name:'滚动窗口振幅'},{code:'CHANGE',name:'窗口首末变化'},{code:'PERCENT_CHANGE',name:'窗口变化百分比'},{code:'RATE_PER_HOUR',name:'每小时变化率'},{code:'DEVIATION_PERCENT',name:'相对基线偏离百分比'},{code:'SPATIAL_DIFFERENCE',name:'测点差值'}]
const comparisons=[{code:'LT',name:'低于'},{code:'LTE',name:'不高于'},{code:'GT',name:'高于'},{code:'GTE',name:'不低于'}]
const observedMetrics=[41101,41102,41103,41104,41105,41115,41116,41117,41120]
function metricAllowed(source,code,metric){if(metric&&Object.prototype.hasOwnProperty.call(metric,'rule_sources'))return Array.isArray(metric.rule_sources)&&metric.execution_state==='READY'&&metric.rule_sources.includes(source);return source==='WATER'?Number(code)>=41200&&Number(code)<41300:source==='WEATHER_OBSERVED'?observedMetrics.includes(Number(code)):source==='WEATHER_FORECAST'?Number(code)===41101:false}
function metricChoices(node,metrics){const choices=metrics.filter(row=>metricAllowed(node.source,row.code,row));if(node.metric_code!==''&&node.metric_code!==undefined&&!choices.some(row=>row.code===Number(node.metric_code))){const old=metrics.find(row=>row.code===Number(node.metric_code));choices.unshift({code:node.metric_code,label:(old?old.label:'原指标')+'（当前来源不可用）',unit:old?old.unit:'',unavailable:true})}return choices}
function statisticChoices(node){const choices=statistics.filter(row=>(row.code!=='SPATIAL_DIFFERENCE'||node.source==='WATER')&&(node.source!=='WEATHER_FORECAST'||['MIN','MAX','RANGE'].includes(row.code)));if(node.statistic&&!choices.some(row=>row.code===node.statistic))choices.unshift({code:node.statistic,name:((statistics.find(row=>row.code===node.statistic)||{}).name||'原统计方式')+'（当前不可选择）',unavailable:true});return choices}
function conditionUnit(statistic,unit){return ['PERCENT_CHANGE','DEVIATION_PERCENT'].includes(statistic)?'%':statistic==='RATE_PER_HOUR'?(unit?unit+'/小时':'每小时'):unit}
function required(value,label){if(value===undefined||value===null||value==='')throw Error('请填写'+label);return value}
function integer(value,label){required(value,label);if(!/^\d+$/.test(String(value))||!Number.isSafeInteger(Number(value)))throw Error(label+'须为非负整数');return Number(value)}
function decimal(value,label){required(value,label);if(!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(String(value)))throw Error(label+'须为十进制数');return String(value)}
function conditionPayload(node,metrics){
 if(!node||typeof node!=='object')throw Error('请添加判断条件')
 if(node.op==='all'||node.op==='any'){if(!Array.isArray(node.conditions)||!node.conditions.length)throw Error('条件组至少需要一个条件');return {op:node.op,alignment_seconds:integer(node.alignment_seconds,'条件对齐秒数'),conditions:node.conditions.map(child=>conditionPayload(child,metrics))}}
 if(node.op!=='compare')throw Error('判断方式待核对')
 if(!sourceNames[node.source]||!statistics.some(x=>x.code===node.statistic)||!comparisons.some(x=>x.code===node.comparison))throw Error('请选择数据来源、统计方式和比较关系')
 const result={op:'compare',source:node.source,metric_code:integer(node.metric_code,'指标'),statistic:node.statistic,comparison:node.comparison,value:decimal(node.value,'比较值')}
 if(metrics&&!metrics.some(row=>row.code===result.metric_code)||!metricAllowed(node.source,result.metric_code,metrics&&metrics.find(row=>row.code===result.metric_code)))throw Error('该指标不在当前数据来源的可用范围，请核对后选择')
 for(const field of ['point_id','measurement_role','channel_id'])if(node[field])result[field]=node[field]
 if(!['LATEST','DEVIATION_PERCENT','SPATIAL_DIFFERENCE'].includes(node.statistic)){
  if(node.statistic==='DAY_RANGE')result.timezone=required(node.timezone,'基地时区')
  else result.window_seconds=integer(node.window_seconds,'窗口秒数')
  for(const [field,label] of [['minimum_samples','最少样本'],['max_gap_seconds','最大间隔秒数']])result[field]=integer(node[field],label)
  result.minimum_coverage_percent=decimal(node.minimum_coverage_percent,'最低覆盖百分比')
 }
 if(node.statistic==='DEVIATION_PERCENT'){result.baseline_id=required(node.baseline_id,'已确认基线');result.baseline_version=integer(node.baseline_version,'已确认基线版本')}
 if(node.statistic==='SPATIAL_DIFFERENCE'){if(node.source!=='WATER')throw Error('两测点差值只支持同塘水质');if(node.point_id===node.reference_point_id)throw Error('主测点与对照测点不能相同');result.reference_point_id=required(node.reference_point_id,'对照测点');result.point_id=required(node.point_id,'主测点');result.alignment_seconds=integer(node.alignment_seconds,'测点对齐秒数');if(node.reference_channel_id)result.reference_channel_id=node.reference_channel_id;if(node.reference_role)result.reference_role=node.reference_role}
 if(node.source==='WEATHER_FORECAST'){if(Number(node.forecast_hours)!==24)throw Error('本期预报仅支持未来24小时');result.forecast_hours=24}
 return result
}
function definitionPayload(value,metrics){
 const title=String(value.title||'').trim();required(title,'规则名称')
 if(!['WARNING','CRITICAL'].includes(value.severity))throw Error('请选择预警等级')
 if(!Array.isArray(value.unit_ids)||!value.unit_ids.length)throw Error('请选择适用塘口')
 const result={...value,title,condition:conditionPayload(value.condition,metrics)}
 for(const [field,label] of [['sustain_seconds','异常持续秒数'],['recovery_seconds','恢复持续秒数'],['stale_after_seconds','数据有效秒数']])result[field]=integer(value[field],label)
 if(value.time_window){const w=value.time_window;if(!/^\d{2}:\d{2}$/.test(w.start)||!/^\d{2}:\d{2}$/.test(w.end)||!w.timezone)throw Error('请填写完整时段与时区');result.time_window={...w}}
 return result
}
function sameDefinition(a,b){const clean=value=>{if(Array.isArray(value))return value.map(clean);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).filter(key=>key!=='rule_id').sort().map(key=>[key,clean(value[key])]));return value};return JSON.stringify(clean({...a,species_ids:a.species_ids||[],standard_ids:a.standard_ids||[]}))===JSON.stringify(clean({...b,species_ids:b.species_ids||[],standard_ids:b.standard_ids||[]}))}
function ruleView(row){if(!row||!row.rule_id||!Number.isSafeInteger(row.version)||!row.permissions)throw Error('规则返回不完整，请重新读取');return {...row,statusText:stateNames[row.status]||'状态待核对',updatedText:time(row.updated_at),effectiveText:row.effective_at?time(row.effective_at):'当前未启用',hasDraft:!!row.active_definition&&!sameDefinition(row.draft_definition,row.active_definition)}}
function conditionRows(node,metrics=[],depth=0,path='condition'){
 if(!node)return []
 if(node.op==='all'||node.op==='any')return [{path,depth,group:true,title:!(node.conditions||[]).length?'判断条件待填写':node.op==='all'?'全部满足':'任一满足',...node,conditions:undefined},...(node.conditions||[]).flatMap((child,index)=>conditionRows(child,metrics,depth+1,path+'.conditions.'+index))]
 const metric=metrics.find(x=>x.code===Number(node.metric_code));return [{...node,path,depth,group:false,metricName:metric?(metric.label+(metricAllowed(node.source,node.metric_code,metric)?'':'（当前来源不可用）')):node.metric_code?'原指标不可用':'选择指标',metricUnavailable:!!node.metric_code&&(!metric||!metricAllowed(node.source,node.metric_code,metric)),metricOptions:metricChoices(node,metrics),statisticOptions:statisticChoices(node),metricUnit:conditionUnit(node.statistic,metric?metric.unit:''),sourceName:sourceNames[node.source]||'选择来源',statisticName:(statistics.find(x=>x.code===node.statistic)||{}).name||'选择统计方式',comparisonName:(comparisons.find(x=>x.code===node.comparison)||{}).name||'选择比较关系'}]
}
const evidenceStates={...stateNames,ACTIVE:'进行中',OPEN:'进行中',RECOVERED:'已恢复',RETIRED:'规则已变更',READY:'已就绪',STALE:'未更新'}
const lookup=(map,key,fallback)=>Object.prototype.hasOwnProperty.call(map,key)?map[key]:fallback
function evidenceValue(value,field){
 if(['timezone','time_zone','business_timezone','business_timezone_snapshot','capture_timezone'].includes(field))return zoneLabel(value)
 const text=String(value),source={...sourceNames,...telemetrySourceNames},bool={true:'满足',false:'不满足'}
 const enums={quality:[qualityNames,'采集质量待核对'],calibration_state:[calibrationNames,'标定状态待核对'],source_type:[source,'数据来源待核对'],source:[source,'来源待核对'],state:[evidenceStates,'依据状态待核对'],status:[{...evidenceStates,RESOLVED:'已恢复'},'状态待核对'],truth:[{TRUE:'满足',FALSE:'不满足',UNKNOWN:'无法判断',...bool},'判断结果待核对'],satisfied:[bool,'判断结果待核对'],op:[{all:'全部满足',any:'任一满足',compare:'数值比较'},'组合方式待核对'],comparison:[Object.fromEntries(comparisons.map(row=>[row.code,row.name])),'比较关系待核对'],statistic:[Object.fromEntries(statistics.map(row=>[row.code,row.name])),'统计方式待核对']}
 if(Object.prototype.hasOwnProperty.call(enums,field))return lookup(enums[field][0],text,enums[field][1])
 if(field==='reason_code')return missingReason(value)
 if(field==='result'){if(typeof value==='number'||typeof value==='string'&&text.trim()&&Number.isFinite(Number(text)))return text;return lookup({...stateNames,...bool},text,'判断结果待核对')}
 return typeof value==='boolean'?(value?'是':'否'):text
}
function missingReason(value){
 const message=typeof value==='string'?value:value&&typeof value==='object'?[value.message,value.reason,value.reason_code,value.code].find(item=>typeof item==='string')||'':''
 return lookup({NO_OBSERVATIONS:'暂无有效采样',RULE_NOT_APPLICABLE:'当前条件不适用',NO_NEW_SAMPLE:'尚无新的有效采样'},message,/[\u3400-\u9fff]/.test(message)?message:'判断依据待核对')
}
function evidenceRows(value,depth=0,label='依据',field=''){
 if(value===null||value===undefined)return []
 if(Array.isArray(value))return value.flatMap((item,index)=>evidenceRows(item,depth,label?label+' '+(index+1):String(index+1),field))
 if(typeof value==='object')return Object.entries(value).flatMap(([key,item])=>evidenceRows(item,depth+1,lookup({point_profile:'当时测点位置',state:'依据状态',layer:'水层',depth_m:'水面下深度（米）',profile_version:'测点档案版本',actual_at:'位置实际时间',movement_actual_at:'最近移位时间',recorded_at:'登记时间',position_context_at:'位置评价起点',position_valid_until:'位置有效截止',source:'来源',metric_label:'指标',value:'值',current_value:'当前值',threshold:'触发条件',unit:'单位',observed_at:'采样时间',valid_at:'预测时间',issued_at:'预报发布时间',company_rule_version:'生效规则版本',baseline_value:'基线值',triggered_at:'触发时间',recovered_at:'恢复时间',species_name:'品种',stage_name:'阶段',source_label:'养殖来源',measurement_role:'测点角色',point_name:'测点',time_window:'适用时段',timezone:'时区',time_zone:'时区',business_timezone:'基地时区',business_timezone_snapshot:'当时时区',capture_timezone:'拍摄时区',start:'开始',end:'结束',rule_version:'规则版本',active_version:'生效版本',baseline_version:'基线版本',forecast_version:'预报版本',forecast_batch_id:'预报批次',assignment_version:'设备归属版本',standard_version:'标准版本',standard_name:'标准',provenance:'依据',result:'判断结果',status:'状态',reason:'原因',reason_code:'原因',message:'问题',title:'条件',label:'名称',conditions:'条件组',children:'条件组',condition:'条件',truth:'判断结果',missing:'缺失数据',values:'计算结果',alignment_seconds:'对齐秒数',minimum_coverage_percent:'最低覆盖百分比',op:'组合方式',source_type:'数据来源',quality:'采集质量',calibration_state:'标定状态',window_seconds:'窗口秒数',minimum_samples:'最少样本',sample_count:'样本数',coverage_percent:'数据覆盖百分比',issues:'缺口',evaluated_at:'检查时间',definition:'规则',references:'引用依据',version:'版本',comparison:'比较',statistic:'统计方式',satisfied:'是否满足',condition_result:'条件判断',readings:'使用样本',evidence:'证据',applicability:'适用范围',species:'品种',stage:'阶段',source_intakes:'养殖来源',time:'时间',baseline:'基线',forecast:'预报',source_snapshot:'来源快照',rule_snapshot:'规则快照',start_at:'开始时间',end_at:'结束时间'},key,''),key )).filter(x=>x.label)
 if(typeof value==='string'&&['位置实际时间','最近移位时间','登记时间','位置评价起点','位置有效截止'].includes(label))return[{label,value:time(value),depth}]
 const display=field==='missing'?missingReason(value):evidenceValue(value,field)
 return label && display!=='' ? [{label,value:display,depth}] : []
}
function explainConditions(result,metrics=[],depth=0){
 if(!result)return []
 const node=result.condition||result,truth=lookup(stateNames,result.truth,'无法判断')
 if(node.op==='all'||node.op==='any'){const children=result.children||node.conditions||[];return [{label:node.op==='all'?'全部满足':'任一满足',value:truth,depth,group:true},...children.flatMap(child=>explainConditions(child,metrics,depth+1))]}
 const row=conditionRows(node,metrics,depth)[0]||{},facts=(result.values||[]).map(x=>x.value).filter(x=>x!==undefined&&x!==null)
 return [{label:[row.sourceName,row.metricName,row.statisticName,row.comparisonName,node.value,row.metricUnit].filter(Boolean).join(' '),value:truth,depth},...facts.map(value=>({label:'计算值',value:String(value)+' '+(row.metricUnit||''),depth:depth+1})),...(result.missing||[]).map(value=>({label:'无法判断的原因',value:missingReason(value),depth:depth+1}))]
}
function createRuleCenter(api){const id=encodeURIComponent;return {
 overview:query=>api.get('/alert-overview'+(query||'')),rules:()=>api.get('/alert-rules'),rule:key=>api.get('/alert-rules/'+id(key)),versions:key=>api.get('/alert-rules/'+id(key)+'/versions'),
 save:(key,body)=>key?api.request('/alert-rules/'+id(key),{method:'PUT',data:body}):api.post('/alert-rules',body),check:(key,definition)=>api.post('/alert-rules/'+id(key)+'/check',{definition}),activate:(key,body)=>api.post('/alert-rules/'+id(key)+'/activate',body),disable:(key,body)=>api.post('/alert-rules/'+id(key)+'/disable',body),
 plan:key=>api.get('/units/'+id(key)+'/alert-plan'),explanation:key=>api.get('/alert-center/'+id(key)+'/explanation'),simulate:body=>api.post('/alert-simulations',body),simulations:()=>api.get('/alert-simulations'),simulation:key=>api.get('/alert-simulations/'+id(key)),simulationOptions:()=>api.get('/alert-simulation-options'),baselines:()=>api.get('/alert-baselines'),saveBaseline:body=>api.post('/alert-baselines',body),updateBaseline:(key,body)=>api.request('/alert-baselines/'+id(key),{method:'PUT',data:body}),confirmBaseline:(key,body)=>api.post('/alert-baselines/'+id(key)+'/confirm',body),baselineVersions:key=>api.get('/alert-baselines/'+id(key)+'/versions'),weatherSourceOptions:()=>api.get('/weather-source-options'),weatherSources:key=>api.get('/stations/'+id(key)+'/weather-sources'),saveWeatherSources:(key,body)=>api.request('/stations/'+id(key)+'/weather-sources',{method:'PUT',data:body}),forecast:(key,hours)=>api.get('/stations/'+id(key)+'/weather-forecast?horizon_hours='+hours),
 importOptions:()=>api.get('/alert-rule-import-options'),imports:cursor=>api.get('/alert-rule-imports'+(cursor?'?cursor='+id(cursor):'')),import:key=>api.get('/alert-rule-imports/'+id(key)),importPage:(key,page)=>api.get('/alert-rule-imports/'+id(key)+'/pages?page_no='+page),createImport:body=>api.post('/alert-rule-imports',body),extractImport:(key,body)=>api.post('/alert-rule-imports/'+id(key)+'/extract',body),cancelImport:(key,body)=>api.post('/alert-rule-imports/'+id(key)+'/cancel',body),createCandidate:(key,body)=>api.post('/alert-rule-imports/'+id(key)+'/candidates',body),candidate:key=>api.get('/alert-rule-import-candidates/'+id(key)),candidateHistory:(key,cursor)=>api.get('/alert-rule-import-candidates/'+id(key)+'/versions'+(cursor?'?cursor='+id(cursor):'')),candidateVersion:(key,version)=>api.get('/alert-rule-import-candidates/'+id(key)+'/versions/'+version),saveCandidate:(key,body)=>api.request('/alert-rule-import-candidates/'+id(key),{method:'PUT',data:body}),skipCandidate:(key,body)=>api.post('/alert-rule-import-candidates/'+id(key)+'/skip',body),candidateDraft:(key,body)=>api.post('/alert-rule-import-candidates/'+id(key)+'/create-draft',body)
}}
module.exports={createRuleCenter,metricAllowed,metricChoices,statisticChoices,conditionUnit,sameDefinition,explainConditions,definitionPayload,conditionPayload,conditionRows,evidenceRows,ruleView,stateNames,sourceNames,statistics,comparisons,integer,decimal}
