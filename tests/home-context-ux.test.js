const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const os=require('node:os'),{execFileSync}=require('node:child_process')
const {farm,page,pick,failure,deferred}=require('./production-page-harness')
const zeroHealth={evaluation_state:'RUNNING',units_without_sensors:0,stale_units:0,unconfigured_units:0,unknown_sensor_units:0,standard_incomplete_units:0,standard_conflict_units:0}
async function homeScene(value){
 const boot={member:{permissions:['iot.alerts.read','production.read']},units:[]},h=farm(url=>url==='/bootstrap'?boot:{scope:'COMPANY',coverage:{selected_unit_count:0},modules:{},units:{items:[],has_more:false}})
 let listener
 h.f.alerts={subscribe(fn){listener=fn;fn(value);return()=>{listener=null}},start(){},mute:async()=>({})}
 const p=page('home',h.f);await p.onShow()
 return{...h,p,emit:next=>listener(next)}
}
const alertState=(health,healthText='',items=[])=>({state:'AVAILABLE',health,healthText,items,error:'',errorStatus:0})

test('有公司规则预警时基础预警未配置仍只说明基础覆盖，不改持续监测状态或活动事件',async()=>{
 const original=alertState({...zeroHealth,evaluation_state:'NOT_STARTED',unconfigured_units:1},'1个塘基础预警未配置',[{alert_id:'company-rule-event',unit_id:'pond-a',status:'ACTIVE',severity:'CRITICAL'}]),before=JSON.stringify(original),h=await homeScene(original)
 const fact=h.p.data.alertCenter.healthAllFacts.find(row=>row.key==='unconfigured_units')
 assert.deepEqual(JSON.parse(JSON.stringify(fact)),{key:'unconfigured_units',label:'基础预警未配置',value:'1塘'})
 assert.equal(h.p.data.alertCenter.healthTitle,'监测未就绪');assert.equal(h.p.data.alertCenter.health.evaluation_state,'NOT_STARTED');assert.equal(h.p.data.alertCenter.items[0].alert_id,'company-rule-event');assert.equal(h.p.data.alertCenter.items[0].status,'ACTIVE');assert.equal(JSON.stringify(original),before);assert(h.requests.every(row=>row.method==='GET'));assert.equal(h.f.queue.list().length,0);h.p.onHide()
})

test('监测未启动、缺探头及标准未齐以结构字段摘要，长依据可展开且不冒充暂无风险',async()=>{
 const original=alertState({...zeroHealth,evaluation_state:'NOT_STARTED',units_without_sensors:12,standard_incomplete_units:8},'持续监测尚未启动；12个塘未接入探头；鱼种标准未齐 8塘'),before=JSON.stringify(original),h=await homeScene(original)
 assert.equal(h.p.data.alertCenter.healthTitle,'监测未就绪');assert.equal(h.p.data.alertCenter.healthUnready,true)
 assert.deepEqual(JSON.parse(JSON.stringify(h.p.data.alertCenter.healthFacts)),[{key:'evaluation',label:'持续监测',value:'未启动'},{key:'units_without_sensors',label:'未接探头',value:'12塘'}])
 assert.equal(h.p.data.alertCenter.healthText,original.healthText);assert.equal(h.p.data.alertHealthOpen,false)
 h.p.toggleAlertHealth();assert.equal(h.p.data.alertHealthOpen,true);assert.equal(JSON.stringify(original),before)
 assert.ok(h.requests.every(row=>row.method==='GET'));h.p.onHide()
})

test('缺少监测覆盖数字仍待核实，不从长文字提取数量，也不把未知指标补零',async()=>{
 const h=await homeScene(alertState({evaluation_state:'RUNNING'},'777个塘可能缺测，原依据保留'))
 assert.equal(h.p.data.alertCenter.healthUnready,true);assert.equal(h.p.data.alertCenter.healthTitle,'部分监测待核对')
 assert.ok(h.p.data.alertCenter.healthFacts.every(row=>row.value==='待核实'));assert.ok(!JSON.stringify(h.p.data.alertCenter.healthFacts).includes('777'))
 h.emit(alertState(zeroHealth,'新类型风险 999塘'))
 assert.equal(h.p.data.alertCenter.healthUnready,true);assert.equal(h.p.data.alertCenter.healthFacts[0].value,'待核对');assert.equal(h.p.data.alertCenter.healthText,'新类型风险 999塘')
 h.emit(alertState(zeroHealth));assert.equal(h.p.data.alertCenter.healthUnready,false);assert.equal(h.p.data.alertCenter.healthTitle,'暂无进行中预警');assert.equal(h.p.data.alertCenter.healthFacts.length,0)
 h.p.onHide()
})

