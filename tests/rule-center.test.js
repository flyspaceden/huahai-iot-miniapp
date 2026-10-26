const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs')
const {farm,page,input,deferred,failure}=require('./production-page-harness')
const s=require('../miniprogram/services/rule-center')
const rights=['iot.alert_rules.read','iot.alert_rules.edit','iot.alert_rules.activate','iot.alert_simulations.read','iot.alert_simulations.run','iot.alert_baselines.read','iot.alert_baselines.edit','iot.alert_baselines.confirm','iot.alerts.read','iot.weather.read']
const unit={unit_id:'pond-a',station_id:'base-a',name:'一号塘',base_name:'海湾基地'}
const access={can_read:true,can_edit:true,can_activate:true,can_simulate:true,can_read_simulations:true,can_read_baselines:true,can_edit_baselines:true,can_confirm_baselines:true}
const metrics=[{code:41206,label:'溶氧',unit:'mg/L'}]
const leaf=()=>({op:'compare',source:'WATER',metric_code:41206,statistic:'LATEST',comparison:'LT',value:'4'})
const definition=()=>({title:'溶氧规则',condition:{op:'all',alignment_seconds:60,conditions:[leaf()]},severity:'WARNING',sustain_seconds:60,recovery_seconds:120,stale_after_seconds:300,unit_ids:[unit.unit_id],species_ids:[],standard_ids:[]})
const row=(value=definition(),extra={})=>({rule_id:'rule-a',version:1,status:'DRAFT',title:value.title,draft_definition:{...value,rule_id:'rule-a'},active_definition:null,active_version:null,effective_at:null,updated_at:'2026-10-22T12:00:00Z',permissions:{can_edit:true,can_activate:true},...extra})
const library=(items=[])=>({items,metric_options:metrics,unit_options:[unit],permissions:access,capabilities:{weather_observed:false,weather_forecast:false,baseline_confirmation:true}})
const mark=(dataset={})=>({currentTarget:{dataset}})
function setup(handler){const h=farm((path,method,body)=>{if(path==='/alert-rules'&&method==='GET')return library();if(path==='/species-alert-standards')return{standards:[]};if(path==='/alert-baselines')return{items:[],permissions:access,unit_options:[unit],metric_options:metrics};return handler?handler(path,method,body):{items:[]}});h.permissions(rights);return h}

test('规则参数不把空值当零，草稿与严格校验分开，组合语义和固定基线版本保留',()=>{
 const value=definition();assert.deepEqual(s.definitionPayload(value).condition,value.condition)
 assert.throws(()=>s.definitionPayload({...value,sustain_seconds:''}),/异常持续/)
 assert.throws(()=>s.conditionPayload({...leaf(),statistic:'RANGE'}),/窗口/)
 assert.throws(()=>s.conditionPayload({...leaf(),statistic:'DEVIATION_PERCENT',baseline_id:'fixed'}),/基线版本/)
 const day={...leaf(),statistic:'DAY_RANGE',timezone:'Asia/Shanghai',minimum_samples:2,max_gap_seconds:30,minimum_coverage_percent:80};assert.equal(s.conditionPayload(day).timezone,'Asia/Shanghai');assert.throws(()=>s.conditionPayload({...day,timezone:''}),/基地时区/)
 assert.throws(()=>s.conditionPayload({...leaf(),metric_code:41101,source:'WEATHER_FORECAST',forecast_hours:48}),/仅支持未来24小时/)
 assert(s.sameDefinition({...value,rule_id:'generated'},value));assert(!s.sameDefinition({...value,sustain_seconds:0},value))
})

test('不完整规则只保存草稿；响应新增rule_id不误判未知回执，保存不自动启用',async()=>{
 const h=setup((path,method,body)=>path==='/alert-rules'&&method==='POST'?row(body.definition):{items:[]}),p=page('alertRuleEdit',h.f);p.onLoad({});await p.reload();p.showDefinition({title:'未完成草稿',unit_ids:[unit.unit_id],species_ids:[],standard_ids:[],condition:{op:'all',conditions:[]}});p.setData({reason:'待核对'});await p.save(mark());assert.equal(p.data.pending,false);assert.equal(p.data.rule.rule_id,'rule-a');assert.match(p.data.notice,/草稿已保存/);assert.equal(h.requests.filter(x=>x.method!=='GET').length,1);assert(!h.requests.some(x=>/activate|check/.test(x.path)))
})

test('检查并生效顺序为保存、检查、启用，三个动作使用各自CAS且只启用已检查草稿',async()=>{
 const writes=[];const h=setup((path,method,body)=>{writes.push({path,body});if(path==='/alert-rules')return row(body.definition);if(path.endsWith('/check'))return{valid:true,can_activate:true,definition:body.definition,impact:{unit_count:1},issues:[]};if(path.endsWith('/activate'))return row(definition(),{version:2,status:'ENABLED',active_version:2,active_definition:{...definition(),rule_id:'rule-a'},effective_at:'2026-10-22T12:00:00Z'});return{items:[]}}),p=page('alertRuleEdit',h.f);p.onLoad({});await p.reload();p.showDefinition(definition());p.setData({reason:'已核对依据'});await p.save(mark({activate:'1'}));assert.equal(p.data.rule.status,'ENABLED');assert.equal(p.data.pending,false);assert.deepEqual(writes.map(x=>x.path),['/alert-rules','/alert-rules/rule-a/check','/alert-rules/rule-a/activate']);assert.equal(writes[0].body.expected_version,0);assert.equal(writes[2].body.expected_version,1);assert.notEqual(writes[0].body.client_command_id,writes[2].body.client_command_id)
})

