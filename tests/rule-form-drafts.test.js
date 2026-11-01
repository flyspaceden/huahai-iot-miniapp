const test=require('node:test'),assert=require('node:assert/strict')
const {farm,page,input,pick,deferred,offline,failure}=require('./production-page-harness')
const mark=dataset=>({currentTarget:{dataset:dataset||{}}})
const rights=['iot.alert_rules.read','iot.alert_rules.edit','iot.alert_rules.activate','iot.alert_simulations.read','iot.alert_simulations.run','iot.alert_baselines.read','iot.alert_baselines.edit','iot.alert_baselines.confirm','iot.weather.read','iot.weather.configure','iot.alert_imports.read','iot.alert_imports.edit','iot.alert_points.read','iot.alert_points.configure','iot.alerts.read','iot.alerts.species_configure']
const unit={unit_id:'pond-a',station_id:'base-a',name:'34号塘',code:'34',base_name:'甲基地'}
const metric={code:41206,label:'溶氧',unit:'mg/L',rule_sources:['WATER'],execution_state:'READY'}
const definition=()=>({rule_id:'rule-a',title:'原规则',unit_ids:['pond-a'],species_ids:[],standard_ids:[],condition:{op:'compare',source:'WATER',metric_code:41206,statistic:'LATEST',comparison:'LT',value:'4'},severity:'WARNING',sustain_seconds:60,recovery_seconds:60,stale_after_seconds:300})
const access={can_read:true,can_edit:true,can_activate:true,can_simulate:true,can_read_simulations:true,can_run:true,can_read_baselines:true,can_edit_baselines:true,can_confirm_baselines:true}
function scene(){
 const state={version:3,denied:false,held:null,writes:[],receipts:new Map(),effects:0}
 const rule=()=>({rule_id:'rule-a',version:state.version,status:'DRAFT',title:'原规则',draft_definition:definition(),active_version:null,permissions:access})
 const baseline=()=>({baseline_id:'baseline-a',version:state.version,status:'CANDIDATE',unit_id:'pond-a',metric_code:41206,value:'4.20',unit:'mg/L',provenance:'原依据',valid_from:'2026-10-20T00:00:00Z',valid_until:'2026-11-20T00:00:00Z'})
 const weather=id=>({station_id:id,version:state.version,permissions:{can_configure:true},point_options:[{point_id:'weather-a',name:'气象站'}],forecast:{provider:null},observed:{point_ids:[]}})
 const document=()=>({import_id:'import-a',asset_id:'asset-a',title:'原资料',version:state.version,state:'READY',can_retry:true,can_cancel:true,page_count:2,permissions:{can_read:true,can_edit:true},candidates:[]})
 const candidate=()=>({candidate_id:'candidate-a',import_id:'import-a',version:state.version,state:'NEEDS_REVIEW',definition:definition(),unresolved:[],source_refs:[],versions:[],permissions:{can_read:true,can_edit:true,can_create_draft:true}})
 const stage=()=>({unit_id:'pond-a',version:state.version,business_timezone:'Asia/Shanghai',timezone_version:2,permissions:{can_manage_species:true},standard_options:[{standard_id:'standard-a',species_id:'fish-a',stage_name:'成鱼'}],sources:[{entry_id:'entry-a',species_id:'fish-a',species_name:'鲈鱼',standard_id:'standard-a',active:true,actual_stage:{resolution:'KNOWN'},changes:[]}]})
 const point=()=>({unit_id:'pond-a',business_timezone:'Asia/Shanghai',timezone_version:2,depth_reference:'WATER_SURFACE_DOWN',depth_unit:'m',permissions:{can_read:true,can_configure:true},points:[{point_id:'point-a',name:'探头',metric_codes:[41206],attribution_state:'RESOLVED',version:state.version,current_profile:{position_action:'MOVE',measurement_role:'溶氧',layer:'表层',depth_m:'0'}}],changes:[]})
 const respond=(path,method,body)=>{
  if(state.denied)throw failure('SCOPE_FORBIDDEN',403)
  if(method!=='GET'){
   state.writes.push({path,body:structuredClone(body)})
   if(state.write)return state.write(path,body)
   throw offline()
  }
  if(state.held&&path===state.held.path)return state.held.promise
  if(path==='/alert-rules')return{items:[rule()],unit_options:[unit],metric_options:[metric],permissions:access,capabilities:{}}
  if(path==='/alert-rules/rule-a')return rule()
  if(path==='/alert-rules/rule-a/versions')return{items:[]}
  if(path==='/alert-baselines')return{items:[baseline()],unit_options:[unit],metric_options:[metric],permissions:access}
  if(path==='/alert-baselines/baseline-a/versions')return{items:[baseline()]}
  if(path==='/weather-source-options')return{items:[{station_id:'base-a',name:'甲基地'},{station_id:'base-b',name:'乙基地'}]}
  if(/^\/stations\/base-[ab]\/weather-sources$/.test(path))return weather(path.split('/')[2])
  if(path==='/alert-rule-imports')return{items:[document()],permissions:{can_read:true,can_edit:true},has_more:false,next_cursor:null}
  if(path==='/alert-rule-imports/import-a')return document()
  if(path.startsWith('/alert-rule-imports/import-a/pages?')){const page_no=Number(path.split('=').at(-1));return{import_id:'import-a',page_no,segments:[{segment_id:page_no===1?'segment-a':'segment-b',page_no,quote:'原始资料'+page_no}]}}
  if(path==='/alert-rule-import-options')return{permissions:{can_read:true,can_edit:true,can_create_draft:true},metric_options:[metric],unit_options:[unit],species_options:[],standard_options:[],baseline_permissions:{},baselines:[]}
  if(path==='/alert-rule-import-candidates/candidate-a')return candidate()
  if(path==='/species-alert-standards')return{unit_options:[unit],standards:[]}
  if(path==='/units/pond-a/species-stage-changes')return stage()
  if(path==='/alert-point-options')return{unit_options:[unit],permissions:{can_read:true,can_configure:true}}
  if(path==='/units/pond-a/alert-points')return point()
  if(path==='/alert-simulations')return{items:[]}
  throw Error('未声明的测试读取：'+path)
 }
 const h=farm(respond);h.permissions(rights);return{...h,state,respondBase:respond,rule,weather}
}
const rawTime='2026-10-20T09:30:00.123456+08:00'
const cases=[
 {route:'alertRuleEdit',options:{id:'rule-a'},edit(p){p.input(input('title','未保存规则'));p.input(input('reason','规则原因'));p.nodeInput({currentTarget:{dataset:{path:'condition',field:'value'}},detail:{value:'0'}});p.changeStep(2)},commit:p=>p.save(mark())},
 {route:'alertBaselineEdit',options:{id:'baseline-a'},edit(p){p.editCandidate();p.input(input('value','0'));p.input(input('provenance','基线依据'));p.input(input('reason','基线原因'))},commit:p=>p.save()},
 {route:'alertPoints',options:{unit_id:'pond-a'},edit(p){p.point(pick(0));p.edit(mark());p.timeChange({detail:{value:rawTime}});p.input(input('depth_m','0'));p.input(input('reason','测点原因'))},commit:p=>p.save()},
 {route:'sourceStages',options:{unit_id:'pond-a'},edit(p){p.create(mark({id:'entry-a'}));p.precision(pick(1));p.input(input('effectiveAt',rawTime));p.active({detail:{value:false}});p.input(input('reason','阶段原因'))},commit:p=>p.save()},
 {route:'alertWeatherEdit',options:{station_id:'base-a'},edit(p){p.provider(pick(1));p.points({detail:{value:['weather-a']}});p.input({detail:{value:'气象原因'}})},commit:p=>p.save()},
 {route:'alertImports',options:{},edit(p,h){const scope=h.f.session.snapshot();p.setData({file:{owner_user_id:scope.userId,owner_organization_id:scope.organizationId,local_path:'saved-original.pdf',client_asset_id:'file-a',name:'原件.pdf',size:20,mime:'application/pdf'}});p.input({detail:{value:'未保存资料名'}})},commit:p=>p.save()},
 {route:'alertImportDetail',options:{id:'import-a'},async edit(p){p.select({detail:{value:['segment-a']}});p.input({detail:{value:'原文原因'}});await p.page(pick(1))},commit:p=>p.create()},
 {route:'alertImportCandidate',options:{id:'candidate-a'},edit(p){p.input(input('title','未保存候选'));p.input(input('unresolved','仍需核对0\n保留原文'));p.input(input('reason','候选原因'));p.changeStep(3)},commit:p=>p.save(mark())},
 {route:'alertSimulation',options:{},edit(p){p.rule(pick(0));p.units({detail:{value:['pond-a']}});for(const [key,value] of Object.entries({startDate:'2026-10-19',startTime:'09:00',endDate:'2026-10-19',endTime:'10:00',reason:'未保存试算'}))p.input(input(key,value))},commit:p=>p.run()}
]
async function editCase(c,h=scene()){const p=page(c.route,h.f);p.onLoad(c.options);await p.onShow();assert.equal(p.data.error,'',c.route);await c.edit(p,h);assert(p.data.ordinaryDraftPresent,c.route);return{h,p}}
for(const c of cases)test(c.route+'普通稿跨离页/新实例保留选定对象、输入及原版本，不自动提交',async()=>{
 const{h,p}=await editCase(c),record=structuredClone(h.f.session.load(p.ordinaryStorageKey)),before=JSON.stringify(record.fields);p.onHide();const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();assert.equal(q.data.error,'',c.route);assert(q.data.ordinaryDraftPresent);assert.equal(q.data.ordinaryDraftConflict,false);assert.equal(q.data.ordinaryDraftBlocked,false);assert.equal(JSON.stringify(h.f.session.load(q.ordinaryStorageKey).fields),before);if(Object.prototype.hasOwnProperty.call(record.fields,'reason'))assert.equal(q.data.reason,record.fields.reason);assert.equal(h.state.writes.length,0);assert.equal(h.f.queue.list().length,0)
 if(c.route==='alertPoints'){assert.equal(q.data.form.actual_at,rawTime);assert.equal(q.data.form.depth_m,'0')}
 if(c.route==='sourceStages'){assert.equal(q.data.form.effectiveAt,rawTime);assert.equal(q.data.form.active,false)}
 if(c.route==='alertImportDetail'){assert.equal(q.data.selectedCount,1);assert.equal(q.data.pageNo,2)}
 if(c.route==='alertImports')assert.equal(q.data.file.local_path,'saved-original.pdf')
 q.onHide()
})

