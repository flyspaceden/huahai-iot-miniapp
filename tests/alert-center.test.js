const assert=require('node:assert/strict'),test=require('node:test')
const {createAlertCenter,alertView,healthText,POLL_MS}=require('../miniprogram/services/alert-center')
const {createSession}=require('../miniprogram/services/session')
const {farm,page,deferred,failure}=require('./production-page-harness')
const event=(extra={})=>({alert_id:'alert-34',unit_id:'pond-34',station_id:'base-a',base_name:'海湾基地',pond_code:'34',pond_name:'34号塘',type_label:'溶氧偏低',severity:'HIGH',status:'ACTIVE',metric_label:'溶氧',value:'2.4',unit:'mg/L',observed_at:'2026-10-19T02:10:00Z',triggered_at:'2026-10-19T02:10:00Z',source_type:'DEVICE',notification_generation:1,muted:false,...extra})
const health={evaluation_state:'RUNNING',monitored_units:1,units_without_sensors:0,stale_units:0,rule_count:2,unconfigured_units:0,unknown_sensor_units:0}
function setup(){
 const stored=new Map(),timers=new Map(),calls=[];let ticks=0,plays=0,stops=0,destroys=0,vibrations=0,prompt=null,rows=[event()],stateHealth=health,responder=null,subscriptionResult,audioError
 const platform={getStorageSync:key=>stored.get(key),setStorageSync:(key,value)=>stored.set(key,value),createInnerAudioContext:()=>({play(){plays++},stop(){stops++},destroy(){destroys++},onError(fn){audioError=fn},onEnded(){}}),vibrateLong(){vibrations++},requestSubscribeMessage(options){prompt=options}}
 const session=createSession(platform);session.login({user:{user_id:'u'},access_token:'t'});session.select({}, {organization_id:'company-a'});session.save('bootstrap',{member:{permissions:['iot.alerts.read']}})
 const api={get:async path=>{calls.push({method:'GET',path});return responder?responder(path):{items:rows,health:stateHealth,has_more:false}},post:async(path,body)=>{calls.push({method:'POST',path,body});return path.includes('/mute')?{alert_id:'alert-34',notification_generation:body.notification_generation,muted:true}:subscriptionResult===undefined?{saved:true,source:'CLIENT_REPORTED',template_results:body.template_results}:subscriptionResult }}
 const service=createAlertCenter(platform,session,api,{set(fn,delay){assert.equal(delay,POLL_MS);const id=++ticks;timers.set(id,fn);return id},clear(id){timers.delete(id)}})
 return{service,session,platform,calls,timers,setRows:value=>{rows=value},setHealth:value=>{stateHealth=value},respond:fn=>{responder=fn},prompt:()=>prompt,counts:()=>({plays,stops,destroys,vibrations}),audioFail:()=>audioError({errMsg:'test'}),setSubscriptionResult:value=>{subscriptionResult=value}}
}
test('预警卡先定位基地塘号和类型；未接探头、持续监测中断、无规则均不算正常',()=>{
 const value=alertView(event());assert.equal(value.locationText,'海湾基地 · 34号塘');assert.equal(value.typeText,'溶氧偏低');assert.equal(value.valueText,'2.4 mg/L');assert.equal(value.timeText,'2026-10-19 10:10')
 assert.equal(alertView(event({pond_code:'34号塘',value:null})).locationText,'海湾基地 · 34号塘');assert.equal(alertView(event({value:null})).valueText,'')
 assert.equal(alertView(event({type_label:'数据中断',value:null})).typeText,'溶氧 · 数据中断');assert.equal(alertView(event({type_label:'数值偏低'})).typeText,'溶氧 · 数值偏低')
 assert.match(healthText({...health,units_without_sensors:1,rule_count:0,unconfigured_units:1}),/1个塘未接入探头.*1个塘基础预警未配置/)
 assert.match(healthText({...health,evaluation_state:'STALE',stale_units:2}),/持续监测已中断.*2个塘数据未更新/)
 assert.match(healthText({...health,evaluation_state:'NOT_STARTED'}),/尚未启动/)
 assert.equal(healthText(health),'')
 assert.match(healthText({...health,unconfigured_units:199,unknown_sensor_units:199}),/199个塘基础预警未配置.*199个塘监测尚未核实/)
 assert.match(healthText({...health,unconfigured_units:undefined,unknown_sensor_units:undefined}),/基础预警配置覆盖尚未核实.*探头接入范围尚未核实/)
})
test('规则部分待启动和依据不足分别说明，不将未知当正常',()=>{
 assert.match(healthText({...health,evaluation_state:'NOT_STARTED',started_rule_count:1,pending_rule_count:1}),/部分预警尚未启动/)
 assert.equal(healthText({...health,unknown_rule_count:2}),'2项预警依据不足')
})
test('已配置规则但尚未评价时保留监测未知和标准未齐，不误报未配置规则',async()=>{
 const h=setup();h.session.save('alert-sound-enabled',true);h.setRows([])
 h.setHealth({evaluation_state:'NOT_STARTED',last_evaluated_at:null,monitored_units:0,units_without_sensors:0,unknown_sensor_units:1,unconfigured_units:0,stale_units:0,rule_count:0,standard_incomplete_units:1,standard_conflict_units:0})
 await h.service.start();const result=h.service.snapshot()
 assert.equal(result.healthText,'持续监测尚未启动；1个塘监测尚未核实；鱼种标准未齐 1塘')
 assert.doesNotMatch(result.healthText,/尚未设置预警规则|未配置预警规则|基础预警未配置|安全/)
 assert.equal(result.items.length,0);assert.equal(h.counts().plays,0);assert.equal(h.counts().vibrations,0);assert(h.calls.every(row=>row.method==='GET'));h.service.stop()
})
test('未配置规则依据授权塘的配置覆盖计数，缺少或非法计数保持未知',()=>{
 const pending={...health,evaluation_state:'NOT_STARTED',rule_count:0,unknown_sensor_units:1,standard_incomplete_units:1,standard_conflict_units:1}
 assert.equal(healthText({...pending,unconfigured_units:1}),'持续监测尚未启动；1个塘基础预警未配置；1个塘监测尚未核实；鱼种标准未齐 1塘；混养标准冲突 1塘')
 for(const unconfigured_units of [undefined,null,-1,'0']){
  const text=healthText({...pending,unconfigured_units})
  assert.match(text,/基础预警配置覆盖尚未核实/);assert.match(text,/监测尚未核实.*鱼种标准未齐 1塘.*混养标准冲突 1塘/)
  assert.doesNotMatch(text,/尚未设置预警规则|未配置预警规则|基础预警未配置|安全/)
 }
})
test('默认静音；显式试听后才声音和震动；同事件不重响，等级或提醒版本变化再响',async()=>{
 const h=setup();await h.service.start();assert.equal(h.counts().plays,0);h.service.toggleSound();assert.equal(h.counts().plays,1);assert.equal(h.counts().vibrations,1)
 await h.service.refresh();assert.equal(h.counts().plays,1)
 h.setRows([event({severity:'CRITICAL',notification_generation:2})]);await h.service.refresh();assert.equal(h.counts().plays,2)
 h.setRows([event({severity:'CRITICAL',notification_generation:3})]);await h.service.refresh();assert.equal(h.counts().plays,3)
 h.service.toggleSound();h.setRows([event({alert_id:'new',severity:'CRITICAL'})]);await h.service.refresh();assert.equal(h.counts().plays,3)
 h.service.stop();assert.equal(h.timers.size,0)
})
test('个人停止仅当前事件版本，风险仍显示；服务端迟到旧结果不重开，升级解除静音',async()=>{
 const h=setup();h.session.save('alert-sound-enabled',true);await h.service.start();assert.equal(h.counts().plays,1)
 await h.service.mute(event(),'mute-command');const write=h.calls.find(row=>row.method==='POST');assert.equal(write.path,'/alert-center/alert-34/mute');assert.deepEqual(write.body,{notification_generation:1,client_command_id:'mute-command'})
 assert.equal(h.service.snapshot().items[0].status,'ACTIVE');assert.equal(h.service.snapshot().items[0].muted,true)
 await h.service.refresh();assert.equal(h.service.snapshot().items[0].muted,true);assert.equal(h.counts().plays,1)
 h.setRows([event({severity:'CRITICAL',notification_generation:2})]);await h.service.refresh();assert.equal(h.counts().plays,2);assert.equal(h.service.snapshot().items[0].muted,false)
 h.service.stop()
})
test('服务端个人静音、合成演练源不发前台声音，恢复后新事件可以再提醒',async()=>{
 const h=setup();h.session.save('alert-sound-enabled',true);h.setRows([event({muted:true}),event({alert_id:'exercise',test_only:true}),event({alert_id:'generator',source_type:'TEST_GENERATOR'})]);await h.service.start();assert.equal(h.counts().plays,0)
 h.setRows([event({status:'RESOLVED'})]);await h.service.refresh();assert.equal(h.counts().plays,0)
 h.setRows([event({alert_id:'after-recovery'})]);await h.service.refresh();assert.equal(h.counts().plays,1);h.service.stop()
})
test('后台停止轮询和声音，前台仅保留一个计时器；切公司和退出立即清空且迟到请求不显示或响铃',async()=>{
 const h=setup();h.session.save('alert-sound-enabled',true);await h.service.start();assert.equal(h.timers.size,1);await h.service.start();assert.equal(h.timers.size,1);await h.service.refresh();assert.equal(h.timers.size,1)
 h.service.stop();assert.equal(h.timers.size,0);assert(h.counts().stops>0)
 const held=deferred();h.respond(()=>held.promise);const pending=h.service.start();h.session.select({}, {organization_id:'company-b'});assert.equal(h.service.snapshot().items.length,0);assert.equal(h.service.snapshot().soundEnabled,false);held.resolve({items:[event()],health});await pending;assert.equal(h.service.snapshot().items.length,0);assert.equal(h.timers.size,0);assert.equal(h.counts().plays,1)
 h.session.save('bootstrap',{member:{permissions:['iot.alerts.read']}});h.respond(()=>({items:[event({alert_id:'b-event'})],health}));await h.service.start();assert.equal(h.service.snapshot().items[0].alert_id,'b-event');assert.equal(h.service.snapshot().soundEnabled,false);h.session.logout();assert.equal(h.service.snapshot().items.length,0);assert.equal(h.timers.size,0)
})
test('未授权不请求；404/网络错误和缺少health不是无预警；403清空并停止轮询',async()=>{
 const h=setup();h.session.save('bootstrap',{member:{permissions:[]}});await h.service.start();assert.equal(h.calls.length,0)
 h.session.save('bootstrap',{member:{permissions:['iot.alerts.read']}});h.respond(()=>{throw Object.assign(new Error('不存在'),{status:404})});await h.service.start();assert.equal(h.service.snapshot().state,'NOT_CONFIGURED');assert.match(h.service.snapshot().error,/尚未配置/)
 h.respond(()=>({items:[]}));await h.service.refresh();assert.equal(h.service.snapshot().state,'ERROR');assert.match(h.service.snapshot().error,/不完整/)
 h.respond(()=>{throw new Error('网络中断')});await h.service.refresh();assert.equal(h.service.snapshot().items.length,0);assert.match(h.service.snapshot().error,/网络/)
 h.respond(()=>{throw Object.assign(new Error('权限已变化'),{status:403})});await h.service.refresh();assert.equal(h.service.snapshot().state,'ERROR');assert.equal(h.timers.size,0)
})
test('微信模板未配置不弹授权不伪成功；只提交微信返回授权结果，不产生预警确认',async()=>{
 const h=setup();h.respond(()=>({state:'NOT_CONFIGURED',reason:'微信模板尚未配置'}));await assert.rejects(h.service.subscribeMessages('s1'),/尚未配置/);assert.equal(h.prompt(),null);assert(!h.calls.some(row=>row.method==='POST'))
 h.respond(()=>({state:'AVAILABLE',mode:'SUBSCRIBE',template_ids:['template-1']}));const pending=h.service.subscribeMessages('s2');await Promise.resolve();h.prompt().success({'template-1':'accept'});assert.equal(await pending,'已记录一次通知授权，实际发送由微信校验');const write=h.calls.find(row=>row.method==='POST');assert.equal(write.path,'/alert-notifications/subscriptions');assert.deepEqual(write.body,{template_results:{'template-1':'accept'},client_command_id:'s2'});assert(!h.calls.some(row=>/ack|resolve|review/.test(row.path)))
})
test('微信授权弹窗期间换公司、缺失模板回执、声音播放失败均明确失败',async()=>{
 const h=setup();h.respond(()=>({state:'AVAILABLE',mode:'SUBSCRIBE',template_ids:['template-1']}));let pending=h.service.subscribeMessages('s1');await Promise.resolve();h.prompt().success({});await assert.rejects(pending,/完整/);assert(!h.calls.some(row=>row.method==='POST'))
 pending=h.service.subscribeMessages('s2');await Promise.resolve();h.session.select({}, {organization_id:'company-b'});h.prompt().success({'template-1':'accept'});await assert.rejects(pending,/公司已切换/);assert(!h.calls.some(row=>row.method==='POST'))
 h.session.save('bootstrap',{member:{permissions:['iot.alerts.read']}});h.service.toggleSound();h.audioFail();assert.match(h.service.snapshot().soundError,/播放失败/);h.service.stop()
})
test('微信客户端接受仍须匹配服务端保存回执，空回执/不一致/伪服务端资格均不能提示已授权',async()=>{
 for(const response of [{},{saved:false,source:'CLIENT_REPORTED',template_results:{'template-1':'accept'}},{saved:true,source:'CLIENT_REPORTED',template_results:{'template-1':'reject'}},{saved:true,source:'SERVER_VERIFIED',template_results:{'template-1':'accept'}},{saved:true,source:'CLIENT_REPORTED',template_results:{'template-1':'accept','unknown':'accept'}}]){
  const h=setup();h.respond(()=>({state:'AVAILABLE',mode:'SUBSCRIBE',template_ids:['template-1']}));h.setSubscriptionResult(response);const pending=h.service.subscribeMessages('not-confirmed');await Promise.resolve();h.prompt().success({'template-1':'accept'});await assert.rejects(pending,/保存结果未确认/)
 }
})
test('AI正式中心按目标塘查询，接口失败不冒充空列表，与旧联调数据分开',async()=>{
 const h=farm(url=>url.startsWith('/alert-center?')?{items:[event()],health}:{items:[]}),p=page('aiDetection',h.f);h.permissions(['iot.alerts.read']);p.onLoad({unit_id:'pond-34'});await p.reload();assert.equal(p.data.center.items[0].locationText,'海湾基地 · 34号塘');assert(h.requests.some(row=>row.path==='/alert-center?unit_id=pond-34&status=ACTIVE'));assert.equal(p.data.waterMonitor,null)
 h.respond(url=>{if(url.startsWith('/alert-center?'))throw Object.assign(new Error('资源不存在'),{status:404});return{items:[]}});await p.loadCenter();assert.equal(p.data.center,null);assert.match(p.data.centerError,/尚未配置/)
})
test('当前中心401或403清旧页面；旧公司/离页迟到结果不复活目标塘',async()=>{
 for(const status of [401,403]){const h=farm(()=>({items:[event()],health})),p=page('aiDetection',h.f);h.permissions(['iot.alerts.read']);p.onLoad({unit_id:'pond-34'});await p.reload();h.respond(()=>{throw failure('AUTH_REQUIRED',status)});await p.loadCenter();assert.equal(p.data.center,null);assert.equal(p.data.unit,null);assert.equal(Object.keys(p.data.permissions).length,0)}
 for(const change of ['company','hidden']){const held=deferred(),h=farm(()=>({items:[],health})),p=page('aiDetection',h.f);h.permissions(['iot.alerts.read']);p.onLoad({unit_id:'pond-34'});await p.reload();h.respond(()=>held.promise);const pending=p.loadCenter();if(change==='company')h.f.session.select({}, {organization_id:'company-b'});else p.onHide();held.resolve({items:[event()],health});await pending;assert.equal(p.data.center,null)}
})
test('公司通知深链不拿当前公司token读另一公司塘，显式切换目标公司后再进目标塘',async()=>{
 const h=farm(()=>({items:[]})),p=page('aiDetection',h.f);h.permissions(['iot.alerts.read']);p.onLoad({unit_id:'pond-b',organization_id:'company-b'});await p.reload();assert.equal(h.requests.length,0);assert.equal(p.data.center,null);assert.equal(p.data.otherCompany,true);p.switchAlertCompany();assert(h.routes[0].includes('alert_company=company-b&alert_unit=pond-b'))
 const login=page('login',h.f);login.onLoad({alert_company:'company-b',alert_unit:'pond-b'});login.setData({companies:[{organization_id:'company-b',name:'B公司'}]});h.respond(url=>url==='/bootstrap'?{member:{permissions:['iot.alerts.read']}}:{access_token:'b-token'});await login.select({currentTarget:{dataset:{id:'company-b'}}});assert.equal(h.f.session.snapshot().organizationId,'company-b');assert(h.routes.at(-1).includes('/pages/aiDetection/index?unit_id=pond-b&organization_id=company-b'))
})
test('真实AI页面订阅收到服务ERROR/未配置/IDLE清旧中心，迟到中心响应不能复活；403和身份切换清整页',async()=>{
 for(const next of [{state:'ERROR',error:'网络中断',errorStatus:0},{state:'NOT_CONFIGURED',error:'预警中心尚未配置',errorStatus:404},{state:'IDLE',error:'',errorStatus:0},{state:'ERROR',error:'权限已失效',errorStatus:403}]){
  const h=farm(url=>url.startsWith('/alert-center?')?{items:[event()],health}:{items:[]});h.permissions(['iot.alerts.read']);let listener
  h.f.alerts={start(){},subscribe(fn){listener=fn;fn({state:'IDLE',items:[],error:'',errorStatus:0,soundEnabled:false,soundError:''});return()=>{listener=null}}}
  const p=page('aiDetection',h.f);p.onLoad({unit_id:'pond-34'});await p.onShow();assert.equal(p.data.center.items[0].alert_id,'alert-34')
  const held=deferred();h.respond(()=>held.promise);const pending=p.loadCenter();listener({...next,items:[],soundEnabled:false,soundError:''});assert.equal(p.data.center,null)
  held.resolve({items:[event()],health});await pending;assert.equal(p.data.center,null);assert.equal(p.data.centerLoading,false)
  if(next.errorStatus===403){assert.equal(p.data.unit,null);assert.equal(Object.keys(p.data.permissions).length,0)}else assert.equal(p.data.centerError,next.error)
  p.onHide();assert.equal(listener,null)
 }
 for(const change of ['company','logout']){
  const h=farm(url=>url.startsWith('/alert-center?')?{items:[event()],health}:{items:[]});h.permissions(['iot.alerts.read']);let listener
  h.f.alerts={start(){},subscribe(fn){listener=fn;return()=>{}}};const p=page('aiDetection',h.f);p.onLoad({unit_id:'pond-34'});await p.onShow();assert(p.data.center)
  if(change==='company')h.f.session.select({}, {organization_id:'company-b'});else h.f.session.logout()
  listener({state:'IDLE',items:[],error:'',errorStatus:0,soundEnabled:false,soundError:''});assert.equal(p.data.center,null);assert.equal(p.data.unit,null);assert.equal(p.data.channels.length,0);assert.equal(Object.keys(p.data.permissions).length,0);p.onHide()
 }
})
test('遥测或建议单独查看权限从首页公司中心入口仍能看当前塘，无选塘时引导选择而非空页',async()=>{
 for(const permission of ['iot.telemetry.read','iot.advice.read']){
  const h=farm(url=>url.endsWith('/iot/snapshot')?{items:[{gateway_id:'g',channel_id:'do',value:'4.5'}]}:url.endsWith('/advice')?{items:[{advice_id:'a',content:'现场建议'}]}:{items:[]});h.permissions([permission]);h.f.setUnit({unit_id:'pond-34',name:'34号塘'});const p=page('aiDetection',h.f);p.onLoad({all:'1'});await p.reload();assert.equal(p.data.centerOnly,false);assert.equal(p.data.unit.unit_id,'pond-34');assert(!h.requests.some(row=>row.path.startsWith('/alert-center')))
  const target=new URL(h.routes.at(-1),'https://page.invalid');assert.equal(target.pathname,'/pages/alertResources/index');const resource=page('alertResources',h.f);resource.onLoad(Object.fromEntries(target.searchParams));await resource.reload();if(permission==='iot.telemetry.read')assert.equal(resource.data.channels[0].value,'4.5');else assert.equal(resource.data.advice[0].content,'现场建议')
  h.f.setUnit(null);const empty=page('aiDetection',h.f);empty.onLoad({all:'1'});await empty.reload();assert.equal(empty.data.unit,null);assert.equal(h.routes.at(-1),'/pages/daily/context/index')
 }
})
test('基地显示严格遵循完整授权范围投影，筛选到单基地也不自行隐藏；统一基地上下文保留',async()=>{
 assert.equal(alertView(event({show_base_name:false})).locationText,'34号塘');assert.equal(alertView(event({show_base_name:true})).locationText,'海湾基地 · 34号塘');assert.equal(alertView(event({status:'RECOVERED'})).statusText,'已恢复')
 const h=setup();h.respond(()=>({items:[event({show_base_name:false})],health,location_context:{single_base:true,base_name:'海湾基地'},has_more:false}));await h.service.start();assert.equal(h.service.snapshot().location_context.base_name,'海湾基地');assert.equal(h.service.snapshot().items[0].locationText,'34号塘');h.service.stop()
})
test('病害演练只在本地显式进入独立GET，标签源必须为合成，不混正式中心或发通知/静音/声音',async()=>{
 const demo=event({alert_id:'pathogen-demo',alert_type:'PATHOGEN_RISK',type_label:'病害风险演练',test_only:true,source_type:'TEST_GENERATOR'}),h=farm(url=>url.startsWith('/alert-center/demo?')?{items:[demo],health}:{items:[]});h.f.config.localTest=true;h.permissions(['iot.alerts.read']);const p=page('aiDetection',h.f);p.onLoad({all:'1',demo:'1'});await p.reload();assert.equal(p.data.demoMode,true);assert.equal(p.data.center.items[0].testText,'演练数据');assert(h.requests.every(row=>row.method==='GET'&&row.path.startsWith('/alert-center/demo?')))
 p.alertSound();await p.subscribeAlerts();await p.muteAlert({currentTarget:{dataset:{id:'pathogen-demo'}}});p.openAlertUnit({currentTarget:{dataset:{unit:'pond-34'}}});assert.equal(h.routes.length,0);assert(h.requests.every(row=>row.method==='GET'))
 h.respond(()=>({items:[event()],health}));await p.loadCenter();assert.equal(p.data.center,null);assert.match(p.data.centerError,/演练数据来源不符/)
 const production=farm(()=>({items:[],health}));production.permissions(['iot.alerts.read']);const forbidden=page('aiDetection',production.f);forbidden.onLoad({demo:'1'});await forbidden.reload();assert.equal(production.requests.length,0);assert.match(forbidden.data.error,/演练未开启/)
})
test('已恢复通知严格识别ALL并直接读取历史，ACTIVE或非法状态保持活动列表',async()=>{
 for(const status of ['ALL','ACTIVE',undefined,'all','RECOVERED','ALL&unit_id=other']){
  const expected=status==='ALL'?'ALL':'ACTIVE',h=farm(url=>url.startsWith('/alert-center?')?{items:expected==='ALL'?[event({status:'RECOVERED'})]:[],health}:{items:[]});h.permissions(['iot.alerts.read']);const p=page('aiDetection',h.f);p.onLoad({unit_id:'pond-34',organization_id:'company-a',alert_status:status});await p.reload();assert.equal(p.data.centerStatus,expected);assert(h.requests.some(row=>row.path==='/alert-center?unit_id=pond-34&status='+expected));if(expected==='ALL')assert.equal(p.data.center.items[0].statusText,'已恢复')
 }
})
test('已恢复通知跨公司显式切换后保留ALL并回目标塘历史，不退回活动空列表',async()=>{
 const h=farm(()=>({items:[]}));h.permissions(['iot.alerts.read']);const notification=page('aiDetection',h.f);notification.onLoad({unit_id:'pond-b',organization_id:'company-b',alert_status:'ALL'});await notification.reload();assert.equal(h.requests.length,0);notification.switchAlertCompany();const choice=Object.fromEntries(new URL(h.routes.at(-1),'https://page.invalid').searchParams);assert.equal(choice.alert_status,'ALL')
 const login=page('login',h.f);login.onLoad(choice);login.setData({companies:[{organization_id:'company-b',name:'B公司'}]});h.respond(url=>url==='/bootstrap'?{member:{permissions:['iot.alerts.read']}}:url.startsWith('/alert-center?')?{items:[event({unit_id:'pond-b',status:'RECOVERED'})],health}:url==='/auth/company-context'?{access_token:'b-token'}:{items:[]});await login.select({currentTarget:{dataset:{id:'company-b'}}});const restored=Object.fromEntries(new URL(h.routes.at(-1),'https://page.invalid').searchParams);assert.equal(restored.alert_status,'ALL');assert.equal(restored.organization_id,'company-b');assert.equal(restored.unit_id,'pond-b');const p=page('aiDetection',h.f);p.onLoad(restored);await p.reload();assert.equal(p.data.centerStatus,'ALL');assert.equal(p.data.center.items[0].statusText,'已恢复');assert(h.requests.some(row=>row.path==='/alert-center?unit_id=pond-b&status=ALL'))
})