test('缺气象依赖检查阻止生效且保留草稿；不把未接通来源当真实预报',async()=>{
 const h=setup((path,method,body)=>path==='/alert-rules'?row(body.definition):path.endsWith('/check')?{valid:true,can_activate:false,issues:[{message:'气象未接入'}]}:{items:[]}),p=page('alertRuleEdit',h.f);p.onLoad({});await p.reload();p.showDefinition(definition());p.setData({reason:'待气象接入'});await p.save(mark({activate:'1'}));assert(!h.requests.some(x=>x.path.endsWith('/activate')));assert.match(p.data.error,/检查未通过/);assert.equal(p.data.rule.status,'DRAFT')
})

test('草稿未知回执重试保持原命令；切公司立即清页且旧请求不复活、不写新公司',async()=>{
 let held=deferred(),first=true;const bodies=[];const h=setup((path,method,body)=>{if(method==='POST'){bodies.push(body);if(first){first=false;throw Error('回执中断')}return row(body.definition)}return{items:[]}}),p=page('alertRuleEdit',h.f);p.onLoad({});await p.onShow();p.showDefinition(definition());p.setData({reason:'保存'});await p.save(mark());assert(p.data.pending);await p.retry();assert.equal(bodies.length,2);assert.equal(bodies[0].client_command_id,bodies[1].client_command_id);assert.equal(p.data.pending,false)
 h.respond(()=>held.promise);const reading=p.reload();h.f.session.select({}, {organization_id:'company-b'});assert.equal(p.data.rule,null);assert.match(p.data.error,/公司已切换/);held.resolve(library([row()]));await reading;assert.equal(p.data.rule,null);const count=h.requests.length;await p.save(mark());assert.equal(h.requests.length,count);p.onHide()
})

test('仅编辑权使用规则目录的塘选项，不强制读取总览或旧公司标准',async()=>{
 const h=setup();h.permissions(['iot.alert_rules.edit']);const p=page('alertRuleEdit',h.f);p.onLoad({});await p.reload();assert.equal(p.data.units[0].unit_id,unit.unit_id);assert(!h.requests.some(x=>x.path.startsWith('/alert-overview')));assert(!h.requests.some(x=>x.path==='/species-alert-standards'))
})

test('原因只读冻结证据，all/any层级保留，缺失证据不回填最新规则',async()=>{
 const condition={truth:'UNKNOWN',condition:{op:'all'},children:[{truth:'TRUE',condition:leaf(),values:[{value:'3.5'}]},{truth:'UNKNOWN',condition:{op:'any'},children:[{truth:'UNKNOWN',condition:leaf(),missing:['缺少底层溶氧']}]}]}
 const h=setup(()=>({alert_id:'event-a',unit_id:unit.unit_id,read_only:true,title:'溶氧风险',summary:{current_value:'3.5',metric_label:'溶氧',unit:'mg/L'},rule_version:7,condition_result:condition,metric_options:metrics,evidence:{species_name:'鲈鱼',stage_name:'育成',time_window:{start:'20:00',end:'06:00'},standard_version:4}})),p=page('alertExplanation',h.f);p.onLoad({id:'event-a'});await p.reload();assert.equal(p.data.event.rule_version,7);assert.equal(p.data.conditions[0].label,'全部满足');assert(p.data.conditions.some(x=>x.label==='任一满足'&&x.depth===1));assert(p.data.conditions.some(x=>x.value==='缺少底层溶氧'));assert(!JSON.stringify(p.data.conditions).includes('41206'));assert(h.requests.every(x=>x.method==='GET'&&x.path==='/alert-center/event-a/explanation'))
})

test('资源页按任务只读对应接口；趋势、历史、参考和建议独立，不发正式通知',async()=>{
 for(const [view,tail] of [['monitor','/iot/snapshot'],['records','/alerts'],['reference','/water-monitor'],['advice','/advice']]){const h=setup(),p=page('alertResources',h.f);h.permissions(['iot.alerts.read','iot.telemetry.read','iot.advice.read']);p.onLoad({unit_id:unit.unit_id,view});await p.reload();assert.equal(h.requests.length,1,view);assert(h.requests[0].path.endsWith(tail),view);assert.equal(h.requests[0].method,'GET')}
})

test('未来天气仅请求24小时，缺来源真实显示，不用当前天气替代预报',async()=>{
 const h=setup(path=>path==='/weather/stations'?{items:[{station_id:'base-a',name:'海湾基地'}]}:path.endsWith('/weather-sources')?{station_id:'base-a',station_name:'海湾基地',observed:{state:'NOT_CONFIGURED'},issues:[]}:path.includes('/weather-forecast?')?{station_id:'base-a',horizon_hours:24,state:'CONFIGURATION_REQUIRED',issues:[{message:'来源未配置'}]}:{items:[]}),p=page('alertSources',h.f);p.onLoad({tab:'weather'});await p.reload();await p.station({detail:{value:'0'}});assert.equal(p.data.forecast.state,'CONFIGURATION_REQUIRED');assert(h.requests.some(x=>x.path.endsWith('horizon_hours=24')));assert(!h.requests.some(x=>/48|\/weather$/.test(x.path)));assert(h.requests.every(x=>x.method==='GET'))
})

test('基线候选人工确认使用原版本CAS，固定回执版本与正式规则隔离',async()=>{
 const candidate={baseline_id:'baseline-a',version:1,status:'CANDIDATE',unit_id:unit.unit_id,metric_code:41206,value:'4',unit:'mg/L',provenance:'人工核对记录',valid_from:'2026-10-22T00:00:00Z',valid_until:'2026-10-24T00:00:00Z'};let current=candidate
 const h=farm((path,method,body)=>{if(path==='/alert-baselines')return{items:[current],permissions:access,unit_options:[unit],metric_options:metrics};if(path.endsWith('/versions'))return{items:[current]};if(path.endsWith('/confirm')){assert.equal(body.expected_version,1);current={...candidate,version:2,status:'CONFIRMED'};return current}return{items:[]}});h.permissions(rights);const p=page('alertBaselineEdit',h.f);p.onLoad({id:'baseline-a'});await p.reload();p.setData({reason:'人工核对原始样本及有效期'});await p.confirm();assert.equal(p.data.baseline.version,2);assert.equal(p.data.baseline.status,'CONFIRMED');assert(!h.requests.some(x=>x.path.startsWith('/alert-rules')))
})