for(const c of cases.filter(c=>c.route!=='alertImports'))test(c.route+'远端改版保输入，未核对不发新命令，核对只读且显式更新基线',async()=>{
 const{h,p}=await editCase(c),record=structuredClone(h.f.session.load(p.ordinaryStorageKey));p.onHide();h.state.version++
 const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();assert(q.data.ordinaryDraftConflict,c.route);assert.equal(JSON.stringify(h.f.session.load(q.ordinaryStorageKey).fields),JSON.stringify(record.fields));await c.commit(q);assert.equal(h.state.writes.length,0);assert.equal(h.f.queue.list().length,0);await q.confirmOrdinaryDraft();assert.equal(q.data.error,'',c.route);assert.equal(q.data.ordinaryDraftConflict,false,c.route);assert.equal(h.state.writes.length,0);assert.notEqual(JSON.stringify(h.f.session.load(q.ordinaryStorageKey).base),JSON.stringify(record.base));q.onHide()
})

test('核对期间又改版不接受未显示的新版本，再点一次才明确接受；离页迟到不改草稿',async()=>{
 const c=cases[0],{h,p}=await editCase(c);p.onHide();h.state.version=4;const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();h.state.version=5;await q.confirmOrdinaryDraft();assert(q.data.ordinaryDraftConflict);assert.match(q.data.notice,/又有新版本/);assert.equal(h.f.session.load(q.ordinaryStorageKey).base.version,3);await q.confirmOrdinaryDraft();assert.equal(q.data.ordinaryDraftConflict,false);assert.equal(h.f.session.load(q.ordinaryStorageKey).base.version,5)
 h.state.version=6;await q.reload();const held=deferred();h.state.held={path:'/alert-rules/rule-a',promise:held.promise};const checking=q.confirmOrdinaryDraft();await new Promise(resolve=>setImmediate(resolve));q.onUnload();held.resolve(h.rule());await checking;assert.equal(h.f.session.load(q.ordinaryStorageKey).base.version,5);assert.equal(h.state.writes.length,0)
})