test('标准未齐和混养冲突只更新健康提示，不生成事件或播放声音',async()=>{
 const h=setup();h.session.save('alert-sound-enabled',true);h.setRows([]);h.setHealth({...health,standard_incomplete_units:2,standard_conflict_units:1});await h.service.start();assert.equal(h.service.snapshot().items.length,0);assert.equal(h.service.snapshot().healthText,'鱼种标准未齐 2塘；混养标准冲突 1塘');assert.equal(h.counts().plays,0);assert.equal(h.counts().vibrations,0);assert(h.calls.every(row=>row.method==='GET'));h.service.stop()
})

async function mutePage(route){
 let rows=[event()],calls=[],listener
 const value=()=>({state:'AVAILABLE',items:rows,health,healthText:'',error:'',errorStatus:0,has_more:false})
 const h=farm(url=>url==='/bootstrap'?{member:{permissions:['iot.alerts.read']},units:[]}:url.startsWith('/alert-center')?value():{scope:'COMPANY',coverage:{selected_unit_count:0},modules:{},units:{items:[],has_more:false}})
 h.permissions(['iot.alerts.read'])
 h.f.alerts={subscribe(fn){listener=fn;fn(value());return()=>{listener=null}},start(){if(listener)listener(value())},mute(row,id){const held=deferred();calls.push({row,id,...held});return held.promise}}
 const p=page(route,h.f);if(p.onLoad)p.onLoad({all:'1'});await p.onShow()
 return{...h,p,calls,rows:next=>{rows=next}}
}
const muteClick=id=>({currentTarget:{dataset:{id}}})
for(const route of ['home','aiDetection']){
 for(const outcome of ['success','failure'])test(route+'停止提醒在隐藏后'+outcome+'仍结束等待并保留错误，升级事件可再次操作',async()=>{
  const h=await mutePage(route),pending=h.p.muteAlert(muteClick('alert-34'))
  assert.equal(h.calls.length,1);assert.ok(h.calls[0].id);assert.equal(h.calls[0].row.notification_generation,1)
  h.p.onHide();if(outcome==='success')h.calls[0].resolve({muted:true});else h.calls[0].reject(new Error('停止提醒失败，请重新读取'))
  await pending;assert.equal(h.p.data.alertMuting,'');if(outcome==='failure')assert.match(h.p.data.alertNotice,/停止提醒失败/)
  h.rows([event({alert_id:'critical-new',severity:'CRITICAL',notification_generation:2})]);await h.p.onShow()
  if(outcome==='failure')assert.match(h.p.data.alertNotice,/停止提醒失败/)
  const center=route==='home'?h.p.data.alertCenter:h.p.data.center;assert.equal(center.items[0].status,'ACTIVE');assert.equal(center.items[0].muted,false)
  const next=h.p.muteAlert(muteClick('critical-new'));assert.equal(h.calls.length,2);h.calls[1].resolve({muted:true});await next;assert.equal(h.p.data.alertMuting,'');assert.equal(h.f.queue.list().length,0);h.p.onHide()
 })
 test(route+'隐藏再返回不提前解除仍在途的停止提醒操作',async()=>{
  const h=await mutePage(route),pending=h.p.muteAlert(muteClick('alert-34'));h.p.onHide();await h.p.onShow()
  assert.equal(h.p.data.alertMuting,'alert-34');await h.p.muteAlert(muteClick('alert-34'));assert.equal(h.calls.length,1)
  h.calls[0].resolve({muted:true});await pending;assert.equal(h.p.data.alertMuting,'');h.p.onHide()
 })
 for(const outcome of ['success','failure'])test(route+'重选同公司后原停止提醒'+outcome+'真正结束才清等待，不保留旧会话错误',async()=>{
  const h=await mutePage(route),pending=h.p.muteAlert(muteClick('alert-34'));h.p.onHide();h.f.session.clearCompany();h.f.session.select({}, {organization_id:'company-a'});h.permissions(['iot.alerts.read']);h.rows([event({alert_id:'next-alert'})]);await h.p.onShow()
  assert.equal(h.p.data.alertMuting,'alert-34');await h.p.muteAlert(muteClick('next-alert'));assert.equal(h.calls.length,1)
  if(outcome==='success')h.calls[0].resolve({muted:true});else h.calls[0].reject(new Error('旧会话停止失败'))
  await pending;assert.equal(h.p.data.alertMuting,'');assert.equal(h.p.data.alertNotice,'')
  const next=h.p.muteAlert(muteClick('next-alert'));assert.equal(h.calls.length,2);h.calls[1].resolve({muted:true});await next;assert.equal(h.p.data.alertMuting,'');h.p.onHide()
 })
 for(const outcome of ['success','failure'])test(route+'切公司后旧停止提醒'+outcome+'不清新操作或写旧错误',async()=>{
  const h=await mutePage(route),old=h.p.muteAlert(muteClick('alert-34'));h.p.onHide();h.f.session.select({}, {organization_id:'company-b'});h.permissions(['iot.alerts.read']);h.rows([event({alert_id:'company-b-alert'})]);await h.p.onShow()
  const current=h.p.muteAlert(muteClick('company-b-alert'));assert.equal(h.calls.length,2)
  if(outcome==='success')h.calls[0].resolve({muted:true});else h.calls[0].reject(new Error('旧公司停止失败'))
  await old;assert.equal(h.p.data.alertMuting,'company-b-alert');assert.equal(h.p.data.alertNotice,'')
  h.calls[1].resolve({muted:true});await current;assert.equal(h.p.data.alertMuting,'');assert.equal(h.f.queue.list().length,0);h.p.onHide()
 })
 for(const outcome of ['success','failure'])test(route+'停止提醒'+outcome+'回包不写已经卸载的页面',async()=>{
  const h=await mutePage(route),pending=h.p.muteAlert(muteClick('alert-34'));h.p.onUnload();let writes=0;h.p.setData=()=>{writes++}
  if(outcome==='success')h.calls[0].resolve({muted:true});else h.calls[0].reject(new Error('停止提醒失败'))
  await pending;assert.equal(writes,0)
 })
}
