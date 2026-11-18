const {displayError,telemetrySourceNames:sourceNames,qualityNames,calibrationNames}=require('./labels')
const {readUnit,isForbidden}=require('./overview')
const {timeView}=require('../pages/history/display')
const {alertView,healthText}=require('./alert-center')
const noticeIdPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const drillService=require('./alert-drill')
const historySources=require('./telemetry-sources')
const resourceGone=error=>error&&error.status===404&&error.reason_code==='RESOURCE_NOT_FOUND'
const metricNames={41201:'水温',41202:'酸碱度（pH）',41203:'浊度',41204:'电导率',41206:'溶解氧',41207:'氨氮',41208:'亚硝酸盐',41209:'蓝绿藻浓度'}
function createAlertPage(f, resourcePage=false){ return {
 data:{localRuleDrill:!!drillService.configuredRun(f.config),drillRequested:false,drill:null,drillLoading:false,drillError:'',resourcePage,view:resourcePage?'monitor':'alerts',localAlertDemo:!!(f.config&&f.config.localTest),demoMode:false,center:null,centerError:'',centerLoading:false,centerStatus:'ACTIVE',noticeOnly:false,soundEnabled:false,soundError:'',alertNotice:'',alertMuting:'',otherCompany:false,centerOnly:false,unit:null,channels:[],alerts:[],advice:[],points:[],snapshot:{},waterMonitor:null,waterMonitorError:'',error:'',trendError:'',sources:[],sourceIndex:-1,sourcesLoading:false,trendLoading:false,trendLoaded:false,loading:false,selectedChannel:'',selectedChannelLabel:'',alertsCursor:null,alertsHasMore:false,alertsLoadingMore:false,adviceCursor:null,adviceHasMore:false,adviceLoadingMore:false},
 onLoad(options={}){
  this.drillRunId=!resourcePage&&drillService.localEnabled(f.config)&&typeof options.drill_run_id==='string'?options.drill_run_id.toLowerCase():''
  this.drillRequested=!!this.drillRunId;this.setData({drillRequested:this.drillRequested})
  if(resourcePage)this.setData({view:['monitor','records','reference','advice','reminders'].includes(options.view)?options.view:'monitor'})
  this.readUnitId=options.unit_id||'';this.stationId=this.readUnitId?'':options.station_id||'';this.targetCompany=options.organization_id||''
  this.companyCenter=options.all==='1'||options.demo==='1';this.demoRequested=options.demo==='1'
  this.noticeId=!resourcePage&&typeof options.alert_id==='string'&&noticeIdPattern.test(options.alert_id)?options.alert_id.toLowerCase():''
  this.invalidNotice=!resourcePage&&!!options.alert_id&&(!this.noticeId||!this.targetCompany||!this.readUnitId||this.companyCenter||this.drillRequested)
  const legacyNotice=!resourcePage&&this.targetCompany&&this.readUnitId&&options.alert_status===undefined
  const status=this.noticeId||legacyNotice?'ALL':['ALL','ACTIVE'].includes(options.alert_status)?options.alert_status:'ACTIVE'
  this.setData({demoMode:this.demoRequested&&this.data.localAlertDemo,centerStatus:status,noticeOnly:!!this.noticeId})
  this.initialGateway=options.gateway_id||'';this.initialChannel=options.channel_id||''
 },
 onShow(){this.hidden=false;this.centerReady=false;this.alertContext=f.session.snapshot();if(this.drillRequested){const generation=this.alertContext.generation;if(f.session.subscribe)this.drillUnsubscribe=f.session.subscribe(()=>{if(!this.hidden&&f.session.snapshot().generation!==generation){this.drillSequence=(this.drillSequence||0)+1;this.setData({drill:null,drillLoading:false,drillError:'登录或公司已切换，请重新读取'})}});return this.loadDrill()}if(f.alerts){this.alertUnsubscribe=f.alerts.subscribe(value=>this.alertUpdate(value));f.alerts.start()}return this.reload().then(()=>{this.centerReady=true})},onHide(){this.hidden=true;this.centerReady=false;this.drillSequence=(this.drillSequence||0)+1;if(this.drillUnsubscribe){this.drillUnsubscribe();this.drillUnsubscribe=null}if(this.alertUnsubscribe){this.alertUnsubscribe();this.alertUnsubscribe=null}this.centerSequence=(this.centerSequence||0)+1;this.sequence=(this.sequence||0)+1;this.trendSequence=(this.trendSequence||0)+1},onUnload(){this.unloaded=true;this.muteAttempt=null;this.onHide()},
 async loadDrill(){if(!this.drillRequested||this.hidden)return;const scope=f.session.snapshot(),sequence=this.drillSequence=(this.drillSequence||0)+1;this.setData({drill:null,drillLoading:true,drillError:''});if(!scope.organizationId||!scope.userId){this.setData({drillLoading:false,drillError:'请先登录并选择演练所属公司'});return}const permissions=f.permissions();if(!permissions['iot.alerts.read']||!permissions['iot.alert_simulations.read']){this.setData({drillLoading:false,drillError:'当前账号没有本地演练查看权限'});return}try{const value=await drillService.read(f,this.drillRunId,scope);if(this.hidden||sequence!==this.drillSequence||scope.generation!==f.session.snapshot().generation)return;this.setData({drill:value})}catch(error){if(this.hidden||sequence!==this.drillSequence||scope.generation!==f.session.snapshot().generation)return;f.sessionExpired(error,scope);this.setData({drill:null,drillError:displayError(error,'演练读取失败，请重试')})}finally{if(!this.hidden&&sequence===this.drillSequence&&scope.generation===f.session.snapshot().generation)this.setData({drillLoading:false})}},
 alertUpdate(value){
  if(this.hidden)return
  const current=f.session.snapshot(),changed=this.alertContext&&current.generation!==this.alertContext.generation
  if(changed||value.errorStatus===401||value.errorStatus===403){this.centerReady=false;this.deny(new Error(changed?'登录或公司已切换，请重新读取':value.error||'预警访问权限已失效'));return}
  if(this.drillRequested||this.data.otherCompany||this.data.demoMode)return
  this.setData({soundEnabled:value.soundEnabled,soundError:value.soundError})
  if(this.noticeId&&value.state!=='AVAILABLE')return
  if(value.state!=='AVAILABLE'){this.centerSequence=(this.centerSequence||0)+1;this.setData({center:null,centerLoading:value.state==='LOADING',centerError:value.error||''});return}
  if(this.centerReady&&!resourcePage)this.loadCenter()
 },
 expired(error,sequence,scope,unitId,trendSequence){const current=f.session.snapshot();if(error.status!==401||this.hidden||sequence!==this.sequence||!this.data.unit||this.data.unit.unit_id!==unitId||trendSequence!==undefined&&trendSequence!==this.trendSequence||current.generation!==scope.generation+1||current.userId||current.organizationId||current.token)return false;this.deny(error);return true},
 deny(error){this.centerSequence=(this.centerSequence||0)+1;this.sequence=(this.sequence||0)+1;this.trendSequence=(this.trendSequence||0)+1;this.setData({center:null,centerError:'',centerLoading:false,soundEnabled:false,soundError:'',unit:null,channels:[],alerts:[],advice:[],points:[],snapshot:{},waterMonitor:null,permissions:{},selectedChannel:'',selectedChannelLabel:'',sources:[],sourceIndex:-1,sourcesLoading:false,trendLoading:false,trendLoaded:false,loading:false,alertsHasMore:false,adviceHasMore:false,alertsLoadingMore:false,adviceLoadingMore:false,error:displayError(error)})},
 async reload(){
  if(this.invalidNotice){this.deny(new Error('通知中的预警信息无效'));return}
  if(this.drillRequested)return this.loadDrill()
  if(this.demoRequested&&!this.data.localAlertDemo){this.deny(new Error('本地病害预警演练未开启'));return}
  if(this.targetCompany&&(!f.session.snapshot().userId||!f.session.snapshot().organizationId)){this.deny(new Error('请先登录并选择通知所属公司'));this.setData({otherCompany:true});return}
  if(!f.requireCompany(this))return
  this.alertContext=f.session.snapshot()
  if(this.targetCompany&&this.targetCompany!==f.session.snapshot().organizationId){this.deny(new Error('这条预警属于其他公司，请先切换公司'));this.setData({otherCompany:true});return}
  this.setData({otherCompany:false})
  if(this.noticeId){
   this.setData({noticeOnly:true,centerOnly:false,error:''})
   if(!this.data.permissions||this.data.permissions['iot.alerts.read']!==true){this.deny(new Error('当前账号没有预警查看权限'));return}
   return this.loadCenter()
  }
  const sequence=(this.sequence||0)+1;this.sequence=sequence;this.trendSequence=(this.trendSequence||0)+1
  const bootstrap=f.session.load?f.session.load('bootstrap',{}):{},directory=f.session.load?f.session.load('directory',{}):{}
  const station=this.stationId&&((bootstrap.stations||[]).find(x=>x.station_id===this.stationId)||{station_id:this.stationId,name:'基地预警'}),canAlerts=!this.data.permissions||this.data.permissions['iot.alerts.read']===true,centerOnly=canAlerts&&(resourcePage?this.data.view==='reminders':this.companyCenter||!this.readUnitId&&!station&&!f.selectedUnit()),unit=centerOnly?{unit_id:'COMPANY',name:'公司预警',path:(f.session.snapshot().company||{}).name||'全部授权塘口'}:station?{unit_id:station.station_id,name:station.name,path:station.name}:readUnit(f,this.readUnitId)
  this.resourcePath=station?'/stations/'+station.station_id:'/units/'+(unit&&unit.unit_id)
  this.setData({stationOnly:!!station,centerOnly})
  if(!unit){this.setData({unit:null,channels:[],alerts:[],advice:[],points:[],waterMonitor:null,selectedChannel:'',selectedChannelLabel:'',sources:[],sourceIndex:-1,sourcesLoading:false,trendLoading:false,trendLoaded:false,loading:false});f.route('/pages/daily/context/index');return}
  const context={resource:station||unit,bootstrap,directory};this.timeContext=context
  const display=value=>timeView(value,context.resource,context.bootstrap,context.directory)
  const scope=f.session.snapshot(),generation=scope.generation,active=()=>!this.hidden&&sequence===this.sequence&&generation===f.session.snapshot().generation&&this.data.unit&&this.data.unit.unit_id===unit.unit_id
  this.setData({unit,loading:true,error:'',channels:[],alerts:[],advice:[],points:[],snapshot:{},waterMonitor:null,waterMonitorError:'',selectedChannel:'',selectedChannelLabel:'',trendError:'',sources:[],sourceIndex:-1,sourcesLoading:false,trendLoading:false,trendLoaded:false,alertsCursor:null,alertsHasMore:false,alertsLoadingMore:false,adviceCursor:null,adviceHasMore:false,adviceLoadingMore:false})
  const centerTask=resourcePage?Promise.resolve():this.loadCenter()
  if(centerOnly||!resourcePage){await centerTask;if(active()){this.setData({loading:false});if(!canAlerts){const view=this.data.permissions&&this.data.permissions['iot.telemetry.read']?'monitor':this.data.permissions&&this.data.permissions['iot.advice.read']?'advice':'';if(view)f.route('/pages/alertResources/index'+f.query({unit_id:unit.unit_id,view}))}}return}
  const allowed=code=>(!this.data.permissions||this.data.permissions[code]===true)&&(!resourcePage||({
    'iot.telemetry.read':'monitor','iot.advice.read':'advice','iot.alerts.read':this.data.view==='reference'?'reference':'records'
   })[code]===this.data.view)
  const guarded=promise=>promise.catch(error=>{if(!this.expired(error,sequence,scope,unit.unit_id)&&active()&&(isForbidden(error)||resourcePage&&this.data.view==='monitor'&&resourceGone(error)))this.deny(error);throw error})
  const r=await Promise.allSettled([!station&&allowed('iot.telemetry.read')?f.api.get(this.resourcePath+'/iot/snapshot'):Promise.resolve(null),allowed('iot.alerts.read')&&(!resourcePage||this.data.view==='records')?f.api.get(this.resourcePath+'/alerts'):Promise.resolve(null),!station&&allowed('iot.advice.read')?f.api.get(this.resourcePath+'/advice'):Promise.resolve(null),allowed('iot.alerts.read')&&(!resourcePage||this.data.view==='reference')?f.api.get(this.resourcePath+'/water-monitor'):Promise.resolve(null)].map(guarded))
  if(!active())return
  const errors=[]
  if(r[0].status==='fulfilled'&&r[0].value){
   try{
   const snapshot=r[0].value
   if(snapshot.unit_id!==undefined||snapshot.station_id!==undefined){const scoped=historySources.unitContext(snapshot,unit);context.resource=scoped;this.setData({unit:scoped})}
   let channels=f.items(r[0].value).map(x=>({...x,key:x.gateway_id+':'+x.channel_id,metricLabel:x.metric_name||metricNames[x.metric_code]||(x.metric_code?'指标 '+x.metric_code:'监测指标'),sourceLabel:sourceNames[x.source_type]||'来源待核对',qualityLabel:qualityNames[x.quality]||'采集质量待核对',calibrationLabel:calibrationNames[x.calibration_state]||'标定状态待核对',observedTime:display(x.observed_at)}))
   const target=this.initialGateway&&this.initialChannel&&channels.find(x=>x.gateway_id===this.initialGateway&&x.channel_id===this.initialChannel)
   if(target)channels=[target,...channels.filter(x=>x!==target)]
   this.setData({snapshot:r[0].value,channels})
   }catch(error){errors.push('读数：'+displayError(error))}
  }else if(r[0].status==='rejected')errors.push('读数：'+displayError(r[0].reason))
  if(r[1].status==='fulfilled'&&r[1].value)this.setData({alerts:f.items(r[1].value).map(x=>({...x,triggeredTime:display(x.triggered_at)})),alertsCursor:r[1].value.next_cursor,alertsHasMore:r[1].value.has_more===true});else if(r[1].status==='rejected')errors.push('预警读取失败：'+displayError(r[1].reason))
  if(r[2].status==='fulfilled'&&r[2].value)this.setData({advice:f.items(r[2].value).map(x=>({...x,validUntilTime:display(x.valid_until)})),adviceCursor:r[2].value.next_cursor,adviceHasMore:r[2].value.has_more===true});else if(r[2].status==='rejected')errors.push('建议：'+displayError(r[2].reason))
  if(r[3].status==='fulfilled'&&r[3].value){const water=r[3].value;this.setData({waterMonitor:{...water,savedTime:display(water.saved_at),sourceTime:display(water.source_time),items:f.items(water).map(x=>({...x,triggeredTime:display(x.triggered_at),resolvedTime:display(x.resolved_at),observedTime:display(x.evidence&&x.evidence.observed_at)}))}})}else if(r[3].status==='rejected')this.setData({waterMonitorError:'已保存联调状态读取失败：'+displayError(r[3].reason)+'。不能视为没有预警。'})
  this.setData({loading:false,error:errors.join('；')})
  await centerTask
  if(this.initialGateway&&this.initialChannel){const channel=this.data.channels.find(x=>x.gateway_id===this.initialGateway&&x.channel_id===this.initialChannel);if(channel){this.initialGateway='';this.initialChannel='';await this.trend({currentTarget:{dataset:{channel:channel.key}}})}}
 },
 retryCenter(){return this.data.error && this.data.error===this.data.centerError?this.reload():this.loadCenter()},
 async loadCenter(){
  if(this.drillRequested||resourcePage||this.hidden||this.data.otherCompany||this.data.permissions&&this.data.permissions['iot.alerts.read']!==true)return
  const scope=f.session.snapshot(),pageSequence=this.sequence,request=this.centerSequence=(this.centerSequence||0)+1,status=this.data.centerStatus,active=()=>!this.hidden&&request===this.centerSequence&&pageSequence===this.sequence&&scope.generation===f.session.snapshot().generation
  this.setData({center:null,centerLoading:true,centerError:''})
  try{
   if(this.noticeId){
    const value=await f.api.get('/alert-center/'+encodeURIComponent(this.noticeId)+'/explanation')
    if(!active())return
    if(!value||value.alert_id!==this.noticeId||value.unit_id!==this.readUnitId||value.read_only!==true||!value.summary||typeof value.summary!=='object'||Array.isArray(value.summary)||!['ACTIVE','RECOVERED','RETIRED'].includes(value.status)||value.source_type==='TEST_GENERATOR')throw Error('返回的预警与通知不符，请重新读取')
    const item=alertView({...value,metric_label:value.summary.metric_label,value:value.summary.current_value,unit:value.summary.unit,threshold_text:value.summary.threshold})
    this.setData({unit:{unit_id:value.unit_id},center:{items:[item],measuredItems:item.isForecast?[]:[item],forecastItems:item.isForecast?[item]:[],location_context:value.location_context||null}})
    return
   }
   const query=f.query({unit_id:this.data.centerOnly||this.stationId?'':this.readUnitId||(this.data.unit||{}).unit_id||'',station_id:this.stationId||'',status}),value=await f.api.get('/alert-center'+(this.data.demoMode?'/demo':'')+query);if(!active())return;if(!value||!Array.isArray(value.items)||!value.health)throw new Error('预警中心返回不完整，请重试');if(this.data.demoMode&&value.items.some(row=>row.test_only!==true||row.source_type!=='TEST_GENERATOR'))throw new Error('演练数据来源不符，已停止显示');const items=value.items.map(alertView);this.setData({center:{...value,items,measuredItems:items.filter(row=>!row.isForecast),forecastItems:items.filter(row=>row.isForecast),healthText:this.data.demoMode?'':healthText(value.health)}})
  }
  catch(error){
   if(this.expired(error,pageSequence,scope,(this.data.unit||{}).unit_id)||!active())return
   if(isForbidden(error)){this.deny(error);return}
   let centerError=displayError(error,'预警读取失败')
   if(error.status===404){
    if(this.noticeId)centerError='该预警暂不可查看'
    else if(resourceGone(error)&&this.stationId)centerError='该基地预警暂不可查看'
    else if(resourceGone(error)&&!this.data.centerOnly&&(this.readUnitId||this.data.unit))centerError='该塘口暂不可查看'
    else centerError='预警中心尚未配置'
   }
   this.setData({centerError})
  }
  finally{if(active())this.setData({centerLoading:false})}
 },
 centerFilter(e){const status=e.currentTarget.dataset.status;if(this.noticeId||!['ACTIVE','ALL'].includes(status)||status===this.data.centerStatus)return;this.setData({centerStatus:status});return this.loadCenter()},
 alertSound(){if(this.drillRequested)return;if(this.data.demoMode)return;try{f.alerts.toggleSound();this.setData({alertNotice:''})}catch(error){this.setData({alertNotice:displayError(error)})}},
 async subscribeAlerts(){if(this.drillRequested)return;if(this.subscribingAlerts||this.data.demoMode)return;const scope=f.session.snapshot();this.subscribingAlerts=true;this.setData({alertNotice:''});try{const text=await f.alerts.subscribeMessages(f.uuid());if(scope.generation===f.session.snapshot().generation&&!this.hidden)this.setData({alertNotice:text})}catch(error){if(scope.generation===f.session.snapshot().generation&&!this.hidden)this.setData({alertNotice:displayError(error)})}finally{this.subscribingAlerts=false}},
 async muteAlert(e){if(this.drillRequested)return;const row=this.data.center&&this.data.center.items.find(item=>item.alert_id===e.currentTarget.dataset.id);if(!row||this.data.alertMuting||this.data.demoMode||this.noticeId&&(!Number.isSafeInteger(row.notification_generation)||row.notification_generation<1||row.status!=='ACTIVE'))return;const scope=f.session.snapshot(),attempt={};this.muteAttempt=attempt;this.setData({alertMuting:row.alert_id,alertNotice:''});try{await f.alerts.mute(row,f.uuid());if(scope.generation===f.session.snapshot().generation&&!this.hidden)await this.loadCenter()}catch(error){if(scope.generation===f.session.snapshot().generation&&!this.unloaded)this.setData({alertNotice:displayError(error)})}finally{if(this.muteAttempt===attempt&&!this.unloaded){this.muteAttempt=null;this.setData({alertMuting:''})}}},
 alertLoginPath(){return !resourcePage&&this.targetCompany&&!this.invalidNotice?'/pages/login/index'+f.query({alert_company:this.targetCompany,alert_unit:this.readUnitId,alert_id:this.noticeId,alert_status:this.data.centerStatus}):''},
 switchAlertCompany(){const url=this.alertLoginPath();if(url)f.route(url)},
 openPondAlerts(){if(this.noticeId&&this.data.center&&this.data.unit)f.route('/pages/aiDetection/index'+f.query({unit_id:this.data.unit.unit_id,alert_status:'ALL'}))},
 openAlertUnit(e){if(this.drillRequested)return;const id=e.currentTarget.dataset.unit;if(id&&!this.data.demoMode)f.route('/pages/unit/index'+f.query({unit_id:id}))},
 go(e){const target=e.currentTarget.dataset.page,unit=this.readUnitId||(this.data.centerOnly?'':(this.data.unit||{}).unit_id)||'';f.route(target+f.query({unit_id:unit,station_id:this.stationId||'',view:e.currentTarget.dataset.view||''}))},
 explanation(e){if(this.drillRequested)return;if(!this.data.demoMode)f.route('/pages/alertExplanation/index'+f.query({id:e.currentTarget.dataset.id}))},
 openRuleDrill(){if(this.hidden||this.drillRequested)return;const run=drillService.configuredRun(f.config),permissions=f.permissions();if(run&&permissions['iot.alerts.read']&&permissions['iot.alert_simulations.read'])f.route('/pages/aiDetection/index'+f.query({drill_run_id:run}))},
 openAlertDemo(){if(this.data.localAlertDemo)f.route('/pages/aiDetection/index?all=1&demo=1')},
 async loadHistory(e){const kind=e.currentTarget.dataset.kind;if(!['alerts','advice'].includes(kind)||this.data.loading||this.data[kind+'LoadingMore']||!this.data[kind+'HasMore'])return;const sequence=this.sequence,scope=f.session.snapshot(),generation=scope.generation,unitId=this.data.unit.unit_id,context=this.timeContext,active=()=>!this.hidden&&sequence===this.sequence&&generation===f.session.snapshot().generation;this.setData({[kind+'LoadingMore']:true,error:''});try{const result=await f.api.get(this.resourcePath+'/'+kind+f.query({cursor:this.data[kind+'Cursor']}));if(!active())return;const id=kind==='alerts'?'alert_id':'advice_id',rows=f.items(result).filter(row=>!this.data[kind].some(old=>old[id]===row[id])).map(row=>({...row,[kind==='alerts'?'triggeredTime':'validUntilTime']:timeView(kind==='alerts'?row.triggered_at:row.valid_until,context.resource,context.bootstrap,context.directory)}));this.setData({[kind]:this.data[kind].concat(rows),[kind+'Cursor']:result.next_cursor,[kind+'HasMore']:result.has_more===true})}catch(e){if(this.expired(e,sequence,scope,unitId))return;if(active()){if(isForbidden(e)){this.deny(e);return}f.error(this,e)}}finally{if(active())this.setData({[kind+'LoadingMore']:false})}},
 toggleEvidence(){this.setData({showEvidence:!this.data.showEvidence})},
 historyActive(request,sequence){return !this.hidden&&request===this.historyRequest&&request.pageSequence===this.sequence&&request.scope.generation===f.session.snapshot().generation&&this.data.unit&&this.data.unit.unit_id===request.unit.unit_id&&(sequence===undefined||sequence===this.trendSequence)},
 viewHistory(){return this.trend()},
 async trend(e){
  const channel=e&&this.data.channels.find(x=>x.key===e.currentTarget.dataset.channel)
  if(e&&!channel||!this.data.unit||this.hidden)return
  if(!f.permissions()['iot.telemetry.read']){this.deny(new Error('当前账号没有监测数据查看权限'));return}
  const end=new Date(),request={channel,unit:this.data.unit,context:this.timeContext,scope:f.session.snapshot(),pageSequence:this.sequence,window:{time_from:new Date(end.getTime()-24*3600000).toISOString(),time_to:end.toISOString()}}
  this.historyRequest=request
  const sequence=this.trendSequence=(this.trendSequence||0)+1
  this.setData({selectedChannel:channel?channel.key:'',selectedChannelLabel:channel?(channel.point_name||'未命名测点')+' · '+channel.metricLabel:'本塘历史',points:[],sources:[],sourceIndex:-1,sourcesLoading:true,trendLoading:false,trendLoaded:false,trendError:''},()=>{if(this.historyActive(request)&&typeof wx!=='undefined'&&typeof wx.pageScrollTo==='function')wx.pageScrollTo({selector:'#monitor-history-trend',duration:200})})
  try{
   const value=await f.api.get('/units/'+request.unit.unit_id+'/iot/channels'+f.query({...request.window,...(channel?{gateway_id:channel.gateway_id,channel_id:channel.channel_id}:{})}))
   if(!this.historyActive(request,sequence))return
   if(!f.permissions()['iot.telemetry.read']){this.deny(new Error('当前账号没有监测数据查看权限'));return}
   const scoped=historySources.unitContext(value,request.unit),context={...request.context,resource:scoped}
   const sources=historySources.catalog(value,scoped,channel).map(row=>{
    const first=timeView(row.first_observed_at,context.resource,context.bootstrap,context.directory).time_text
    const last=timeView(row.last_observed_at,context.resource,context.bootstrap,context.directory).time_text
    const reference=row.physical_asset_id||row.asset_id||row.point_id
    const probe=(row.physical_asset_id===null?'未登记实物':'探头')+(reference?' '+reference.slice(-6):'')
    const metricLabel=row.name+'（'+(row.unit===null?'单位未记录':row.unit||'单位为空')+'）'
    const location=row.point_name||(!channel?'盒子 '+row.gateway_id.slice(-6)+' / 通道 '+row.channel_id.slice(-6):'')
    return {...row,key:historySources.key(row),metricLabel,label:[metricLabel,location,probe,first+' 至 '+last].filter(Boolean).join(' · ')}
   })
   const labels=new Map()
   for(const row of sources)labels.set(row.label,(labels.get(row.label)||0)+1)
   for(const row of sources)if(labels.get(row.label)>1)row.label+=' · '+[row.gateway_id,row.channel_id,
    row.point_id??'测点未知',row.asset_id===null?'档案未知':row.asset_id||'档案编号为空',
    row.physical_asset_id??'实物未登记','指标 '+row.metric_code].join(' / ')
   request.unit=scoped;request.context=context;this.timeContext=context
   this.setData({unit:scoped,sources,sourcesLoading:false})
   if(sources.length===1)await this.selectHistorySource(0)
  }catch(error){
   if(this.expired(error,request.pageSequence,request.scope,request.unit.unit_id,sequence))return
   if(this.historyActive(request,sequence)){if(isForbidden(error)||resourceGone(error)){this.deny(error);return}this.setData({trendError:displayError(error)})}
  }finally{if(this.historyActive(request,sequence))this.setData({sourcesLoading:false})}
 },
 sourceChanged(e){return this.selectHistorySource(Number(e.detail.value))},
 retryTrend(){const request=this.historyRequest;if(request&&this.historyActive(request))return request.channel?this.trend({currentTarget:{dataset:{channel:request.channel.key}}}):this.viewHistory()},
 async selectHistorySource(index){
  const request=this.historyRequest,source=this.data.sources[index]
  if(!request||!Number.isInteger(index)||!source||!this.historyActive(request)||this.data.sourcesLoading)return
  if(!f.permissions()['iot.telemetry.read']){this.deny(new Error('当前账号没有监测数据查看权限'));return}
  const sequence=this.trendSequence=(this.trendSequence||0)+1
  this.setData({sourceIndex:index,...(request.channel?{}:{selectedChannelLabel:source.metricLabel}),points:[],trendError:'',trendLoading:true,trendLoaded:false})
  try{
   const value=await f.api.get('/units/'+request.unit.unit_id+'/iot/series'+f.query({...historySources.query(source),...request.window,buckets:48}))
   if(!this.historyActive(request,sequence))return
   if(!f.permissions()['iot.telemetry.read']){this.deny(new Error('当前账号没有监测数据查看权限'));return}
   const rows=historySources.readings(value,request.unit,source),values=rows.filter(row=>row.value!==null).map(row=>Number(row.value)).filter(Number.isFinite),max=Math.max(...values,1),min=Math.min(...values,0)
   this.setData({trendLoaded:true,points:rows.map(row=>({...row,width:row.value===null||!Number.isFinite(Number(row.value))?0:Math.max(2,Math.round((Number(row.value)-min)/(max-min||1)*100)),time:row.observed_at,observedTime:timeView(row.observed_at,request.context.resource,request.context.bootstrap,request.context.directory)}))})
  }catch(error){
   if(this.expired(error,request.pageSequence,request.scope,request.unit.unit_id,sequence))return
   if(this.historyActive(request,sequence)){if(isForbidden(error)||resourceGone(error)){this.deny(error);return}this.setData({trendError:displayError(error)})}
  }finally{if(this.historyActive(request,sequence))this.setData({trendLoading:false})}
 },
 knowledge(){f.route('/pages/knowledge/index')}
}
}
module.exports={createAlertPage}