test('403清视图但保留底层草稿，恢复同账号权限后才恢复；换公司或账号不串',async()=>{
 const c=cases[0],{h,p}=await editCase(c),key=h.f.session.key(p.ordinaryStorageKey),record=structuredClone(h.stored.get(key));p.onHide();h.state.denied=true;const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();assert.equal(q.data.definition.title,'');assert.equal(q.data.ordinaryDraftPresent,false);assert.deepEqual(h.stored.get(key),record);assert.equal(h.f.session.load(q.ordinaryStorageKey,null),null)
 h.state.denied=false;h.permissions(rights);await q.reload();assert.equal(q.data.definition.title,'未保存规则');q.onHide();h.f.session.select({}, {organization_id:'company-b'});h.permissions(rights);const b=page(c.route,h.f);b.onLoad(c.options);await b.onShow();assert.equal(b.data.definition.title,'原规则');assert.equal(b.data.ordinaryDraftPresent,false);b.onHide();h.f.session.login({user:{user_id:'another-user'},access_token:'another'});h.f.session.select({}, {organization_id:'company-a'});h.permissions(rights);const a=page(c.route,h.f);a.onLoad(c.options);await a.onShow();assert.equal(a.data.definition.title,'原规则');assert.deepEqual(h.stored.get(key),record);a.onHide()
})

