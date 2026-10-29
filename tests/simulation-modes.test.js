const test=require('node:test'),assert=require('node:assert/strict')
const {farm,page,input,deferred,offline,failure}=require('./production-page-harness')
const {createRuleCenter}=require('../miniprogram/services/rule-center'),v=require('../miniprogram/services/simulation-view')
test('回放当时时区保留原快照，只显示中文名称而不借当前基地',()=>{const snapshot={business_timezone_snapshot:'Asia/Shanghai'},before=JSON.stringify(snapshot);assert.equal(v.contextRows(snapshot)[0].value,'北京时间');assert.equal(v.contextRows({business_timezone_snapshot:'Invalid/Zone'})[0].value,'时区未识别');assert.equal(JSON.stringify(snapshot),before)})
const rights=['iot.alert_rules.read','iot.alert_simulations.run','iot.alert_simulations.read']
const units=[{unit_id:'current',name:'当前塘',base_name:'海湾基地'},{unit_id:'old',name:'历史引用塘',base_name:'西湾基地'},{unit_id:'other',name:'另一授权塘'}]
const definition={rule_id:'rule-a',title:'当前草稿',unit_ids:['current'],condition:{op:'compare',source:'WATER',metric_code:41206,statistic:'LATEST',comparison:'LT',value:'4'},severity:'WARNING',sustain_seconds:60,recovery_seconds:60,stale_after_seconds:300}
const rule={rule_id:'rule-a',title:'当前草稿',version:9,status:'DISABLED',draft_definition:definition,permissions:{can_read:true}}
const options={items:[{rule_id:'rule-a',title:'历史规则',unit_ids:['old','current']}],unit_options:units,permissions:{can_run:true,can_simulate:true,can_read_simulations:true}}
const library={...options,items:[rule],metric_options:[{code:41206,label:'溶氧',unit:'mg/L'}]}
function result(body,extra={}){return{simulation_id:'simulation',status:'COMPLETED',...body,report:{test_only:true,formal_events_written:0,outbox_written:0,warnings:['HISTORICAL_ATTRIBUTION_FROM_CANONICAL_RPC','SOME_PRIVATE_WARNING'],units:body.unit_ids.map(unit_id=>({unit_id,sample_count:0,result:{truth:'UNKNOWN',missing:['当时缺少有效样本']},interval_initial_state:{state:'UNKNOWN',started_before_interval:false}})),...extra}}}
function setup(write){const h=farm((path,method,body)=>path==='/alert-rules'?library:path==='/alert-simulation-options'?options:path==='/alert-simulations'&&method==='GET'?{items:[]}:path==='/alert-simulations'&&method==='POST'?write?write(body):result(body):Promise.reject(failure()));h.permissions(rights);return h}
const pick=value=>({detail:{value:String(value)}})
async function form(h,mode=0){const p=page('alertSimulation',h.f);p.onLoad({});await p.onShow();if(mode)await p.mode(pick(mode));p.rule(pick(0));p.units({detail:{value:[mode?'old':'current']}});for(const [key,value]of Object.entries({startDate:'2026-10-19',startTime:'09:00',endDate:'2026-10-19',endTime:'10:00',reason:'核对回放证据'}))p.input(input(key,value));return p}

test('ASWAS独立metadata方法，当前模式仍完全保留旧definition字段结构',async()=>{const calls=[],api=createRuleCenter({get:async path=>calls.push(path)});await api.simulationOptions();assert.deepEqual(calls,['/alert-simulation-options']);const h=setup(),p=await form(h);await p.run();const body=h.requests.find(row=>row.method==='POST').body;assert.deepEqual(Object.keys(body).sort(),['client_command_id','definition','end_at','mode','reason','start_at','unit_ids']);assert.equal(body.mode,'CURRENT_HYPOTHESIS');assert.equal(body.definition.rule_id,'rule-a');assert.deepEqual(body.unit_ids,['current']);assert(!h.requests.some(row=>row.path==='/alert-simulation-options'));p.onHide()})

test('ASWAS请求只rule_id没有definition；历史引用union不受当前草稿范围阻挡',async()=>{const h=setup(),p=await form(h,1);assert(p.data.units.filter(row=>row.applicable).every(row=>['old','current'].includes(row.unit_id)));assert.equal(p.data.units.find(row=>row.unit_id==='other').applicable,false);assert.equal(p.data.rules[0].title,'历史规则');p.units({detail:{value:['old','current']}});await p.run();const body=h.requests.find(row=>row.method==='POST').body;assert.deepEqual(Object.keys(body).sort(),['client_command_id','end_at','mode','reason','rule_id','start_at','unit_ids']);assert.equal(body.mode,'AS_WAS');assert.equal(body.rule_id,'rule-a');assert(!Object.prototype.hasOwnProperty.call(body,'definition'));assert.deepEqual(body.unit_ids,['old','current']);assert.equal(p.data.result.modeText,'按当时配置回放');p.onHide()})