test('标准冲突与过期数据保留明确摘要，实际预警及本人的停止提醒入口不变',async()=>{
 const alerts=Array.from({length:4},(_,index)=>({alert_id:'alert-'+index,unit_id:'pond-'+index,notification_generation:index+1,severity:'CRITICAL',locationText:'1号塘',typeText:'溶氧过低',valueText:'2.4 mg/L'})),h=await homeScene(alertState({...zeroHealth,stale_units:3,standard_conflict_units:2},'3个塘数据未更新；混养标准冲突 2塘',alerts))
 assert.equal(h.p.data.alertCenter.items.length,3);assert.equal(h.p.data.alertCenter.items[0].severity,'CRITICAL');assert.equal(h.p.data.alertCenter.items[0].valueText,'2.4 mg/L')
 assert.deepEqual(Array.from(h.p.data.alertCenter.healthFacts,row=>row.value),['3塘','2塘'])
 let muted;h.f.alerts.mute=async(row,id)=>{muted={row,id}}
 await h.p.muteAlert({currentTarget:{dataset:{id:'alert-0'}}});assert.equal(muted.row.alert_id,'alert-0');assert.equal(muted.row.notification_generation,1);assert.ok(muted.id)
 h.p.onHide()
})

const homeFlush=async()=>{for(let index=0;index<40;index++)await Promise.resolve()}
const homeAlert=(id='event-a',extra={})=>({alert_id:id,unit_id:'pond-a',status:'ACTIVE',severity:'WARNING',notification_generation:1,...extra})
function homeOverview(total=1,rows=[{unit_id:'pond-a',name:'1号塘',alerts:{state:'AVAILABLE',total}}],extra={}){
 return{scope:'COMPANY',coverage:{selected_unit_count:rows.length},modules:{alerts:{state:'AVAILABLE',total,items:[homeAlert()]},production:{state:'AVAILABLE',active_cycle_count:7,today_feed_kg:'12'},photos:{state:'AVAILABLE',today_count:8}},units:{items:rows,has_more:false},...extra}
}
async function liveHome({permissions=['iot.alerts.read'],overview=homeOverview()}={}){
 let current=overview,listener,read=async()=>current
 const boot={member:{permissions},units:[]},h=farm(url=>url==='/bootstrap'?boot:read(url))
 h.f.session.save('bootstrap',boot)
 h.f.alerts={subscribe(fn){listener=fn;fn(alertState({...zeroHealth},'',[]));return()=>{listener=null}},start(){},mute:async()=>({})}
 const p=page('home',h.f);await p.onShow()
 return{...h,p,emit:value=>listener&&listener(value),reader:fn=>{read=fn},overview:value=>{current=value}}
}

test('首页中心恢复及升级后读取完整概览，等待时只清旧预警数，不从摘要或has_more推总数',async()=>{
 const h=await liveHome({overview:homeOverview(223)}),queue=JSON.stringify(h.f.queue.list())
 assert.equal(h.p.data.overview.units.items[0].alertsText,'223条进行中预警')
 const held=deferred();h.reader(()=>held.promise)
 const pending=h.emit({...alertState({...zeroHealth},'',[]),has_more:true});await homeFlush()
 assert.equal(h.p.data.overview.units.items[0].alerts.total,null);assert.match(h.p.data.overview.units.items[0].alertsText,/更新/)
 assert.equal(h.p.data.overview.modules.production.today_feed_kg,'12');assert.equal(h.p.data.overview.modules.photos.today_count,8)
 held.resolve(homeOverview(0));await pending;await homeFlush()
 assert.equal(h.p.data.overview.units.items[0].alertsText,'暂无进行中预警');assert.equal(h.p.data.overview.modules.alerts.total,0)
 h.overview(homeOverview(240));h.reader(async()=>homeOverview(240));await h.emit({...alertState({...zeroHealth},'',[homeAlert('new-critical',{severity:'CRITICAL'})]),has_more:true});await homeFlush()
 assert.equal(h.p.data.overview.modules.alerts.total,240);assert.equal(h.p.data.overview.units.items[0].alertsText,'240条进行中预警')
 assert.equal(h.requests.filter(row=>row.path.startsWith('/overview?')).length,3);assert(h.requests.every(row=>row.method==='GET'));assert.equal(JSON.stringify(h.f.queue.list()),queue);h.p.onHide()
})

test('首页概览同步单飞合并轮询，声音和个人静音emit不重复请求，较早概览不能覆盖恢复',async()=>{
 const h=await liveHome(),first=deferred(),last=deferred();let calls=0,inFlight=0,maxInFlight=0
 h.reader(async()=>{calls++;inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);try{return await(calls===1?first.promise:last.promise)}finally{inFlight--}})
 const value=alertState({...zeroHealth},'',[homeAlert()]),pending=h.emit(value);await homeFlush()
 h.emit({...value,soundEnabled:true});h.emit({...value,items:[{...value.items[0],muted:true}]});await homeFlush();assert.equal(calls,1)
 h.emit(alertState({...zeroHealth},'',[homeAlert('critical',{severity:'CRITICAL'})]));h.emit(alertState({...zeroHealth},'',[]));await homeFlush();assert.equal(calls,1)
 first.resolve(homeOverview(99));await homeFlush();assert.equal(calls,2);assert.equal(maxInFlight,1);assert.equal(h.p.data.overview.units.items[0].alerts.total,null)
 last.resolve(homeOverview(0));await pending;await homeFlush();assert.equal(h.p.data.overview.modules.alerts.total,0);assert.equal(maxInFlight,1);h.p.onHide()
})