test('旧版本草稿不能覆盖待确认命令，恢复原body/UUID/CAS，普通稿仍保留',async()=>{
 const c=cases[4],{h,p}=await editCase(c);p.onHide();const original={station_id:'base-a',body:{client_command_id:'original-command',expected_version:2,provider:'TENCENT_LOCATION',observed_point_ids:['weather-a'],reason:'原待确认原因'}};h.f.session.save('rule-center-weather-command:v1',original)
 const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();assert(q.data.pending);assert.equal(q.data.reason,'原待确认原因');assert.equal(q.data.ordinaryDraftPresent,false);q.input({detail:{value:'不能替换'}});await q.retry();assert.equal(JSON.stringify(h.state.writes[0].body),JSON.stringify(original.body));assert.deepEqual(h.f.session.load('rule-center-weather-command:v1'),original);assert(h.f.session.load(q.ordinaryStorageKey));q.onHide()
})

test('另一基地原命令成功不删除本入口原基地草稿，也不拿普通稿替换原请求',async()=>{
 const c=cases[4],{h,p}=await editCase(c),originalDraftKey=p.ordinaryStorageKey,record=structuredClone(h.f.session.load(originalDraftKey));p.onHide();h.f.session.save('rule-center-weather-command:v1',{station_id:'base-b',body:{client_command_id:'base-b-command',expected_version:3,provider:'TENCENT_LOCATION',observed_point_ids:['weather-a'],reason:'乙基地原操作'}});h.state.write=(_path,body)=>({station_id:'base-b',version:body.expected_version+1})
 const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();assert.equal(q.data.stationId,'base-b');await q.retry();assert.equal(q.data.pending,false);assert.deepEqual(h.f.session.load(originalDraftKey),record);assert.equal(h.state.writes[0].body.client_command_id,'base-b-command');assert.equal(q.data.ordinaryDraftPresent,false);assert.equal(q.data.stationId,'base-b');q.onHide()
})

test('普通稿落盘失败挡新提交；明确放弃清理失败不丢输入，成功放弃后重开不复活',async()=>{
 const c=cases[0],h=scene(),p=page(c.route,h.f);p.onLoad(c.options);await p.onShow();const save=h.f.session.save.bind(h.f.session);let blocked=true;h.f.session.save=(key,value)=>{if(key.startsWith('ordinary-form:')&&blocked)throw Error('storage write failed');return save(key,value)};p.input(input('title','本机尚未保存'));p.input(input('reason','原因'));assert(p.data.ordinaryDraftSaveError);await p.save(mark());assert.equal(h.state.writes.length,0);assert.equal(p.data.definition.title,'本机尚未保存');blocked=false;p.persistOrdinaryDraft();blocked=true;await p.discardOrdinaryDraft();assert.equal(p.data.definition.title,'本机尚未保存');assert(p.data.ordinaryDraftSaveError);blocked=false;await p.discardOrdinaryDraft();assert.equal(p.data.definition.title,'原规则');assert.equal(h.f.session.load(p.ordinaryStorageKey,null),null);p.onHide();const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();assert.equal(q.data.ordinaryDraftPresent,false);q.onHide()
})

test('成功回执后清稿失败保留原待确认命令；恢复仅核对同UUID，不重复生效',async()=>{
 const c=cases[4],{h,p}=await editCase(c),save=h.f.session.save.bind(h.f.session);let blocked=true;h.f.session.save=(key,value)=>{if(key.startsWith('ordinary-form:')&&value===null&&blocked)throw Error('storage clear failed');return save(key,value)}
 h.state.write=(path,body)=>{if(h.state.receipts.has(body.client_command_id))return h.state.receipts.get(body.client_command_id);h.state.effects++;h.state.version=body.expected_version+1;const value={station_id:'base-a',version:h.state.version};h.state.receipts.set(body.client_command_id,value);return value}
 await p.save();assert(p.data.pending);const original=h.f.session.load('rule-center-weather-command:v1');assert(original);assert.equal(h.state.effects,1);await p.save();assert.equal(h.state.writes.length,1);p.onHide();const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();blocked=false;await q.retry();assert.equal(q.data.pending,false);assert.equal(h.state.effects,1);assert.equal(h.state.writes[1].body.client_command_id,original.body.client_command_id);assert.equal(h.f.session.load(q.ordinaryStorageKey,null),null);q.onHide()
})