test('只有试算读取权可以读历史，不被规则写权或规则库读取阻挡',async()=>{
 const h=farm(path=>path==='/alert-simulations'?{items:[]}:{items:[]});h.permissions(['iot.alert_simulations.read']);const p=page('alertSimulation',h.f);p.onLoad({});await p.reload();assert.equal(p.data.error,'');assert.deepEqual(h.requests.map(x=>x.path),['/alert-simulations']);assert(!p.data.access.can_simulate)
})

test('四底栏保持用途，新入口注册齐全，规则和试算不改离线队列实现',()=>{
 const app=require('../miniprogram/app.json');assert.deepEqual(app.tabBar.list.map(x=>x.text),['工作台','生产','照片','我的']);for(const route of ['alertSettings','alertRules','alertRuleEdit','alertPlan','alertExplanation','alertSimulation','alertSources','alertBaselineEdit','alertResources'])assert(app.pages.includes('pages/'+route+'/index'))
 const list=fs.readFileSync(require.resolve('../miniprogram/pages/aiDetection/index.wxml'),'utf8');assert(!list.includes('channel-card'));assert(!list.includes('ruleInput'));assert(list.includes('查看原因'));assert(list.includes('停止本次提醒'))
})

test('公司提醒设置没有作业塘也可进入，不误导选塘或创建个人mute',async()=>{
 const h=setup();h.f.setUnit(null);const p=page('alertResources',h.f);p.onLoad({view:'reminders'});await p.reload();assert.equal(p.data.centerOnly,true);assert.equal(p.data.unit.unit_id,'COMPANY');assert.equal(h.routes.length,0);assert.equal(h.requests.length,0)
})

test('既有基线新候选版本沿用同一baseline及CAS，不覆盖已确认版本',async()=>{
 const old={baseline_id:'baseline-a',version:2,status:'CONFIRMED',unit_id:unit.unit_id,metric_code:41206,value:'4',unit:'mg/L',provenance:'原依据',valid_from:'2026-10-22T00:00:00Z',valid_until:'2026-10-24T00:00:00Z'};let current=old
 const h=farm((path,method,body)=>{if(path==='/alert-baselines')return{items:[current],permissions:access,unit_options:[unit],metric_options:metrics};if(path.endsWith('/versions'))return{items:[current,old]};if(method==='PUT'){assert.equal(path,'/alert-baselines/baseline-a');assert.equal(body.expected_version,2);current={...old,...body,status:'CANDIDATE',version:3};return current}return{items:[]}});h.permissions(rights);const p=page('alertBaselineEdit',h.f);p.onLoad({id:'baseline-a'});await p.reload();p.editCandidate();p.setData({value:'5',provenance:'新采样依据',reason:'重新核对'});await p.save();assert.equal(p.data.baseline.version,3);assert.equal(p.data.baseline.status,'CANDIDATE');assert.equal(old.value,'4');assert.equal(old.status,'CONFIRMED');assert(h.requests.every(x=>!x.path.includes('/alert-rules')))
})


test('基线偏离不携带窗口参数，统计切换删除互斥字段且小数覆盖仍保留',async()=>{
 const baseline={...leaf(),statistic:'DEVIATION_PERCENT',baseline_id:'fixed',baseline_version:2,window_seconds:60,minimum_samples:2,max_gap_seconds:30,minimum_coverage_percent:'90.5',timezone:'Asia/Shanghai'};const result=s.conditionPayload(baseline);assert.equal(result.baseline_version,2);for(const field of ['window_seconds','minimum_samples','max_gap_seconds','minimum_coverage_percent','timezone'])assert(!Object.hasOwn(result,field));const latest=s.conditionPayload({...baseline,statistic:'LATEST'});assert(!Object.hasOwn(latest,'baseline_id'));assert(!Object.hasOwn(latest,'baseline_version'));const day=s.conditionPayload({...leaf(),statistic:'DAY_RANGE',window_seconds:60,minimum_samples:2,max_gap_seconds:30,minimum_coverage_percent:'90.5',timezone:'Asia/Shanghai'});assert(!Object.hasOwn(day,'window_seconds'));assert.equal(day.minimum_coverage_percent,'90.5');
 const h=setup(),p=page('alertRuleEdit',h.f);p.onLoad({});await p.reload();p.showDefinition({...definition(),condition:baseline});p.nodeSelect({currentTarget:{dataset:{path:'condition',field:'statistic'}},detail:{value:'0'}});assert.equal(p.data.definition.condition.statistic,'LATEST');assert(!Object.hasOwn(p.data.definition.condition,'window_seconds'));assert(!Object.hasOwn(p.data.definition.condition,'baseline_id'));assert(!Object.hasOwn(p.data.definition.condition,'timezone'))
})

test('24小时预报可用数据保留逐小时发布时间和缺字段，不把缺气压风速补零',async()=>{
 const h=setup(path=>path==='/weather/stations'?{items:[{station_id:'base-a',name:'海湾基地'}]}:path.endsWith('/weather-sources')?{station_id:'base-a',station_name:'海湾基地',observed:{state:'NOT_CONFIGURED'},issues:[]}:path.includes('/weather-forecast?')?{station_id:'base-a',horizon_hours:24,state:'PARTIAL',provider:{name:'腾讯位置服务'},resolution:'HOURLY',issued_at:'2026-10-22T12:00:00Z',valid_from:'2026-10-22T13:00:00Z',valid_until:'2026-10-22T14:00:00Z',items:[{valid_at:'2026-10-22T13:00:00Z',temperature_c:'20',condition_text:'晴'}],missing_fields:['pressure_hpa','wind_speed_ms'],coverage:{available_points:1,has_gaps:true},issues:[]}:{items:[]}),p=page('alertSources',h.f);p.onLoad({tab:'weather'});await p.reload();await p.station({detail:{value:'0'}});assert.equal(p.data.forecast.stateText,'预报数据不完整');assert.equal(p.data.forecast.items[0].timeText,'2026-10-22 21:00');assert.deepEqual(Array.from(p.data.missingFields),['气压','数值风速']);assert(!Object.hasOwn(p.data.forecast.items[0],'pressure_hpa'));assert(!h.requests.some(x=>x.method!=='GET'))
})