test('首页轮询保留已经展开的塘卡范围和筛选，完整数字独立于塘卡分页',async()=>{
 const rows=Array.from({length:40},(_,index)=>({unit_id:'pond-'+index,name:(index+1)+'号塘',alerts:{state:'AVAILABLE',total:1}})),h=await liveHome({overview:homeOverview(500,rows.slice(0,20),{units:{items:rows.slice(0,20),has_more:true,next_cursor:'page-2'}})})
 h.reader(async url=>url.includes('cursor=page-2')?homeOverview(500,rows.slice(20),{units:{items:rows.slice(20),has_more:true,next_cursor:'page-3'}}):homeOverview(500,rows,{units:{items:rows,has_more:true,next_cursor:'page-3'}}))
 await h.p.more();assert.equal(h.p.data.overview.units.items.length,40)
 await h.emit(alertState({...zeroHealth},'',[]));await homeFlush()
 assert.equal(h.p.data.overview.units.items.length,40);assert.equal(h.p.data.overview.modules.alerts.total,500);assert.equal(h.p.data.overview.units.next_cursor,'page-3')
 const url=new URL(h.requests.filter(row=>row.path.startsWith('/overview?')).at(-1).path,'http://test.invalid');assert.equal(url.searchParams.get('scope'),'COMPANY');assert.equal(url.searchParams.get('limit'),'40');assert.equal(url.searchParams.get('cursor'),null);h.p.onHide()
})

test('首页正在同步时继续查看单元会合并为下一次读取，不丢点击或并发请求',async()=>{
 const rows=Array.from({length:60},(_,index)=>({unit_id:'pond-'+index,alerts:{state:'AVAILABLE',total:0}})),h=await liveHome({overview:homeOverview(500,rows.slice(0,40),{units:{items:rows.slice(0,40),has_more:true,next_cursor:'page-3'}})}),held=deferred();let calls=0
 h.reader(async()=>++calls===1?held.promise:homeOverview(500,rows,{units:{items:rows,has_more:true,next_cursor:'page-4'}}))
 const pending=h.emit(alertState({...zeroHealth},'',[]));await homeFlush();const more=h.p.more();await homeFlush();assert.equal(calls,1);assert.equal(h.p.data.overviewMore,true)
 held.resolve(homeOverview(500,rows.slice(0,40),{units:{items:rows.slice(0,40),has_more:true,next_cursor:'page-3'}}));await pending;await more;await homeFlush()
 assert.equal(calls,2);assert.equal(h.p.data.overview.units.items.length,60);assert.equal(h.p.data.overview.modules.alerts.total,500);assert.equal(h.p.data.overviewMore,false);h.p.onHide()
})

test('首页初读期间中心轮询会排队读新快照，无预警读权的旧emit不阻断其他概况',async()=>{
 for(const readable of [true,false]){
  const permissions=readable?['iot.alerts.read']:['iot.telemetry.read'],boot={member:{permissions},units:[]},held=deferred();let listener,calls=0
  const h=farm(url=>url==='/bootstrap'?boot:++calls===1?held.promise:homeOverview(0)),p=page('home',h.f)
  h.f.session.save('bootstrap',boot);h.f.alerts={subscribe(fn){listener=fn;return()=>{listener=null}},start(){}}
  const loading=p.onShow();await homeFlush();listener(alertState({...zeroHealth},'',[]));await homeFlush();assert.equal(calls,1)
  held.resolve(homeOverview(99));await loading;await homeFlush();assert.equal(calls,readable?2:1);assert.equal(p.data.overview.modules.alerts.total,readable?0:99);assert.equal(p.data.overview.modules.production.today_feed_kg,'12');p.onHide()
 }
})

test('首页轮询概览失败保留其他关键数据但预警未知，403清权限且不再续拉',async()=>{
 const h=await liveHome(),beforeError=h.requests.length
 h.emit({state:'ERROR',items:[],health:null,error:'预警服务暂不可用',errorStatus:503});await homeFlush();assert.equal(h.requests.length,beforeError);assert.equal(h.p.data.overview.units.items[0].alerts.total,null);assert.match(h.p.data.overview.units.items[0].alertsText,/核实/)
 h.reader(async()=>{throw new Error('服务暂不可用')});await h.emit(alertState({...zeroHealth},'',[]));await homeFlush()
 assert.equal(h.p.data.overview.modules.alerts.total,null);assert.equal(h.p.data.overview.units.items[0].alerts.total,null);assert.match(h.p.data.overview.units.items[0].alertsText,/失败|核实/);assert.equal(h.p.data.overview.modules.production.today_feed_kg,'12');assert.match(h.p.data.overviewError,/不可用/)
 h.reader(async()=>{throw failure()});await h.emit(alertState({...zeroHealth},'',[]));await homeFlush();assert.equal(h.p.data.overview,null);assert.equal(Object.keys(h.p.data.permissions).length,0)
 const count=h.requests.length;h.emit(alertState({...zeroHealth},'',[homeAlert()]));await homeFlush();assert.equal(h.requests.length,count);h.p.onHide()
})