test('同对象较早读取迟到不能覆盖较新版本或原草稿',async()=>{
 const c=cases[0],{h,p}=await editCase(c);p.onHide();const q=page(c.route,h.f);q.onLoad(c.options);const first=deferred(),second=deferred();let count=0;h.respond((path,method,body)=>path==='/alert-rules/rule-a'?(++count===1?first.promise:second.promise):h.respondBase(path,method,body));const old=q.onShow();await new Promise(resolve=>setImmediate(resolve));const fresh=q.reload();await new Promise(resolve=>setImmediate(resolve));h.state.version=5;second.resolve(h.rule());await fresh;first.resolve({...h.rule(),version:4});await old;assert.equal(q.data.rule.version,5);assert.equal(q.data.definition.title,'未保存规则');assert.equal(h.f.session.load(q.ordinaryStorageKey).base.version,3);assert.equal(h.state.writes.length,0);q.onHide()
})

test('PDF原生选件跨hide/show保留title/选择ticket和已保存原件',async()=>{
 const h=scene(),picked=deferred();h.f.files.save=async(_path,name,size,mime,scope)=>({name,size,mime,local_path:'saved.pdf',owner_user_id:scope.userId,owner_organization_id:scope.organizationId,client_asset_id:'chosen'});const p=page('alertImports',h.f,{chooseMessageFile:options=>picked.promise.then(options.success)});p.onLoad({});await p.onShow();p.input({detail:{value:'未保存名称'}});const choosing=p.choose();p.onHide();await p.onShow();picked.resolve({tempFiles:[{path:'temp.pdf',name:'原始.pdf',size:20}]});await choosing;assert.equal(p.data.file.local_path,'saved.pdf');assert.equal(p.data.title,'原始.pdf');assert.equal(p.data.selecting,false);assert(h.f.session.load(p.ordinaryStorageKey).fields.file);p.onHide();const q=page('alertImports',h.f);q.onLoad({});await q.onShow();assert.equal(q.data.title,'原始.pdf');q.onHide()
})

test('五个只读规则页不增加普通草稿配置、存储或输入框架',async()=>{
 for(const route of ['alertSettings','alertRules','alertPlan','alertSources','alertExplanation']){const h=scene(),p=page(route,h.f);p.onLoad({});await p.onShow();assert.equal(typeof p.persistOrdinaryDraft,'undefined',route);assert.equal(p.data.ordinaryDraftPresent,undefined,route);assert(![...h.stored.keys()].some(key=>key.includes('ordinary-form:')),route);p.onHide()}
})

test('失败读取不显示旧私有输入，也不删除原稿；同账号重读成功后恢复',async()=>{
 const c=cases[0],{h,p}=await editCase(c),record=structuredClone(h.f.session.load(p.ordinaryStorageKey));p.onHide();h.respond(()=>{throw offline()});const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();assert.equal(q.data.definition.title,'');assert(q.data.ordinaryDraftPresent);assert(q.data.ordinaryDraftBlocked);assert.deepEqual(h.f.session.load(q.ordinaryStorageKey),record);await q.save(mark());assert.equal(h.state.writes.length,0);h.respond(h.respondBase);await q.reload();assert.equal(q.data.definition.title,'未保存规则');assert.equal(q.data.ordinaryDraftBlocked,false);q.onHide()
})

test('新目录已失去原塘/基地时不取旧对象详情，旧稿保留且不套其他对象',async()=>{
 for(const c of [cases[2],cases[3],cases[4]]){
  const{h,p}=await editCase(c),key=h.f.session.key(p.ordinaryStorageKey),record=structuredClone(h.stored.get(key));p.onHide();const before=h.requests.length;h.respond((path,method,body)=>{
   if(path==='/alert-point-options')return{unit_options:[{...unit,unit_id:'pond-b'}],permissions:{can_read:true,can_configure:true}}
   if(path==='/species-alert-standards')return{unit_options:[{...unit,unit_id:'pond-b'}],standards:[]}
   if(path==='/weather-source-options')return{items:[{station_id:'base-b',name:'乙基地'}]}
   return h.respondBase(path,method,body)
  });const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();assert(!h.requests.slice(before).some(row=>row.path.startsWith('/units/pond-a/')||row.path==='/stations/base-a/weather-sources'),c.route);assert.deepEqual(h.stored.get(key),record);if(c.route==='alertPoints'||c.route==='sourceStages')assert.equal(q.data.form,null);else assert.equal(q.data.sources,null);q.onHide()
 }
})

test('只剩读取权限时不恢复可写草稿、不生成请求，重新授予原功能后才能恢复',async()=>{
 const c=cases[0],{h,p}=await editCase(c);p.onHide();h.permissions(['iot.alert_rules.read']);const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();assert(q.data.ordinaryDraftBlocked);assert.equal(q.data.definition.title,'原规则');await q.save(mark());assert.equal(h.state.writes.length,0);h.permissions(rights);await q.reload();assert.equal(q.data.definition.title,'未保存规则');assert.equal(q.data.ordinaryDraftBlocked,false);q.onHide()
})