test('切换模式清报告/规则/塘选择，保存原时间原因但不带入旧规则范围',async()=>{const h=setup(),p=await form(h);await p.run();assert(p.data.result);await p.mode(pick(1));assert.equal(p.data.result,null);assert.equal(p.data.ruleIndex,-1);assert.deepEqual(p.data.selectedIds,[]);assert.equal(p.data.startDate,'2026-10-19');assert.equal(p.data.reason,'核对回放证据');p.onHide()})

test('未知回执锁模式，跨隐藏重进原mode/原键/原body，目录版本改变也不重造请求',async()=>{let first=true;const bodies=[],h=setup(body=>{bodies.push(body);if(first){first=false;throw offline()}return result(body)}),p=await form(h,1);await p.run();assert(p.data.pending);const count=h.requests.length;await p.mode(pick(0));assert.equal(h.requests.length,count);assert.equal(p.data.mode,'AS_WAS');p.onHide();const q=page('alertSimulation',h.f);q.onLoad({});await q.onShow();assert(q.data.pending);assert.equal(q.data.mode,'AS_WAS');await q.retry();assert.equal(q.data.pending,false);assert.equal(JSON.stringify(bodies[0]),JSON.stringify(bodies[1]));q.onHide()})

test('只有run没有规则读取仍不读两种目录，只有历史读取只读reports不冒越权',async()=>{for(const permission of ['iot.alert_simulations.run','iot.alert_simulations.read']){const h=setup();h.permissions([permission]);const p=page('alertSimulation',h.f);p.onLoad({});await p.onShow();if(permission.endsWith('.run'))await p.mode(pick(1));assert(!h.requests.some(row=>/alert-rules|alert-simulation-options/.test(row.path)));assert.equal(p.data.access.can_simulate,false);assert(h.requests.every(row=>row.method==='GET'&&row.path==='/alert-simulations'));p.onHide()}})

test('历史列表按item.mode标识；UNKNOWN不显示安全，区间前开始只接受ACTIVE+显式true证明',()=>{const body={mode:'AS_WAS',unit_ids:['old'],start_at:'2026-10-19T00:00:00Z',end_at:'2026-10-19T01:00:00Z'},value=result(body,{warnings:['SOME_PRIVATE_WARNING'],units:[{unit_id:'old',sample_count:1,result:{truth:'UNKNOWN',history_context:{late_confirmed_baselines:[]}},interval_initial_state:{state:'UNKNOWN',started_before_interval:true}}]}),view=v.report(value,units);assert.equal(view.modeText,'按当时配置回放');assert.equal(view.units[0].truthText,'无法判断');assert.equal(view.units[0].initialText,'区间初始状态无法判断');assert.equal(view.units[0].lateBaseline,false);assert(!JSON.stringify(view).includes('SOME_PRIVATE_WARNING'));assert(!JSON.stringify(view).includes('安全'));assert.equal(v.initialText({state:'ACTIVE',started_before_interval:true}),'区间开始前已处于异常');assert.equal(v.initialText({state:'ACTIVE',started_before_interval:false}),'区间开始时处于异常');assert.equal(v.initialText({state:'INACTIVE'}),'区间开始时未处于异常')})

test('事后确认只按冻结history_context/ctx段依据标记，空数组不能冒称事后确认',()=>{assert.equal(v.late({late_confirmed_baselines:[]}),false);assert.equal(v.late([{context:{late_confirmed_baselines:['baseline-v2']}}]),true);const body={mode:'CURRENT_HYPOTHESIS',unit_ids:['current'],start_at:'2026-10-19T00:00:00Z',end_at:'2026-10-19T01:00:00Z'},view=v.report(result(body,{units:[{unit_id:'current',result:{truth:'TRUE',history_context:{rule_version:4,late_confirmed_baselines:['fixed-v2']}},context_segments:[{start_at:body.start_at,end_at:body.end_at,context:{standard_version:3}}]}]}),units);assert(view.units[0].lateBaseline);assert(view.units[0].resultRows.some(row=>row.label==='规则版本'&&row.value==='4'));assert(view.units[0].resultRows.some(row=>row.label==='标准版本'&&row.value==='3'))})