test('首页轮询迟到概览在换公司、切范围或隐藏后不能覆盖，撤去预警读权不追加请求',async()=>{
 for(const change of ['company','scope','hidden']){
  const h=await liveHome(),held=deferred();h.reader(()=>held.promise);const pending=h.emit(alertState({...zeroHealth},'',[]));await homeFlush()
  if(change==='hidden')h.p.onHide()
  else{
   if(change==='company')h.f.session.select({}, {organization_id:'company-b',name:'公司B'})
   h.reader(async()=>homeOverview(0,[],{scope:change==='scope'?'FOLLOWING':'COMPANY'}))
   if(change==='scope')await h.p.scope({currentTarget:{dataset:{scope:'FOLLOWING'}}});else await h.p.reload()
  }
  const before=JSON.stringify(h.p.data);held.resolve(homeOverview(999));await pending;await homeFlush();assert.equal(JSON.stringify(h.p.data),before,change)
  if(change!=='hidden')h.p.onHide()
 }
 const h=await liveHome({permissions:['iot.telemetry.read']}),count=h.requests.length;h.emit(alertState({...zeroHealth},'',[homeAlert()]));await homeFlush();assert.equal(h.requests.length,count);assert.equal(h.p.data.permissions['iot.alerts.read'],undefined);h.p.onHide()
})

for(const freshBeforeLate of [false,true])test('首页真实中心403失权后立即清顶部，旧200在'+(freshBeforeLate?'重新授权之后':'重新授权之前')+'回来均不能复活旧塘',async()=>{
 const oldEvent=homeAlert('old-private',{unit_id:'pond-b'}),newEvent=homeAlert('new-authorized'),heldOverview=deferred(),heldCenter=deferred();let fresh=false,holdOverview=false,holdCenter=false,pendingCenter
 const boot=()=>({member:{permissions:['iot.alerts.read']},units:[{unit_id:fresh?'pond-a':'pond-b'}]})
 const center=()=>({items:[fresh?newEvent:oldEvent],health:{...zeroHealth},has_more:false})
 const h=farm(url=>url==='/bootstrap'?boot():url.startsWith('/alert-center?')?holdCenter?heldCenter.promise:center():url.startsWith('/overview?')?holdOverview?heldOverview.promise:homeOverview(1):{items:[]}),p=page('home',h.f)
 h.f.session.save('bootstrap',boot())
 try{
  await p.onShow();await homeFlush();assert.equal(p.data.alertCenter.items[0].alert_id,'old-private');const generation=h.f.session.snapshot().generation,queue=JSON.stringify(h.f.queue.list())
  holdOverview=true;await h.f.alerts.refresh();await homeFlush();holdCenter=true;pendingCenter=h.f.alerts.refresh();await homeFlush()
  heldOverview.reject(failure('SCOPE_FORBIDDEN',403));await homeFlush()
  assert.equal(h.f.session.snapshot().generation,generation);assert.equal(p.data.alertCenter,null);assert.equal(p.data.overview,null);assert.equal(Object.keys(p.data.permissions).length,0)
  h.f.session.save('bootstrap',boot());h.f.alerts.toggleSound();h.f.alerts.toggleSound();assert.equal(p.data.alertCenter,null);assert.equal(p.alertReadDenied,true)
  const restore=async()=>{fresh=true;holdOverview=false;holdCenter=false;await p.reload();await homeFlush();assert.equal(p.data.permissions['iot.alerts.read'],true);assert.equal(p.data.alertCenter.items[0].alert_id,'new-authorized')}
  if(freshBeforeLate)await restore()
  heldCenter.resolve({items:[oldEvent],health:{...zeroHealth},has_more:false});await pendingCenter;await homeFlush()
  if(freshBeforeLate)assert.equal(p.data.alertCenter.items[0].alert_id,'new-authorized');else{assert.equal(p.data.alertCenter,null);await restore()}
  assert.equal(JSON.stringify(h.f.queue.list()),queue);assert(h.requests.every(row=>row.method==='GET'))
 }finally{heldCenter.resolve({items:[oldEvent],health:{...zeroHealth},has_more:false});if(pendingCenter)await pendingCenter;p.onHide();h.f.alerts.stop()}
})