test('PDF选件真实卸载或切公司后的迟到返回不保存到新页面/新公司',async()=>{
 for(const change of ['unload','company']){
  const h=scene(),picked=deferred();let saved=0;h.f.files.save=async()=>{saved++;return{local_path:'should-not-save'}};const p=page('alertImports',h.f,{chooseMessageFile:options=>picked.promise.then(options.success)});p.onLoad({});await p.onShow();p.input({detail:{value:'原公司原草稿'}});const key=h.f.session.key(p.ordinaryStorageKey),choosing=p.choose();if(change==='unload')p.onUnload();else{p.onHide();h.f.session.select({}, {organization_id:'company-b'});h.permissions(rights);await p.onShow()}picked.resolve({tempFiles:[{path:'late.pdf',name:'迟到.pdf',size:20}]});await choosing;assert.equal(saved,0);assert.equal(p.data.file,null);assert.equal(h.stored.get(key).fields.title,'原公司原草稿');assert.equal(h.f.queue.list().length,0);p.onHide()
 }
})

test('同对象新草稿不会被另一实例旧请求的成功回执清掉，旧命令优先且需重新核对',async()=>{
 const c=cases[4],{h,p}=await editCase(c),key=p.ordinaryStorageKey,record=structuredClone(h.f.session.load(key));const original={station_id:'base-a',body:{client_command_id:'another-original-command',expected_version:3,provider:'TENCENT_LOCATION',observed_point_ids:['weather-a'],reason:'另一实例原请求'}};h.f.session.save('rule-center-weather-command:v1',original)
 await p.save();assert.equal(h.state.writes.length,0);assert(p.data.pending);assert.deepEqual(p.command,original);assert.deepEqual(h.f.session.load(key),record)
 h.state.write=(_path,body)=>{h.state.version=body.expected_version+1;return{station_id:'base-a',version:h.state.version}};await p.retry();assert.equal(p.data.pending,false);assert.equal(h.state.writes.length,1);assert.deepEqual(h.state.writes[0].body,original.body);assert.deepEqual(h.f.session.load(key),record);assert(p.data.ordinaryDraftConflict);assert.equal(p.data.reason,'气象原因')
 await p.reload();assert.equal(p.data.reason,'气象原因');assert(p.data.ordinaryDraftConflict);await p.save();assert.equal(h.state.writes.length,1);await p.confirmOrdinaryDraft();assert.equal(p.data.ordinaryDraftConflict,false);assert.equal(h.f.session.load(key).base.version,4);p.onHide()
})

test('原命令tag保存失败时同页不能生成另一UUID，原请求持久化后才能手动重试',async()=>{
 const c=cases[0],{h,p}=await editCase(c),save=h.f.session.save.bind(h.f.session);let blocked=true;h.f.session.save=(key,value)=>{if(key==='rule-center-command:v1:rule-a'&&value&&blocked)throw Error('storage command failed');return save(key,value)}
 await p.save(mark());const original=structuredClone(p.command);assert(original);assert.equal(h.state.writes.length,0);assert.equal(h.f.session.load('rule-center-command:v1:rule-a',null),null);await p.save(mark());assert.equal(p.command.body.client_command_id,original.body.client_command_id);assert.equal(h.state.writes.length,0);await p.retry();assert.equal(h.state.writes.length,0)
 blocked=false;await p.retry();assert.equal(h.state.writes.length,1);assert.deepEqual(h.state.writes[0].body,original.body);assert.deepEqual(h.f.session.load('rule-center-command:v1:rule-a'),original);assert.equal(h.f.session.load(p.ordinaryStorageKey).submittedCommandId,original.body.client_command_id);p.onHide()
})

test('新规则已验证回执后续编辑使用新对象草稿键，不再占用新建入口',async()=>{
 const h=scene(),p=page('alertRuleEdit',h.f);p.onLoad({});await p.onShow();p.input(input('title','新规则'));await p.select({currentTarget:{dataset:{field:'unit_ids'}},detail:{value:['pond-a']}});p.input(input('reason','建档原因'))
 h.state.write=(_path,body)=>({...h.rule(),rule_id:'created-rule',version:1,draft_definition:structuredClone(body.definition)});await p.save(mark());assert.equal(p.data.pending,false);assert.equal(p.options.id,'created-rule');assert.equal(p.ordinaryStorageKey,'ordinary-form:rule:created-rule');assert.equal(h.f.session.load('ordinary-form:rule:new',null),null)
 p.input(input('title','新规则再修改'));assert.equal(h.f.session.load('ordinary-form:rule:created-rule').fields.definition.title,'新规则再修改');assert.equal(h.f.session.load('ordinary-form:rule:new',null),null);p.onHide()
})