test('409后重新读取保留本地规则输入并展示当前版，不自动覆盖或重发',async()=>{
 let version=1;const h=setup((path,method,body)=>{if(method==='PUT'){version=2;throw failure('VERSION_CONFLICT',409)}if(path==='/alert-rules/rule-a')return row({...definition(),title:version===1?'原规则':'远端新规则'},{version});if(path.endsWith('/versions'))return{items:[]};return{items:[]}}),p=page('alertRuleEdit',h.f);p.onLoad({id:'rule-a'});await p.reload();p.showDefinition({...p.data.definition,title:'本地尚未保存的修改'});p.setData({reason:'本人修改原因'});await p.save(mark());assert(p.conflictDraft);assert.equal(p.data.pending,false);const writes=h.requests.filter(x=>x.method!=='GET').length;await p.reload();assert.equal(p.data.definition.title,'本地尚未保存的修改');assert.equal(p.data.reason,'本人修改原因');assert.equal(p.data.conflict.remote.title,'远端新规则');assert.equal(p.data.conflict.baseVersion,1);assert.equal(p.data.conflict.currentVersion,2);assert.equal(h.requests.filter(x=>x.method!=='GET').length,writes)
})

test('正式预警页只读中心，隐藏模块403不会清掉已经允许的中心；预测与实测明确分区',async()=>{
 const health={evaluation_state:'RUNNING',unconfigured_units:0,unknown_sensor_units:0},measured={alert_id:'measured',unit_id:unit.unit_id,source_type:'DEVICE',status:'ACTIVE',severity:'WARNING'},forecast={...measured,alert_id:'forecast',source_type:'WEATHER_FORECAST',alert_type:'FORECAST',observed_at:'2026-10-22T12:00:00Z'}
 const h=setup(path=>{if(path.startsWith('/alert-center?'))return{items:[measured,forecast],health};throw failure()});h.permissions(['iot.alerts.read','iot.telemetry.read','iot.advice.read']);const p=page('aiDetection',h.f);p.onLoad({unit_id:unit.unit_id});await p.reload();assert.equal(p.data.error,'');assert.equal(p.data.center.measuredItems.length,1);assert.equal(p.data.center.forecastItems.length,1);assert.equal(p.data.center.forecastItems[0].timeCaption,'预报发布');assert.match(p.data.center.forecastItems[0].typeText,/预测风险/);assert(h.requests.every(row=>row.path.startsWith('/alert-center?')))
})

test('方案监测缺口兼容字符串与对象，没权限的总览数字不补零',async()=>{
 const h=setup(path=>path==='/alert-overview'?{summary:{enabled_units:null,incomplete_units:1,abnormal_units:null,forecast_risk_units:null},permissions:access,units:[{...unit,enabled_rule_count:null,issues:['缺少底层探头',{message:'阶段标准未齐'}]}],rules:[],evaluated_at:'2026-10-23T01:08:13.123+00:00'}:path==='/units/pond-a/alert-plan'?{unit_id:unit.unit_id,permissions:access,rules:[],legacy:null,issues:['缺少底层探头'],dependencies:[{message:'来源待核对'}]}:{items:[]});const overview=page('alertPlan',h.f);overview.onLoad({});await overview.reload();assert.equal(overview.data.summary.length,1);assert.equal(overview.data.summary[0].value,1);assert.equal(overview.data.units[0].issues[0].message,'缺少底层探头');assert.equal(overview.data.units[0].enabled_rule_count,null);assert.equal(overview.data.overview.evaluatedText,'2026-10-23 09:08');assert.equal(overview.data.overview.evaluated_at,'2026-10-23T01:08:13.123+00:00');const plan=page('alertPlan',h.f);plan.onLoad({unit_id:unit.unit_id});await plan.reload();assert(plan.data.issues.some(x=>x.value==='缺少底层探头'));assert(plan.data.issues.some(x=>x.value==='来源待核对'))
})

test('手机开放显式测点差值，已有完整配对仍能解释与校验，拒绝同一点',async()=>{
 const h=setup(),p=page('alertRuleEdit',h.f);p.onLoad({});await p.reload();assert(p.data.statistics.some(row=>row.code==='SPATIAL_DIFFERENCE'));const value=s.conditionPayload({...leaf(),statistic:'SPATIAL_DIFFERENCE',point_id:'surface',reference_point_id:'bottom',alignment_seconds:30});assert.equal(value.reference_point_id,'bottom');assert.equal(s.conditionRows(value)[0].statisticName,'测点差值');assert.throws(()=>s.conditionPayload({...value,reference_point_id:'surface'}),/不能相同/)
})