test('首页无预警读权的闩锁不拦截退出、同公司重选或换公司失效，原本机队列保留',async()=>{
 for(const action of ['logout','same-company','other-company']){
  const boot={member:{permissions:['production.read']},units:[]},h=farm(url=>url==='/bootstrap'?boot:homeOverview(0)),p=page('home',h.f)
  h.f.session.save('bootstrap',boot);h.f.queue.add({path:'/photos',kind:'photo',payload:{note:'原本机现场记录'},files:[{local_path:'/persistent/original.jpg'}]});const key=h.f.session.key('queue:v1'),before=JSON.stringify(h.stored.get(key))
  try{
   await p.onShow();await homeFlush();assert.equal(p.alertReadDenied,true);assert.equal(p.data.overview.modules.production.today_feed_kg,'12')
   if(action==='logout')h.f.session.logout();else h.f.session.select({}, {organization_id:action==='same-company'?'company-a':'company-b',name:'当前选择公司'})
   assert.equal(p.data.overview,null,action);assert.equal(p.data.alertCenter,null,action);assert.equal(Object.keys(p.data.permissions).length,0,action);assert.equal(JSON.stringify(h.stored.get(key)),before,action)
  }finally{p.onHide();h.f.alerts.stop()}
 }
})

const a={unit_id:'a',name:'1号塘',station_id:'base-a',station_name:'东基地',group_id:'group-a',group_name:'一组',unit_type:'POND',status:'ACTIVE',business_timezone:'Asia/Shanghai'}
const b={...a,unit_id:'b',name:'2号塘'},readOnly={...a,unit_id:'c',name:'只读塘'}
function contextScene(){const h=farm(),p=page('daily/context',h.f);p.setData({stations:[{station_id:'base-a',name:'东基地'},{station_id:'base-b',name:'西基地'}],allGroups:[{group_id:'group-a',station_id:'base-a',name:'一组'},{group_id:'group-b',station_id:'base-b',name:'一组'}],allUnits:[a,b],overviewUnits:[a,readOnly]});p.filter();return{...h,p}}

test('相同塘只在概况卡出现一次，目录独有塘保留；只读概况不能设为当前作业',async()=>{
 const h=contextScene();h.permissions(['structure.unit.read']);h.f.setUnit(b)
 assert.deepEqual(h.p.data.summaryUnits.map(row=>[row.unit_id,row.canChoose]),[['a',true],['c',false]])
 assert.deepEqual(h.p.data.plainUnits.map(row=>row.unit_id),['b']);assert.deepEqual(h.p.data.units.map(row=>row.unit_id),['a','b'])
 h.p.openUnit({detail:{unit_id:'c'}});assert.equal(h.f.selectedUnit().unit_id,'b')
 await h.p.choose({currentTarget:{dataset:{id:'c'}}});assert.equal(h.f.selectedUnit().unit_id,'b');assert.match(h.p.data.error,/不在当前列表/)
 await h.p.choose({currentTarget:{dataset:{id:'a'}}});assert.equal(h.f.selectedUnit().unit_id,'a');assert.equal(h.routes.at(-1),'/pages/unit/index');assert.equal(h.f.queue.list().length,0)
})

test('按ID合并展示而非按名称，同名不同塘都保留，重复源不让同一塘再出现',()=>{
 const h=contextScene(),sameName={...a,unit_id:'different-pond',station_id:'base-b',group_id:'group-b',station_name:'西基地'}
 h.p.setData({overviewUnits:[a,a,sameName],allUnits:[a,b,b,sameName]});h.p.filter()
 assert.deepEqual(h.p.data.summaryUnits.map(row=>row.unit_id),['a','different-pond']);assert.deepEqual(h.p.data.plainUnits.map(row=>row.unit_id),['b'])
 assert.equal(h.p.data.allUnits.length,4);assert.equal(h.p.data.overviewUnits.length,3);assert.equal(h.p.data.summaryUnits[0].name,h.p.data.summaryUnits[1].name)
 assert.equal(h.p.data.summaryUnits[0].locationLabel,'东基地 / 一组');assert.equal(h.p.data.summaryUnits[1].locationLabel,'西基地 / 一组');assert.equal(h.p.data.plainUnits[0].locationLabel,'东基地 / 一组')
})

test('位置只用现有目录或服务已提供名称，概况只读身份不另补查询或把UUID当名称',()=>{
 const h=contextScene(),source={unit_id:'only-overview',name:'1号塘',station_id:'unknown-base',group_id:'unknown-group',station_name:'服务提供基地',group_name:'服务提供组'}
 h.p.setData({stations:[],allGroups:[],allUnits:[],overviewUnits:[source,{...source,unit_id:'no-names',station_name:undefined,group_name:undefined}]});h.p.filter()
 assert.equal(h.p.data.summaryUnits[0].locationLabel,'服务提供基地 / 服务提供组');assert.equal(h.p.data.summaryUnits[0].canChoose,false)
 assert.equal(h.p.data.summaryUnits[1].locationLabel,'');assert.equal(h.requests.length,0);assert.equal(source.name,'1号塘')
})