test('同对象新页面修改后返回旧页面，先重读最新草稿而不预写旧输入',async()=>{
 const c=cases[0],{h,p}=await editCase(c),key=p.ordinaryStorageKey;p.onHide();const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();q.input(input('title','更新实例的新草稿'));q.input(input('reason','更新实例原因'));q.onHide();const newest=structuredClone(h.f.session.load(key));h.state.version=4;const before=h.requests.length
 await p.onShow();assert.equal(p.data.definition.title,'更新实例的新草稿');assert.equal(p.data.reason,'更新实例原因');assert(p.data.ordinaryDraftConflict);assert.equal(p.data.rule.version,4);assert.deepEqual(h.f.session.load(key),newest);assert(h.requests.length>before);assert.equal(h.state.writes.length,0);p.onHide()
})

test('旧页面已隐藏后直接卸载不再次保存旧输入，另一实例最新草稿与待确认请求都保留',async()=>{
 const c=cases[4],{h,p}=await editCase(c),key=p.ordinaryStorageKey;p.onHide();const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();q.input({detail:{value:'更新页面气象稿'}});q.onHide();const newest=structuredClone(h.f.session.load(key)),command={station_id:'base-a',body:{client_command_id:'hidden-original',expected_version:3,provider:'TENCENT_LOCATION',observed_point_ids:['weather-a'],reason:'原请求'}};h.f.session.save('rule-center-weather-command:v1',command)
 p.onUnload();assert.deepEqual(h.f.session.load(key),newest);assert.deepEqual(h.f.session.load('rule-center-weather-command:v1'),command);const r=page(c.route,h.f);r.onLoad(c.options);await r.onShow();assert(r.data.pending);assert.equal(r.data.reason,'原请求');assert.deepEqual(h.f.session.load(key),newest);assert.equal(h.state.writes.length,0);r.onHide()
})


test('hide保存失败后返回先fresh读取再恢复本页内存输入和错误，可重试落盘而不自动POST',async()=>{
 const c=cases[0],h=scene(),p=page(c.route,h.f);p.onLoad(c.options);await p.onShow();const save=h.f.session.save.bind(h.f.session);let blocked=true;h.f.session.save=(key,value)=>{if(key.startsWith('ordinary-form:')&&value&&blocked)throw Error('storage write failed');return save(key,value)};p.input(input('title','未落盘的新输入'));p.input(input('reason','仍未落盘原因'));const key=p.ordinaryStorageKey;p.onHide();assert.equal(h.f.session.load(key,null),null)
 const held=deferred();h.state.held={path:'/alert-rules/rule-a',promise:held.promise};const returning=p.onShow();await new Promise(resolve=>setImmediate(resolve));assert.equal(p.data.definition.title,'');blocked=false;held.resolve(h.rule());await returning;h.state.held=null;assert.equal(p.data.definition.title,'未落盘的新输入');assert.equal(p.data.reason,'仍未落盘原因');assert(p.data.ordinaryDraftSaveError);assert.equal(h.f.session.load(key,null),null);assert.equal(h.state.writes.length,0);assert(p.persistOrdinaryDraft());assert.equal(h.f.session.load(key).fields.definition.title,'未落盘的新输入');assert.equal(p.data.ordinaryDraftSaveError,'');p.onHide()
})

test('失败hide后另一实例已存新稿，返回保本页内存且不覆盖；明确放弃仅放弃本页失败输入',async()=>{
 const c=cases[0],h=scene(),p=page(c.route,h.f);p.onLoad(c.options);await p.onShow();const save=h.f.session.save.bind(h.f.session);let blocked=true;h.f.session.save=(key,value)=>{if(key.startsWith('ordinary-form:')&&value&&blocked)throw Error('storage write failed');return save(key,value)};p.input(input('title','P页未落盘输入'));p.input(input('reason','P页原因'));p.onHide();blocked=false;const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();q.input(input('title','Q页已落盘新稿'));q.input(input('reason','Q页原因'));q.onHide();const key=q.ordinaryStorageKey,newest=structuredClone(h.f.session.load(key));await p.onShow();assert.equal(p.data.definition.title,'P页未落盘输入');assert(p.data.ordinaryDraftLocalConflict);assert(p.data.ordinaryDraftBlocked);assert.deepEqual(h.f.session.load(key),newest);await p.save(mark());assert.equal(h.state.writes.length,0);assert.deepEqual(h.f.session.load(key),newest);await p.discardOrdinaryDraft();assert.equal(p.data.definition.title,'Q页已落盘新稿');assert.equal(p.data.reason,'Q页原因');assert.deepEqual(h.f.session.load(key),newest);assert.equal(p.data.ordinaryDraftLocalConflict,false);p.onHide()
})