test('来源指标按真实能力过滤，旧unsupported草稿保留原值而不偷换首项',async()=>{
 const metrics=[{code:41101,label:'气温',unit:'°C'},{code:41102,label:'湿度',unit:'%'},{code:41206,label:'溶氧',unit:'mg/L'},{code:41001,label:'其他采集',unit:'个'}];assert.deepEqual(s.metricChoices({...leaf()},metrics).map(x=>x.code),[41206]);assert.deepEqual(s.metricChoices({...leaf(),source:'WEATHER_FORECAST',metric_code:41101},metrics).map(x=>x.code),[41101]);assert.deepEqual(s.metricChoices({...leaf(),source:'WEATHER_OBSERVED',metric_code:41101},metrics).map(x=>x.code),[41101,41102]);const old={...leaf(),metric_code:41101};const choices=s.metricChoices(old,metrics);assert.equal(choices[0].code,41101);assert.equal(choices[0].unavailable,true);assert.throws(()=>s.conditionPayload(old),/可用范围/);const h=setup(),p=page('alertRuleEdit',h.f);p.onLoad({});await p.reload();p.setData({metrics});p.showDefinition({...definition(),condition:old});assert.equal(p.data.definition.condition.metric_code,41101);assert(p.data.nodes[0].metricUnavailable);p.nodeSelect({currentTarget:{dataset:{path:'condition',field:'metric_code'}},detail:{value:'0'}});assert.equal(p.data.definition.condition.metric_code,41101);assert.match(p.data.error,/不属于当前/)
})

test('原因分类使用服务端事件类型，OR有forecast叶不把实测已成立事件冒称预测',async()=>{
 const frozen={entry_id:'private-entry-id',species_id:'private-species-id',species_name:'鲈鱼',stage_name:'育成',standard_id:'private-standard-id',standard_version:4,source_label:'本塘放养来源',arrival_at:'2026-10-01T00:00:00Z'};const h=setup(()=>({alert_id:'mixed-rule',unit_id:unit.unit_id,alert_type:'RULE',source_type:'DEVICE',read_only:true,title:'组合风险',summary:{},condition_result:{truth:'TRUE',condition:{op:'any',conditions:[leaf(),{...leaf(),source:'WEATHER_FORECAST',metric_code:41101}]},children:[]},evidence:{},matched_sources:[frozen]})),p=page('alertExplanation',h.f);p.onLoad({id:'mixed-rule'});await p.reload();assert.equal(p.data.event.isForecast,false);assert.equal(p.data.matchedSources[0].stage_name,'育成');assert.equal(p.data.matchedSources[0].standard_version,4);assert.equal(p.data.matchedSources[0].arrivalText,'2026-10-01 08:00');assert(h.requests.every(row=>row.path==='/alert-center/mixed-rule/explanation'));const wxml=fs.readFileSync(require.resolve('../miniprogram/pages/alertExplanation/index.wxml'),'utf8');assert(wxml.includes('item.species_name'));assert(wxml.includes('item.stage_name'));assert(!wxml.includes('item.species_id'));assert(!wxml.includes('item.standard_id'))
})

test('百分变化与基线偏离的表单预览和原因计算值为%，速率用原单位每小时',()=>{
 for(const statistic of ['PERCENT_CHANGE','DEVIATION_PERCENT']){const node={...leaf(),statistic};assert.equal(s.conditionRows(node,[{code:41206,label:'溶氧',unit:'mg/L'}])[0].metricUnit,'%');const rows=s.explainConditions({truth:'TRUE',condition:node,values:[{value:'10'}]},[{code:41206,label:'溶氧',unit:'mg/L'}]);assert(rows[0].label.endsWith('%'));assert.equal(rows[1].value,'10 %')}assert.equal(s.conditionRows({...leaf(),statistic:'RATE_PER_HOUR'},[{code:41206,label:'溶氧',unit:'mg/L'}])[0].metricUnit,'mg/L/小时');assert.equal(s.conditionRows(leaf(),[{code:41206,label:'溶氧',unit:'mg/L'}])[0].metricUnit,'mg/L')
})

test('基线卡按响应目录区分跨基地同号塘与指标，缺元数据待核对且依据只显示一份',async()=>{
 const a={...unit,unit_id:'pond-34-a',station_id:'base-east',base_name:'东海基地',name:'34号塘'},b={...unit,unit_id:'pond-34-b',station_id:'base-west',base_name:'西湾基地',name:'34号塘'},baseline=(id,target,metric)=>({baseline_id:id,unit_id:target,metric_code:metric,value:'1000',unit:'μS/cm',version:3,status:'CANDIDATE',provenance:'第二份人工合成候选',valid_from:'2026-10-22T00:00:00Z',valid_until:'2026-11-22T00:00:00Z'}),response={items:[baseline('a',a.unit_id,41204),baseline('b',b.unit_id,41204),baseline('missing','unknown-unit',49999)],unit_options:[b,a],metric_options:[{code:41204,label:'电导率',unit:'μS/cm'}],permissions:access};const h=farm(path=>path==='/alert-baselines'?response:{items:[]});h.permissions(['iot.alert_baselines.read']);const p=page('alertSources',h.f);p.onLoad({});await p.reload();assert.equal(p.data.baselines[0].heading,'东海基地 34号塘 · 电导率');assert.equal(p.data.baselines[1].heading,'西湾基地 34号塘 · 电导率');assert.equal(p.data.baselines[2].heading,'基地待核对 塘口待核对 · 指标待核对');assert.equal(p.data.baselines[0].value,'1000');assert.equal(p.data.baselines[0].version,3);assert.equal(p.data.baselines[0].provenance,'第二份人工合成候选');assert(!Object.hasOwn(p.data.baselines[0],'basis'));assert.deepEqual(h.requests.map(row=>row.path),['/alert-baselines']);const list=fs.readFileSync(require.resolve('../miniprogram/pages/alertSources/index.wxml'),'utf8'),detail=fs.readFileSync(require.resolve('../miniprogram/pages/alertBaselineEdit/index.wxml'),'utf8');assert(list.includes('{{item.heading}}'));assert.equal((list.match(/{{item\.provenance}}/g)||[]).length,1);assert(!list.includes('item.basis'));assert.equal((detail.match(/{{provenance}}/g)||[]).length,2);assert(!detail.includes('wx:for="{{basis}}"'));assert(list.includes('item.validText'));assert(detail.includes('wx:for="{{versions}}"'))
})

test('停用规则空生效时间只说当前未启用，不改状态或历史生效定义',()=>{
 const result=s.ruleView(row(definition(),{status:'DISABLED',active_definition:null,active_version:null,effective_at:null}));assert.equal(result.effectiveText,'当前未启用');assert.equal(result.status,'DISABLED');assert.equal(result.active_definition,null);assert.equal(result.active_version,null)
})