test('概况先返回也不提前开放选作业，目录到达后才在原卡显示选择能力',async()=>{
 const held=deferred(),h=farm(url=>url.startsWith('/overview?')?{units:{items:[a],has_more:false}}:url.startsWith('/units')?held.promise:{items:[]});h.permissions(['structure.unit.read','iot.telemetry.read'])
 const p=page('daily/context',h.f),loading=p.reload()
 for(let index=0;index<40&&!p.data.summaryUnits.length;index++)await Promise.resolve()
 assert.equal(p.data.summaryUnits.length,1);assert.equal(p.data.summaryUnits[0].canChoose,false)
 held.resolve({items:[a,b],has_more:false});await loading
 assert.equal(p.data.summaryUnits[0].canChoose,true);assert.deepEqual(p.data.plainUnits.map(row=>row.unit_id),['b']);assert.equal(h.f.selectedUnit(),null)
})

test('大字筛选保留原重置语义，可直接选任意组；同名组标基地，取消或非法索引不更改筛选',()=>{
 const h=contextScene(),before=JSON.stringify(h.p.data.allGroups)
 assert.equal(h.p.data.stationIndex,0);assert.equal(h.p.data.groupIndex,0);assert.equal(h.p.data.groupChoices[1].name,'东基地 / 一组')
 h.p.groupChoice(pick(2));assert.equal(h.p.data.station,null);assert.equal(h.p.data.group.group_id,'group-b');assert.equal(h.p.data.summaryUnits.length,0)
 h.p.stationChoice(pick(1));assert.equal(h.p.data.station.station_id,'base-a');assert.equal(h.p.data.group,null);assert.equal(h.p.data.groupIndex,0)
 h.p.groupChoice(pick(1));h.p.groupChoice(pick(0));assert.equal(h.p.data.station.station_id,'base-a');assert.equal(h.p.data.group,null)
 h.p.stationChoice(pick(0));assert.equal(h.p.data.station,null);assert.equal(h.p.data.group,null);assert.equal(h.p.data.summaryUnits.length,2)
 for(const value of [-1,9,0.5,'bad']){h.p.stationChoice(pick(value));h.p.groupChoice(pick(value))}
 assert.equal(h.p.data.stationIndex,0);assert.equal(h.p.data.groupIndex,0);assert.equal(JSON.stringify(h.p.data.allGroups),before);assert.equal(h.requests.length,0)
})

for(const type of ['feed','supplement'])test('仅有'+type+'权限仍使用原窄目录和原选择流程，不改读权或自动请求概况',async()=>{
 const h=farm(url=>url.startsWith('/production/'+type+'-unit-options')?{items:[a],has_more:false}:{items:[]});h.permissions(['production.'+type]);const p=page('daily/context',h.f)
 await p.reload();assert.equal(p.data.summaryUnits.length,0);assert.equal(p.data.plainUnits.length,1);assert.equal(p.data.plainUnits[0].unit_id,'a')
 assert.ok(h.requests.every(row=>row.method==='GET'&&row.path.startsWith('/production/'+type+'-unit-options')))
 await p.choose({currentTarget:{dataset:{id:'a'}}});assert.equal(h.routes.at(-1),'/pages/daily/index?type='+type.toUpperCase());assert.equal(h.f.selectedUnit().unit_id,'a');assert.equal(h.f.permissions()['production.read'],undefined)
})

test('拒绝读取后不保留新派生清单或已选筛选，不能从旧卡选择作业塘',async()=>{
 const h=contextScene();h.p.deny(failure());assert.equal(h.p.data.summaryUnits.length,0);assert.equal(h.p.data.plainUnits.length,0);assert.equal(h.p.data.units.length,0);assert.equal(h.p.data.stationChoices.length,1);assert.equal(h.p.data.groupChoices.length,1)
 await h.p.choose({currentTarget:{dataset:{id:'a'}}});assert.equal(h.f.selectedUnit(),null);assert.equal(h.routes.length,0)
})

test('单独重读概况失败后仍保留原授权目录选择，不因去重让交集塘消失',async()=>{
 const h=contextScene();h.p.setData({allUnits:[a],overviewUnits:[a]});h.p.filter();assert.equal(h.p.data.summaryUnits.length,1);assert.equal(h.p.data.plainUnits.length,0)
 h.respond(()=>{throw new Error('概况暂不可用')});await h.p.retryOverview()
 assert.equal(h.p.data.summaryUnits.length,0);assert.equal(h.p.data.plainUnits.length,1);assert.equal(h.p.data.plainUnits[0].unit_id,'a');assert.match(h.p.data.overviewError,/不可用/)
})

test('换公司时原动态目录一并清空，概况重算不能复活旧塘选择或旧位置名',async()=>{
 const h=farm(url=>url.startsWith('/overview?')?{units:{items:[a],has_more:false}}:url==='/units'?{items:[a]}:{items:[]});h.permissions(['structure.unit.read','iot.telemetry.read']);const p=page('daily/context',h.f);await p.reload();for(let index=0;index<40&&!p.data.summaryUnits.length;index++)await Promise.resolve()
 assert.equal(p.data.allUnits[0].unit_id,'a')
 h.f.session.select({}, {organization_id:'company-b',name:'公司B'});h.permissions(['structure.unit.read','iot.telemetry.read']);const held=deferred();h.respond(()=>held.promise);const loading=p.reload()
 assert.equal(p.data.allUnits.length,0);assert.equal(p.data.allGroups.length,0);assert.equal(p.data.plainUnits.length,0);assert.equal(p.data.summaryUnits.length,0)
 held.resolve({units:{items:[],has_more:false},items:[]});await loading;for(let index=0;index<40;index++)await Promise.resolve()
 assert.equal(p.data.units.length,0);assert.equal(p.data.summaryUnits.length,0);assert.equal(p.data.plainUnits.length,0);assert.equal(h.f.selectedUnit(),null)
})