test('错模式/错时间/缺报告回执保留UNKNOWN原命令，不显示另一份报告',async()=>{const h=setup(body=>({...result(body),mode:'CURRENT_HYPOTHESIS'})),p=await form(h,1);await p.run();assert(p.data.pending);assert.equal(p.data.result,null);assert.match(p.data.error,/回执/);p.onHide()})

test('公司切换或403阻止旧报告和迟到响应复活，旧原键仅留原公司',async()=>{const held=deferred(),h=setup(()=>held.promise),p=await form(h,1),saving=p.run();await new Promise(resolve=>setImmediate(resolve));const command=h.requests.find(row=>row.method==='POST').body;h.f.session.select({}, {organization_id:'company-b'});held.resolve(result(command));await saving;assert.equal(p.data.result,null);assert.equal(h.f.session.load('rule-center-simulation-command:v1',null),null);const count=h.requests.length;await p.retry();assert.equal(h.requests.length,count);p.onHide();const qh=setup(()=>Promise.reject(failure())),q=await form(qh);await q.run();assert.equal(q.data.result,null);assert.equal(q.data.rules.length,0);q.onHide()})


test('真实unit.result嵌套初态/分段/历史字典版本能显示，未知初态不会因started_before标记冒异常',()=>{const body={mode:'AS_WAS',unit_ids:['old'],start_at:'2026-10-19T00:00:00Z',end_at:'2026-10-19T01:00:00Z'},view=v.report(result(body,{units:[{unit_id:'old',result:{truth:'UNKNOWN',missing:[{code:'INITIAL_STATE_UNPROVEN'}],interval_initial_state:{state:'UNKNOWN',started_before_interval:true},history_context:{rule_version:4,baseline_versions:{'hidden-key':{version:2}}},context_segments:[{start_at:body.start_at,end_at:body.end_at,rule_version:3,missing:[{code:'RULE_HISTORY_MISSING'}]}]}}]}),units);assert.equal(view.units[0].initialText,'区间初始状态无法判断');assert(view.units[0].resultRows.some(row=>row.value==='该时段缺少规则历史版本。'));assert(view.units[0].resultRows.some(row=>row.value==='区间前证据不足，初始状态无法证明。'));assert(view.units[0].resultRows.some(row=>row.label==='版本'&&row.value==='2'));assert(!JSON.stringify(view).includes('hidden-key'));assert(!JSON.stringify(view).includes('RULE_HISTORY_MISSING'))})


test('实际ASWAS options仅can_run键也可启动，去掉run后历史读取不再请求该目录',async()=>{const h=setup();h.respond((path,method,body)=>path==='/alert-rules'?library:path==='/alert-simulation-options'?{...options,permissions:{can_run:true}}:method==='GET'?{items:[]}:result(body));const p=await form(h,1);assert.equal(p.data.access.can_simulate,true);await p.run();assert.equal(p.data.pending,false);p.onHide();h.permissions(['iot.alert_rules.read','iot.alert_simulations.read']);const count=h.requests.length;await p.onShow();assert.equal(p.data.access.can_simulate,false);assert(h.requests.slice(count).every(row=>row.path==='/alert-simulations'));p.onHide()})


test('可靠OR结果TRUE不被history_context UNKNOWN或初态UNKNOWN改成无法判断整段',()=>{const body={mode:'AS_WAS',unit_ids:['old'],start_at:'2026-10-19T00:00:00Z',end_at:'2026-10-19T01:00:00Z'},view=v.report(result(body,{units:[{unit_id:'old',result:{truth:'TRUE',history_context:{state:'UNKNOWN',missing:[{code:'WEATHER_SOURCE_HISTORY_MISSING'}]},interval_initial_state:{state:'UNKNOWN',requires_input_proof:true,started_before_interval:false}}}]}),units);assert.equal(view.units[0].truthText,'条件成立');assert.equal(view.units[0].unknown,false);assert.equal(view.units[0].initialText,'区间初始状态无法判断');assert(view.units[0].resultRows.some(row=>row.value==='缺少当时气象来源配置。'))})

test('坏2xx目录的null条目/权限类型/塘scope映射显示中文失败，不抛英文TypeError',async()=>{for(const mode of [0,1]){for(const broken of [{items:[null]},{permissions:{can_run:'true',can_simulate:'true'}},{unit_options:[null]},{items:[{rule_id:'bad',title:'损坏目录',unit_ids:['outside'],version:1,draft_definition:{unit_ids:['outside']},permissions:{}}]}]){const h=setup();h.respond(path=>path==='/alert-simulations'?{items:[]}:path==='/alert-rules'?{...library,...(mode===0?broken:{})}:path==='/alert-simulation-options'?{...options,...broken}:Promise.reject(failure()));const p=page('alertSimulation',h.f);p.onLoad({});await p.onShow();if(mode)await p.mode(pick(1));assert(p.data.error);assert(!/TypeError|Cannot read/.test(p.data.error));assert.equal(p.data.rules.length,0);p.onHide()}}})