test('空条件组只显示待填写，仍可保存草稿且严格生效检查拒绝空组',()=>{
 const value={...definition(),condition:{op:'all',conditions:[]}};assert.equal(s.conditionRows(value.condition)[0].title,'判断条件待填写');assert.throws(()=>s.definitionPayload(value),/条件组至少需要一个条件/)
})

test('已有空条件草稿可补首个判断，保留空阈值和时长，保存不自动启用',async()=>{
 const value={...definition(),condition:null,sustain_seconds:'',recovery_seconds:'',stale_after_seconds:''},writes=[],h=setup((path,method,body)=>{if(path==='/alert-rules/rule-a'&&method==='GET')return row(value);if(path==='/alert-rules/rule-a'&&method==='PUT'){writes.push(body);return row(body.definition,{version:2})}return{items:[]}}),p=page('alertRuleEdit',h.f);p.onLoad({id:'rule-a'});await p.reload();assert.equal(p.data.nodes.length,0);p.next();assert.equal(p.data.step,1)
 const wxml=fs.readFileSync(require.resolve('../miniprogram/pages/alertRuleEdit/index.wxml'),'utf8');assert.match(wxml,/<button wx:if="\{\{!nodes.length && access.can_edit\}\}" bindtap="addFirst" disabled="\{\{saving \|\| pending\}\}"(?: class="[^"]*")?>添加判断条件<\/button>/)
 p.addFirst();assert.equal(p.data.nodes.length,1);assert.deepEqual(JSON.parse(JSON.stringify(p.data.definition.condition)),{op:'compare',source:'WATER',metric_code:'',statistic:'',comparison:'',value:''});for(const field of ['sustain_seconds','recovery_seconds','stale_after_seconds'])assert.equal(p.data.definition[field],'');p.setData({reason:'补充空草稿判断'});await p.save(mark());assert.equal(writes.length,1);assert.deepEqual(JSON.parse(JSON.stringify(writes[0].definition.condition)),{op:'compare',source:'WATER'});assert.equal(writes[0].expected_version,1);assert(!h.requests.some(row=>/check|activate/.test(row.path)));assert(!p.data.pending)
 await p.save(mark({activate:'1'}));assert.equal(writes.length,1);assert(p.data.error)
})
test('补首个判断遵循编辑权限、pending、saving、离页和当前身份锁，不覆盖已有条件',async()=>{
 const h=setup(),p=page('alertRuleEdit',h.f);p.onLoad({});await p.reload();const blank=()=>p.showDefinition({...definition(),condition:null})
 for(const gate of ['readonly','pending','saving','hidden','generation']){blank();p.setData({access:{can_edit:true},pending:false,saving:false});p.hidden=false;p.loadedGeneration=h.f.session.snapshot().generation;if(gate==='readonly')p.setData({access:{can_edit:false}});if(gate==='pending')p.setData({pending:true});if(gate==='saving')p.setData({saving:true});if(gate==='hidden')p.hidden=true;if(gate==='generation')p.loadedGeneration--;p.addFirst();assert.equal(p.data.definition.condition,null)}
 p.hidden=false;p.loadedGeneration=h.f.session.snapshot().generation;p.setData({access:{can_edit:true},pending:false,saving:false});p.showDefinition(definition());const original=JSON.stringify(p.data.definition.condition);p.addFirst();assert.equal(JSON.stringify(p.data.definition.condition),original);assert(h.requests.every(row=>row.method==='GET'))
})


test('监测、历史预警及建议聚合失败也使用中文展示，不泄漏适配诊断或修改错误/队列',async()=>{
 for(const [view,permission,tail,prefix] of [['monitor','iot.telemetry.read','/iot/snapshot','读数：'],['records','iot.alerts.read','/alerts','预警读取失败：'],['advice','iot.advice.read','/advice','建议：']])for(const kind of ['adapter','english']){
  const original=Object.assign(new Error(kind==='adapter'?'物联网读取适配尚未配置':'Request failed with status code 503'),{status:503,reason_code:kind==='adapter'?'IOT_READ_UNAVAILABLE':'UPSTREAM_ERROR',trace_id:'original-trace'}),snapshot={message:original.message,...original},h=setup(()=>{throw original});h.permissions([permission]);const p=page('alertResources',h.f);p.onLoad({unit_id:unit.unit_id,view});const queue=JSON.stringify(h.f.queue.list());await p.reload();assert(p.data.error.startsWith(prefix));assert.match(p.data.error,kind==='adapter'?/资料尚未接入，请联系公司负责人/:/服务暂不可用/);assert.doesNotMatch(p.data.error,/适配|Request failed|IOT_READ_UNAVAILABLE|UPSTREAM_ERROR/);assert.deepEqual({message:original.message,...original},snapshot);assert.equal(JSON.stringify(h.f.queue.list()),queue);assert.equal(h.requests.length,1);assert(h.requests.every(row=>row.method==='GET'&&row.path.endsWith(tail)));assert.equal(p.data.center,null);assert.equal(p.data.channels.length,0);assert.equal(p.data.loading,false)
 }
})

test('有效原因首行复用列表地点规则，零值与父组证据保留，不借当前目录补地点或增加读取',async()=>{
 for(const showBase of [false,true]){
  const value={alert_id:'effective-event',unit_id:unit.unit_id,read_only:true,title:'本次低氧',severity:'CRITICAL',status:'ACTIVE',base_name:'事件原基地',pond_code:'0034',pond_name:'原塘名',show_base_name:showBase,location_label:'服务端位置摘要',location_context:{base_count:showBase?2:1},metric_options:metrics,summary:{current_value:0,threshold:'低于4 mg/L',metric_label:'溶氧',unit:'mg/L'},rule_version:7,observed_at:'2026-10-26T01:02:03Z',triggered_at:'2026-10-26T01:03:03Z',condition_result:{truth:'TRUE',condition:{op:'all'},children:[{truth:'TRUE',condition:leaf(),values:[{value:0}]},{truth:'UNKNOWN',condition:{op:'any'},children:[{truth:'UNKNOWN',condition:leaf(),missing:[{code:'FUTURE_QUALITY'}]}]}]},evidence:{quality:'GOOD',calibration_state:'VERIFIED',source_type:'DEVICE',current_value:0,unit:'mg/L',point_name:'HaaS506-ED1',forecast_batch_id:'batch-id-original',provenance:'原文 GOOD DEVICE pH 0 mg/L'},matched_sources:[{species_name:'鱼种甲',stage_name:'鱼苗',source_label:'来源001',arrival_at:'2026-10-20T00:00:00Z',standard_version:4}]},before=JSON.stringify(value),h=setup(()=>value);h.permissions(['iot.alerts.read']);h.f.session.save('directory',{units:[{...unit,name:'当前目录不同塘名'}]});const p=page('alertExplanation',h.f);p.onLoad({id:value.alert_id});await p.onShow();assert.equal(p.data.event.locationText,showBase?'事件原基地 · 0034号塘':'0034号塘');assert.equal(p.data.event.summary.current_value,0);assert.equal(p.data.conditions[0].label,'全部满足');assert(p.data.conditions.some(row=>row.label==='任一满足'&&row.depth===1));assert(p.data.conditions.some(row=>row.value==='0 mg/L'));assert(p.data.conditions.some(row=>row.value==='判断依据待核对'));assert.equal(p.data.matchedSources[0].standard_version,4);assert.equal(p.data.showBasis,false);p.toggle();assert.equal(p.data.showBasis,true);p.toggle();assert.equal(p.data.showBasis,false);assert.equal(JSON.stringify(value),before);assert.deepEqual(h.requests.map(row=>[row.method,row.path]),[['GET','/alert-center/effective-event/explanation']]);assert.equal(h.f.queue.list().length,0);p.onHide()
 }
 const xml=fs.readFileSync(require.resolve('../miniprogram/pages/alertExplanation/index.wxml'),'utf8');assert(xml.indexOf('{{event.locationText}}')<xml.indexOf('{{event.type_label'));assert(xml.includes('event.summary.current_value===null || event.summary.current_value===undefined'));assert(xml.includes('bindtap="toggle"'))
})

test('原因缺地点明确待核对，不从当前结构目录或UUID猜塘号',async()=>{
 for(const show_base_name of [false,true]){const value={alert_id:'event-missing',unit_id:'opaque-unit-uuid',read_only:true,title:'历史事件',show_base_name,summary:{current_value:null},evidence:{}},h=setup(()=>value);h.permissions(['iot.alerts.read']);h.f.session.save('directory',{units:[{unit_id:value.unit_id,name:'不能借用的新塘名',code:'99',station_name:'不能借用的新基地'}]});const p=page('alertExplanation',h.f);p.onLoad({id:value.alert_id});await p.onShow();assert.equal(p.data.event.locationText,show_base_name?'基地待核对 · 塘口待核对':'塘口待核对');assert(!p.data.event.locationText.includes(value.unit_id));assert(!p.data.event.locationText.includes('99'));assert.equal(h.requests.length,1);assert.equal(h.f.queue.list().length,0);p.onHide()}
})

test('冻结依据仅按状态字段映射中文，未知状态待核对；数字单位型号编号与原文不被改写',()=>{
 const value={quality:'GOOD',calibration_state:'NOT_APPLICABLE',source_type:'DEVICE',truth:'TRUE',status:'ACTIVE',state:'UNPROVEN',comparison:'LT',statistic:'LATEST',op:'all',missing:['NO_OBSERVATIONS'],current_value:0,depth_m:'0',unit:'mg/L',point_name:'HaaS506-ED1',forecast_batch_id:'566e736a-raw-id',provenance:'GOOD DEVICE AVAILABLE pH TDS 原文',title:'GOOD',unknown_opaque:{constructor:'must not render'}},before=JSON.stringify(value),rows=s.evidenceRows(value),find=label=>rows.find(row=>row.label===label).value
 assert.equal(find('采集质量'),'采集质量良好');assert.equal(find('标定状态'),'无需标定');assert.equal(find('数据来源'),'现场设备');assert.equal(find('判断结果'),'满足');assert.equal(find('状态'),'进行中');assert.equal(find('依据状态'),'依据待核');assert.equal(find('比较'),'低于');assert.equal(find('统计方式'),'最新值');assert.equal(find('组合方式'),'全部满足');assert.equal(find('缺失数据 1'),'暂无有效采样');assert.equal(find('当前值'),'0');assert.equal(find('水面下深度（米）'),'0');assert.equal(find('单位'),'mg/L');assert.equal(find('测点'),'HaaS506-ED1');assert.equal(find('预报批次'),value.forecast_batch_id);assert.equal(find('依据'),value.provenance);assert.equal(find('条件'),'GOOD');assert.equal(JSON.stringify(value),before);assert.equal(s.evidenceRows({result:0})[0].value,'0');assert.equal(s.evidenceRows({result:'1e3'})[0].value,'1e3');assert.equal(s.evidenceRows({result:'FUTURE_RESULT'})[0].value,'判断结果待核对');assert.equal(s.evidenceRows({status:'RESOLVED'})[0].value,'已恢复');assert.equal(s.evidenceRows({state:'RESOLVED'})[0].value,'已核实');assert.equal(s.evidenceRows({truth:'DRAFT'})[0].value,'判断结果待核对')
 for(const unknown of ['NEXT_STATUS','constructor','__proto__']){const x=s.evidenceRows({quality:unknown,calibration_state:unknown,source_type:unknown,state:unknown,status:unknown,truth:unknown});assert(x.every(row=>/[\u3400-\u9fff]/.test(row.value)));assert(x.every(row=>row.value.includes('待核对')));assert(!JSON.stringify(x).includes(unknown))}
})

test('有效原因在离页或切公司后的迟到回包不复活旧地点/依据，403仍清页',async()=>{
 for(const change of ['hidden','company']){const value={alert_id:'event-late',unit_id:unit.unit_id,read_only:true,title:'原公司事件',base_name:'原基地',pond_code:'34',show_base_name:true,summary:{current_value:'2.4'},evidence:{quality:'GOOD'}},held=deferred(),h=setup(()=>held.promise);h.permissions(['iot.alerts.read']);const p=page('alertExplanation',h.f);p.onLoad({id:value.alert_id});const reading=p.onShow();await Promise.resolve();if(change==='hidden')p.onHide();else h.f.session.select({}, {organization_id:'company-b'});held.resolve(value);await reading;assert.equal(p.data.event,null);assert.equal(p.data.evidence.length,0);assert.equal(h.f.queue.list().length,0)}
 const h=setup(()=>{throw failure('SCOPE_FORBIDDEN',403)});h.permissions(['iot.alerts.read']);const p=page('alertExplanation',h.f);p.onLoad({id:'denied'});await p.onShow();assert.equal(p.data.event,null);assert.equal(p.data.evidence.length,0);assert(p.data.error);assert.equal(h.f.queue.list().length,0);p.onHide()
})


test('RULE组合缺单一汇总值时引导看条件计算结果，普通实测缺值仍明确缺数据，零值及原数据保留',async()=>{
 const xml=fs.readFileSync(require.resolve('../miniprogram/pages/alertExplanation/index.wxml'),'utf8'),captionExpression=/\{\{(event.summary.current_value===null[^}]+)\}\}/.exec(xml)[1],unitExpression=/<text wx:if="\{\{([^}]+)\}\}"> \{\{event.summary.unit\}\}<\/text>/.exec(xml)[1],caption=new Function('event','return '+captionExpression),hasUnit=new Function('event','return Boolean('+unitExpression+')')
 for(const c of [{type:'RULE',value:null,caption:'查看条件计算结果',unit:false},{type:'RULE',value:undefined,caption:'查看条件计算结果',unit:false},{type:undefined,value:null,caption:'缺数据',unit:false},{type:'FORECAST',value:null,caption:'查看条件计算结果',unit:false},{type:'RULE',value:0,caption:0,unit:true},{type:undefined,value:0,caption:0,unit:true}]){
  const value={alert_id:'rule-event',unit_id:unit.unit_id,read_only:true,title:'冻结组合事件',alert_type:c.type,source_type:'DEVICE',summary:{current_value:c.value,metric_label:'组合判断',unit:'mg/L'},metric_options:metrics,condition_result:{truth:'TRUE',condition:{op:'all'},children:[{truth:'TRUE',condition:leaf(),values:[{value:0}]}]},evidence:{}},original=JSON.stringify(value),h=setup(()=>value);h.permissions(['iot.alerts.read']);const p=page('alertExplanation',h.f);p.onLoad({id:value.alert_id});await p.onShow();assert.equal(caption(p.data.event),c.caption);assert.equal(hasUnit(p.data.event),c.unit);assert.equal(p.data.event.summary.current_value,c.value);assert(p.data.conditions.some(row=>row.label==='计算值'&&row.value==='0 mg/L'));assert.equal(JSON.stringify(value),original);assert.deepEqual(h.requests.map(row=>[row.method,row.path]),[['GET','/alert-center/rule-event/explanation']]);assert.equal(h.f.queue.list().length,0);p.onHide()
 }
})