test('首页关键统计先于预警、天气置于塘卡之后，状态依据与过滤控件都有明确入口',()=>{
 const root=path.join(__dirname,'../miniprogram/pages'),home=fs.readFileSync(path.join(root,'home/index.wxml'),'utf8'),context=fs.readFileSync(path.join(root,'daily/context/index.wxml'),'utf8'),config=JSON.parse(fs.readFileSync(path.join(root,'daily/context/index.json'),'utf8'))
 assert.ok(!home.includes('>生产概况<'));assert.ok(home.indexOf('class="overview-stats"')<home.indexOf('class="pond-alert-panel'))
 assert.ok(home.indexOf('<unit-summary')<home.indexOf('class="base-weather"'));assert.match(home,/wx:if="\{\{alertHealthOpen\}\}"/);assert.match(home,/alertCenter.healthText/);assert.match(home,/overviewIssuesOpen/);assert.match(home,/overview.business_date/)
 assert.ok(!context.includes('先选基地'));assert.ok(!context.includes('再选管理组'));assert.match(context,/wx:for="\{\{plainUnits\}\}"/);assert.ok(!context.includes('wx:for="{{units}}"'))
 assert.match(context,/wx:if="\{\{item.canChoose\}\}"[^>]*bindtap="choose"/);assert.equal(config.usingComponents['large-selector'],'/components/large-selector/index')
 for(const handler of ['stationChoice','groupChoice'])assert.match(context,new RegExp('bindchange="'+handler+'"'))
})

test('真实全局CSS下长公司名横排换行，地图不占整行挤出竖排（320/430px）',t=>{
 const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
 if(!fs.existsSync(chrome)){t.skip('当前环境没有可用Chrome，仅原生工具可补布局验收');return}
 const root=path.join(__dirname,'../miniprogram'),styles=[fs.readFileSync(path.join(root,'app.wxss'),'utf8'),fs.readFileSync(path.join(root,'pages/daily/context/index.wxss'),'utf8')].join('\n')
 for(const width of [320,430]){
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'huahai-context-layout-'))
  try{
   const css=styles.replace(/(-?[\d.]+)rpx/g,(_,value)=>Number(value)*width/750+'px'),html=path.join(folder,'index.html')
   fs.writeFileSync(html,`<!doctype html><meta charset="utf-8"><style>body{margin:0;width:${width}px;max-width:${width}px;font:17px sans-serif}view,image{display:block}text{display:inline}${css}</style><view class="screen context-page"><view class="context-topline"><view id="company" class="context-company">华海农业物联网养殖生产联合运营管理有限公司长名称验收</view><button id="map" class="context-map-entry"><image></image><text>基地塘图</text><text>›</text></button></view></view><script>const c=document.getElementById('company'),m=document.getElementById('map'),p=c.parentElement;document.body.setAttribute('data-measurement',JSON.stringify({bodyWidth:document.body.getBoundingClientRect().width,screenWidth:document.querySelector('.screen').getBoundingClientRect().width,companyWidth:c.getBoundingClientRect().width,companyHeight:c.getBoundingClientRect().height,mapWidth:m.getBoundingClientRect().width,containerWidth:p.getBoundingClientRect().width}));</script>`)
   const output=execFileSync(chrome,['--headless=new','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--user-data-dir='+path.join(folder,'profile'),'--window-size='+width+',900','--dump-dom','file://'+html],{encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']})
   const encoded=output.match(/data-measurement="([^"]+)"/);assert.ok(encoded,'浏览器应返回真实布局测量')
   const measured=JSON.parse(encoded[1].replaceAll('&quot;','"').replaceAll('&amp;','&'))
   assert.equal(measured.bodyWidth,width,'渲染容器应有明确宽度，不能依赖headless窗口最小宽度')
   assert.equal(measured.screenWidth,width,'实际页面布局宽度应为被测尺寸')
   assert.ok(measured.companyWidth>=140,`${width}px公司名不能被挤成一字一行：${JSON.stringify(measured)}`)
   assert.ok(measured.companyHeight<150,`${width}px公司名不应撑出竖排长列：${JSON.stringify(measured)}`)
   assert.ok(measured.mapWidth<=measured.containerWidth*.46,`${width}px地图按钮不能回到全局100%宽度：${JSON.stringify(measured)}`)
  }finally{fs.rmSync(folder,{recursive:true,force:true})}
 }
})