test('报告units含null的2xx保留未知原命令，同键继续且错误为中文',async()=>{let first=true;const bodies=[],h=setup(body=>{bodies.push(body);if(first){first=false;return result(body,{units:[null]})}return result(body)}),p=await form(h,1);await p.run();assert(p.data.pending);assert.equal(p.data.result,null);assert.match(p.data.error,/回执/);assert(!/TypeError|Cannot read/.test(p.data.error));await p.retry();assert.equal(p.data.pending,false);assert.equal(JSON.stringify(bodies[0]),JSON.stringify(bodies[1]));p.onHide();assert.throws(()=>v.report(result({mode:'AS_WAS',unit_ids:['old']},{units:[null]}),units),/试算回执不完整/)})


test('actor授权A+B但规则历史union仅A，B不显示也不能通过事件伪造选入',async()=>{const h=setup();h.respond((path,method,body)=>path==='/alert-rules'?library:path==='/alert-simulation-options'?{...options,items:[{rule_id:'only-a',title:'历史仅A规则',unit_ids:['current']}]}:method==='GET'?{items:[]}:result(body));const p=await form(h,1);assert.equal(p.data.units.find(row=>row.unit_id==='old').applicable,false);assert.equal(p.data.selectedIds.length,0);await p.run();assert(!h.requests.some(row=>row.method==='POST'));p.units({detail:{value:['current']}});await p.run();assert.deepEqual(h.requests.find(row=>row.method==='POST').body.unit_ids,['current']);p.onHide()})

// 与真实列表投影一致：只有轻量definition摘要，没有condition或report。
function savedSummary(mode='AS_WAS',id='saved-report'){
 return{simulation_id:id,mode,status:'COMPLETED',start_at:'2026-10-19T00:00:00Z',end_at:'2026-10-19T01:00:00Z',created_at:'2026-10-20T00:00:00Z',unit_ids:['old'],definition:{title:'冻结的历史规则',unit_ids:['old'],rule_id:'rule-a'}}
}
function savedDetail(summary){return result({...summary,definition:{...definition,title:summary.definition.title,unit_ids:summary.unit_ids}})}
function summarySetup(summary,readDetail){
 const h=setup();h.permissions(['iot.alert_simulations.read'])
 h.respond((path,method)=>{
  if(method!=='GET')throw Error('查看历史报告不得提交试算')
  if(path==='/alert-simulations')return{items:[summary],has_more:false}
  if(path==='/alert-simulations/'+encodeURIComponent(summary.simulation_id))return readDetail()
  throw failure()
 });return h
}
async function reportsPage(h){const p=page('alertSimulation',h.f);p.onLoad({});await p.onShow();return p}
const reportEvent=id=>({currentTarget:{dataset:{id}}})

test('历史详情方法按ID编码且只GET，不复用列表摘要或提交试算',async()=>{
 const calls=[],api=createRuleCenter({get:async path=>{calls.push(path);return{simulation_id:'saved/report'}}})
 await api.simulation('saved/report')
 assert.deepEqual(calls,['/alert-simulations/saved%2Freport'])
})

test('真实轻量摘要无report也可列出，两模式都只在点击后按ID读取完整报告',async()=>{
 for(const mode of ['AS_WAS','CURRENT_HYPOTHESIS']){
  const summary=savedSummary(mode),detail=savedDetail(summary),h=summarySetup(summary,()=>detail),p=await reportsPage(h)
  assert(!Object.prototype.hasOwnProperty.call(summary,'report'))
  assert(!Object.prototype.hasOwnProperty.call(summary.definition,'condition'))
  assert.equal(p.data.error,'');assert.equal(p.data.result,null)
  assert.equal(p.data.reports[0].title,summary.definition.title)
  assert.equal(p.data.reports[0].modeText,v.modeName(mode))
  assert.deepEqual(h.requests.map(row=>row.path),['/alert-simulations'])
  await p.report(reportEvent(summary.simulation_id))
  assert.equal(p.data.result.simulation_id,summary.simulation_id)
  assert.equal(p.data.result.modeText,v.modeName(mode))
  assert.equal(p.data.result.units[0].truthText,'无法判断')
  assert.deepEqual(h.requests.map(row=>[row.method,row.path]),[['GET','/alert-simulations'],['GET','/alert-simulations/saved-report']])
  assert.equal(p.data.pending,false);p.onHide()
 }
})