test('单基地原因主标题只用类型名或中文回退，完整冻结标题仅在展开依据中保留',async()=>{
 const xml=fs.readFileSync(require.resolve('../miniprogram/pages/alertExplanation/index.wxml'),'utf8'),expression=/<view class="rc-risk-title">\{\{([^}]+)\}\}<\/view>/.exec(xml)[1],heading=new Function('event','return '+expression),beforeBasis=xml.slice(0,xml.indexOf('<view wx:if="{{showBasis}}"'))
 assert(!beforeBasis.includes('{{event.title}}'));assert(xml.slice(xml.indexOf('<view wx:if="{{showBasis}}"')).includes('当时事件标题'));assert(xml.slice(xml.indexOf('<view wx:if="{{showBasis}}"')).includes('{{event.title}}'))
 for(const type_label of ['智能规则预警',undefined,'']){const value={alert_id:'single-base-event',unit_id:unit.unit_id,read_only:true,title:'冻结基地 · 34号塘 · 原完整规则名称',type_label,base_name:'冻结基地',pond_code:'34',show_base_name:false,alert_type:'RULE',summary:{current_value:null},evidence:{rule_snapshot:{title:'原规则完整名称',version:7},provenance:'原始依据保持不变'}},original=JSON.stringify(value),h=setup(()=>value);h.permissions(['iot.alerts.read']);const p=page('alertExplanation',h.f);p.onLoad({id:value.alert_id});await p.onShow();assert.equal(p.data.event.locationText,'34号塘');assert.equal(heading(p.data.event),type_label||'预警原因');assert(!heading(p.data.event).includes('冻结基地'));assert(!heading(p.data.event).includes('34号塘'));assert.equal(p.data.event.title,value.title);assert.equal(p.data.showBasis,false);p.toggle();assert.equal(p.data.showBasis,true);assert(p.data.evidence.some(row=>row.value==='原规则完整名称'));assert.equal(p.data.event.title,'冻结基地 · 34号塘 · 原完整规则名称');assert.equal(JSON.stringify(value),original);assert.deepEqual(h.requests.map(row=>[row.method,row.path]),[['GET','/alert-center/single-base-event/explanation']]);assert.equal(h.f.queue.list().length,0);p.onHide()}
})