test('照片页先显示当前公司，以紧凑布局保留拍照、备注、筛选与相册同步入口',()=>{
 const root=path.join(__dirname,'../miniprogram/pages/gallery'),xml=fs.readFileSync(path.join(root,'index.wxml'),'utf8'),css=fs.readFileSync(path.join(root,'index.wxss'),'utf8')
 assert.match(xml,/class="gallery-company">\{\{session\.company\.name \|\| session\.company\.organization_name \|\| '当前公司'\}\}/)
 assert.ok(xml.indexOf('class="gallery-company"')<xml.indexOf('class="ui-card gallery-capture"'))
 assert.ok(!xml.includes('class="media-head"'));assert.ok(!xml.includes('>公司相册<'))
 for(const handler of ['category','photoUnit'])assert.match(xml,new RegExp('bindchange="'+handler+'"'))
 for(const handler of ['capture','dateAlbum','filter','sync','open','openDay','loadMore'])assert.match(xml,new RegExp('bindtap="'+handler+'"'))
 assert.match(xml,/value="\{\{note\}\}" bindinput="input"/);assert.match(xml,/data-source="camera"/);assert.match(xml,/data-source="album"/)
 assert.match(xml,/permissions\['photos\.submit'\]/);assert.match(xml,/permissions\['photos\.read'\]/)
 assert.match(css,/\.gallery-company\{[^}]*font-size:17px/);assert.match(css,/\.gallery-category-label\{[^}]*font-size:17px/)
 assert.match(xml,/本机待同步/);assert.match(xml,/wx:for="\{\{photoGroups\}\}"/)
})

test('真实全局CSS下相册并排动作不挤空选择器slot（320/430px）',t=>{
 const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';if(!fs.existsSync(chrome)){t.skip('当前环境无Chrome，布局仍需原生验收');return}
 const root=path.join(__dirname,'../miniprogram'),xml=fs.readFileSync(path.join(root,'pages/gallery/index.wxml'),'utf8'),styles=['app.wxss','pages/gallery/media.wxss','pages/gallery/index.wxss','components/large-selector/index.wxss'].map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n')
 const options=xml.slice(xml.indexOf('<view class="gallery-options">'),xml.indexOf('<view wx:if="{{noteExpanded}}"')),filters=xml.slice(xml.indexOf('<view class="gallery-filters">'),xml.indexOf('<view class="tabs media-category-tabs">'))
 const render=fragment=>fragment.replace(/<large-selector\b[^>]*>([\s\S]*?)<\/large-selector>/g,'<large-selector><button class="selector-trigger">$1</button></large-selector>').replace(/\{\{photoCategoryNames\[category\] \|\| '未知类别'\}\}/g,'普通照片').replace(/\{\{unitName\}\}/g,'全部归属单元').replace(/\{\{noteExpanded\?'收起备注':note\?'修改备注':'添加备注'\}\}/g,'添加备注')
 for(const width of [320,430]){const folder=fs.mkdtempSync(path.join(os.tmpdir(),'huahai-gallery-layout-'));try{
  const css=styles.replace(/(-?[\d.]+)rpx/g,(_,value)=>Number(value)*width/750+'px'),html=path.join(folder,'index.html');fs.writeFileSync(html,`<!doctype html><meta charset="utf-8"><style>body{margin:0;width:${width}px;max-width:${width}px;font:17px sans-serif}view,image,large-selector{display:block}text{display:inline}large-selector{min-width:0}${css}</style><view class="screen gallery-page"><view class="ui-card gallery-capture">${render(options)}</view>${render(filters)}</view><script>const size=selector=>{const b=document.querySelector(selector).getBoundingClientRect();return{width:b.width,height:b.height}};document.body.setAttribute('data-measurement',JSON.stringify({body:size('body'),screen:size('.screen'),category:size('.gallery-category'),note:size('.gallery-note-toggle'),unit:size('.gallery-unit-filter'),date:size('.gallery-date-button'),options:size('.gallery-options'),filters:size('.gallery-filters')}))</script>`)
  const output=execFileSync(chrome,['--headless=new','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--user-data-dir='+path.join(folder,'profile'),'--window-size='+width+',900','--dump-dom','file://'+html],{encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']}),encoded=output.match(/data-measurement="([^"]+)"/);assert(encoded);const measured=JSON.parse(encoded[1].replaceAll('&quot;','"').replaceAll('&amp;','&'));assert.equal(measured.body.width,width);assert.equal(measured.screen.width,width)
  assert(measured.category.width>=140,JSON.stringify(measured));assert(measured.unit.width>=140,JSON.stringify(measured));assert(measured.note.width<measured.options.width*.5,JSON.stringify(measured));assert(measured.date.width<measured.filters.width*.5,JSON.stringify(measured));assert(measured.options.height<100,JSON.stringify(measured));assert(measured.filters.height<100,JSON.stringify(measured));assert(measured.note.height>=48);assert(measured.date.height>=48)
 }finally{fs.rmSync(folder,{recursive:true,force:true})}}
})