test('详情GET期间隐藏、换公司或同公司重读后，迟到完整报告不能复活旧结果',async()=>{
 for(const change of ['hide','company','reload']){
  const summary=savedSummary(),held=deferred(),h=summarySetup(summary,()=>held.promise),p=await reportsPage(h)
  const reading=p.report(reportEvent(summary.simulation_id));await new Promise(resolve=>setImmediate(resolve))
  assert.equal(h.requests.filter(row=>row.path==='/alert-simulations/saved-report').length,1)
  if(change==='hide')p.onHide()
  else if(change==='company')h.f.session.select({}, {organization_id:'company-b'})
  else await p.reload()
  held.resolve(savedDetail(summary));await reading
  assert.equal(p.data.result,null)
  if(change==='company'){
   assert.deepEqual(p.data.reports,[])
   const count=h.requests.length;await p.report(reportEvent(summary.simulation_id));assert.equal(h.requests.length,count)
  }
  if(change==='reload')assert.equal(p.data.loading,false)
  assert(h.requests.every(row=>row.method==='GET'));p.onHide()
 }
})

test('坏2xx详情显示中文失败且保留摘要，不抛TypeError或POST重算',async()=>{
 const summary=savedSummary(),detail=savedDetail(summary)
 for(const broken of [null,{...detail,simulation_id:'other-report'},{...detail,report:undefined},{...detail,report:{...detail.report,units:[null]}},{...detail,report:{...detail.report,units:[{unit_id:'old',result:{truth:'INVALID'}}]}},{...detail,report:{...detail.report,warnings:{}}}]){
  const h=summarySetup(summary,()=>broken),p=await reportsPage(h)
  await assert.doesNotReject(()=>p.report(reportEvent(summary.simulation_id)))
  assert.equal(p.data.result,null);assert.equal(p.data.loading,false);assert.equal(p.data.pending,false)
  assert.match(p.data.error,/试算(?:报告|回执).*完整读取|试算回执不完整/)
  assert(!/TypeError|Cannot read|undefined/.test(p.data.error))
  assert.equal(p.data.reports[0].simulation_id,summary.simulation_id)
  assert(h.requests.every(row=>row.method==='GET'));p.onHide()
 }
})

test('列表之外的ID与当前已撤读取权不能发起详情GET，也不能产生POST',async()=>{
 const summary=savedSummary(),h=summarySetup(summary,()=>savedDetail(summary)),p=await reportsPage(h)
 const count=h.requests.length
 await p.report(reportEvent('not-in-current-summary'))
 assert.equal(h.requests.length,count)
 h.permissions([]);await p.report(reportEvent(summary.simulation_id))
 assert.equal(h.requests.length,count);assert.equal(p.data.result,null)
 assert(h.requests.every(row=>row.method==='GET'));p.onHide()
})

test('新报告后确认累计清单优先：空清单不把可用配置冒充实际使用，过期后有清单仍提示',()=>{
 const body={mode:'CURRENT_HYPOTHESIS',unit_ids:['old']}
 for(const used of [[],[{version:2}]]){
  const view=v.report(result(body,{units:[{unit_id:'old',result:{truth:'UNKNOWN',late_confirmed_baselines:used,history_context:{late_confirmed_baselines:[{version:2}]}}}]}),units)
  assert.equal(view.units[0].lateBaseline,used.length>0)
 }
})

test('先显示实际测点位置依据，中文状态与水面深度不被长版本目录挤出',()=>{
 const body={mode:'AS_WAS',unit_ids:['old']},profile={state:'RESOLVED',layer:'底层',depth_m:'0.5',profile_version:2,actual_at:'2026-10-19T00:00:00Z'}
 const view=v.report(result(body,{units:[{unit_id:'old',result:{truth:'UNKNOWN',evidence:[{point_profile:profile}],history_context:{sources:Array.from({length:70},()=>({stage_name:'旧阶段'}))}}}]}),units).units[0]
 assert(view.resultRows.some(row=>row.label==='水层'&&row.value==='底层'))
 assert(view.resultRows.some(row=>row.label==='水面下深度（米）'&&row.value==='0.5'))
 assert(view.resultRows.some(row=>row.value==='已核实'))
 assert(view.resultRows.some(row=>row.label==='位置实际时间'&&!row.value.includes('T00:00')))
 assert(view.displayTruncated)
})