test('失败hide内存稿只在fresh同身份有权限后恢复，换公司不泄露未落盘字段',async()=>{
 const c=cases[0],h=scene(),p=page(c.route,h.f);p.onLoad(c.options);await p.onShow();const save=h.f.session.save.bind(h.f.session);let blocked=true;h.f.session.save=(key,value)=>{if(key.startsWith('ordinary-form:')&&value&&blocked)throw Error('storage write failed');return save(key,value)};p.input(input('title','仅原公司未落盘'));p.input(input('reason','私有原因'));p.onHide();h.permissions(['iot.alert_rules.read']);await p.onShow();assert.equal(p.data.definition.title,'原规则');assert(p.data.ordinaryDraftBlocked);assert.equal(p.data.reason,'');h.permissions(rights);await p.reload();assert.equal(p.data.definition.title,'仅原公司未落盘');assert.equal(p.data.reason,'私有原因');p.onHide();h.f.session.select({}, {organization_id:'company-b'});h.permissions(rights);blocked=false;await p.onShow();assert.equal(p.data.definition.title,'原规则');assert.equal(p.data.reason,'');assert.equal(p.data.ordinaryDraftPresent,false);assert.equal(p.ordinaryFailedDraft,null);assert.equal(h.state.writes.length,0);p.onHide()
})

test('原pending请求成功不能清掉失败hide内存稿，原UUID/body仍优先',async()=>{
 const c=cases[4],h=scene(),p=page(c.route,h.f);p.onLoad(c.options);await p.onShow();const save=h.f.session.save.bind(h.f.session);let blocked=true;h.f.session.save=(key,value)=>{if(key.startsWith('ordinary-form:')&&value&&blocked)throw Error('storage write failed');return save(key,value)};await c.edit(p,h);p.onHide();blocked=false;const original={station_id:'base-a',body:{client_command_id:'external-pending',expected_version:3,provider:'TENCENT_LOCATION',observed_point_ids:['weather-a'],reason:'原请求原因'}};h.f.session.save('rule-center-weather-command:v1',original);await p.onShow();assert(p.data.pending);assert.equal(p.data.reason,'原请求原因');h.state.write=(_path,body)=>{h.state.version=body.expected_version+1;return{station_id:'base-a',version:h.state.version}};await p.retry();assert.deepEqual(h.state.writes[0].body,original.body);assert.equal(p.data.pending,false);assert.equal(p.data.reason,'气象原因');assert(p.data.ordinaryDraftConflict);assert(p.data.ordinaryDraftSaveError);assert.equal(h.f.session.load(p.ordinaryStorageKey,null),null);p.onHide()
})

test('首次读取失败时放弃入口明确禁用，重读成功后才能清理原本机稿',async()=>{
 const c=cases[0],{h,p}=await editCase(c),key=p.ordinaryStorageKey,record=structuredClone(h.f.session.load(key));p.onHide();h.respond(()=>{throw offline()});const q=page(c.route,h.f);q.onLoad(c.options);await q.onShow();assert.equal(q.data.ordinaryDraftCanDiscard,false);await q.discardOrdinaryDraft();assert.deepEqual(h.f.session.load(key),record);for(const c of cases){const markup=require('node:fs').readFileSync(require.resolve('../miniprogram/pages/'+c.route+'/index.wxml'),'utf8');assert.match(markup,/bindtap="discardOrdinaryDraft" disabled="\{\{loading \|\| saving \|\| !ordinaryDraftCanDiscard\}\}"/);assert(markup.includes('读取成功后可放弃'))}h.respond(h.respondBase);await q.reload();assert.equal(q.data.ordinaryDraftCanDiscard,true);await q.discardOrdinaryDraft();assert.equal(h.f.session.load(key,null),null);q.onHide()
})


test('仅切换规则步骤不生成未保存修改；已有内容修改仍记录当前步骤',async()=>{const h=scene(),p=page('alertRuleEdit',h.f);p.onLoad({id:'rule-a'});await p.onShow();p.changeStep(1);assert.equal(p.data.ordinaryDraftPresent,false);assert.equal(h.f.session.load(p.ordinaryStorageKey,null),null);p.onHide();const q=page('alertRuleEdit',h.f);q.onLoad({id:'rule-a'});await q.onShow();assert.equal(q.data.ordinaryDraftPresent,false);q.input(input('title','手动修改'));q.changeStep(2);assert.equal(q.data.ordinaryDraftPresent,true);assert.equal(h.f.session.load(q.ordinaryStorageKey).fields.step,2);q.onHide()})
