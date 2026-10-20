const f=require('../../services/farm')
const {readUnit,isForbidden}=require('../../services/overview')
const {timeView}=require('../history/display')
const {alertView,healthText}=require('../../services/alert-center')
const metricNames={41201:'水温',41202:'酸碱度（pH）',41203:'浊度',41204:'电导率',41206:'溶解氧',41207:'氨氮',41208:'亚硝酸盐',41209:'蓝绿藻浓度'}
const sourceNames={DEVICE:'现场设备',TEST_GENERATOR:'演练数据',MANUAL:'人工登记'},qualityNames={GOOD:'采集质量良好',SUSPECT:'数据待复核',BAD:'采集异常',MISSING:'缺测',UNKNOWN:'采集质量未知'},calibrationNames={VERIFIED:'标定已核验',UNVERIFIED:'标定待核验',EXPIRED:'标定已过期',UNKNOWN:'标定状态未知'}
Page({
 data:{localAlertDemo:!!(f.config&&f.config.localTest),demoMode:false,center:null,centerError:'',centerLoading:false,centerStatus:'ACTIVE',soundEnabled:false,soundError:'',alertNotice:'',alertMuting:'',otherCompany:false,centerOnly:false,unit:null,channels:[],alerts:[],advice:[],points:[],snapshot:{},waterMonitor:null,waterMonitorError:'',error:'',trendError:'',loading:false,selectedChannel:'',selectedChannelLabel:'',alertsCursor:null,alertsHasMore:false,alertsLoadingMore:false,adviceCursor:null,adviceHasMore:false,adviceLoadingMore:false},
 onLoad(options){this.readUnitId=options.unit_id||'';this.stationId=this.readUnitId?'':options.station_id||'';this.targetCompany=options.organization_id||'';this.companyCenter=options.all==='1'||options.demo==='1';this.demoRequested=options.demo==='1';this.setData({demoMode:this.demoRequested&&this.data.localAlertDemo,centerStatus:['ALL','ACTIVE'].includes(options.alert_status)?options.alert_status:'ACTIVE'});this.initialGateway=options.gateway_id||'';this.initialChannel=options.channel_id||''},
 onShow(){this.hidden=false;this.centerReady=false;this.alertContext=f.session.snapshot();if(f.alerts){this.alertUnsubscribe=f.alerts.subscribe(value=>this.alertUpdate(value));f.alerts.start()}return this.reload().then(()=>{this.centerReady=true})},onHide(){this.hidden=true;this.centerReady=false;if(this.alertUnsubscribe){this.alertUnsubscribe();this.alertUnsubscribe=null}this.centerSequence=(this.centerSequence||0)+1;this.sequence=(this.sequence||0)+1;this.trendSequence=(this.trendSequence||0)+1},onUnload(){this.onHide()},
 alertUpdate(value){
  if(this.hidden)return
  const current=f.session.snapshot(),changed=this.alertContext&&current.generation!==this.alertContext.generation
  if(changed||value.errorStatus===401||value.errorStatus===403){this.centerReady=false;this.deny(new Error(changed?'登录或公司已切换，请重新读取':value.error||'预警访问权限已失效'));return}
  if(this.data.otherCompany||this.data.demoMode)return
  this.setData({soundEnabled:value.soundEnabled,soundError:value.soundError})
  if(value.state!=='AVAILABLE'){this.centerSequence=(this.centerSequence||0)+1;this.setData({center:null,centerLoading:value.state==='LOADING',centerError:value.error||''});return}
  if(this.centerReady)this.loadCenter()
 },
 expired(error,sequence,scope,unitId,trendSequence){const current=f.session.snapshot();if(error.status!==401||this.hidden||sequence!==this.sequence||!this.data.unit||this.data.unit.unit_id!==unitId||trendSequence!==undefined&&trendSequence!==this.trendSequence||current.generation!==scope.generation+1||current.userId||current.organizationId||current.token)return false;this.deny(error);return true},
 deny(error){this.centerSequence=(this.centerSequence||0)+1;this.sequence=(this.sequence||0)+1;this.trendSequence=(this.trendSequence||0)+1;this.setData({center:null,centerError:'',centerLoading:false,soundEnabled:false,soundError:'',unit:null,channels:[],alerts:[],advice:[],points:[],snapshot:{},waterMonitor:null,permissions:{},selectedChannel:'',selectedChannelLabel:'',loading:false,alertsHasMore:false,adviceHasMore:false,alertsLoadingMore:false,adviceLoadingMore:false,error:error.message})},
 async reload(){
  if(this.demoRequested&&!this.data.localAlertDemo){this.deny(new Error('本地病害预警演练未开启'));return}
  if(this.targetCompany&&(!f.session.snapshot().userId||!f.session.snapshot().organizationId)){this.deny(new Error('请先登录并选择通知所属公司'));this.setData({otherCompany:true});return}
  if(!f.requireCompany(this))return
  this.alertContext=f.session.snapshot()
  if(this.targetCompany&&this.targetCompany!==f.session.snapshot().organizationId){this.deny(new Error('这条预警属于其他公司，请先切换公司'));this.setData({otherCompany:true});return}
  this.setData({otherCompany:false})
  const sequence=(this.sequence||0)+1;this.sequence=sequence;this.trendSequence=(this.trendSequence||0)+1
  const bootstrap=f.session.load?f.session.load('bootstrap',{}):{},directory=f.session.load?f.session.load('directory',{}):{}
  const station=this.stationId&&((bootstrap.stations||[]).find(x=>x.station_id===this.stationId)||{station_id:this.stationId,name:'基地预警'}),canAlerts=!this.data.permissions||this.data.permissions['iot.alerts.read']===true,centerOnly=canAlerts&&(this.companyCenter||!this.readUnitId&&!station&&!f.selectedUnit()),unit=centerOnly?{unit_id:'COMPANY',name:'公司预警',path:(f.session.snapshot().company||{}).name||'全部授权塘口'}:station?{unit_id:station.station_id,name:station.name,path:station.name}:readUnit(f,this.readUnitId)
  this.resourcePath=station?'/stations/'+station.station_id:'/units/'+(unit&&unit.unit_id)
  this.setData({stationOnly:!!station,centerOnly})
  if(!unit){this.setData({unit:null,channels:[],alerts:[],advice:[],points:[],waterMonitor:null,selectedChannel:'',selectedChannelLabel:'',loading:false});f.route('/pages/daily/context/index');return}
  const context={resource:station||unit,bootstrap,directory};this.timeContext=context
  const display=value=>timeView(value,context.resource,context.bootstrap,context.directory)
  const scope=f.session.snapshot(),generation=scope.generation,active=()=>!this.hidden&&sequence===this.sequence&&generation===f.session.snapshot().generation&&this.data.unit&&this.data.unit.unit_id===unit.unit_id
  this.setData({unit,loading:true,error:'',channels:[],alerts:[],advice:[],points:[],snapshot:{},waterMonitor:null,waterMonitorError:'',selectedChannel:'',selectedChannelLabel:'',trendError:'',alertsCursor:null,alertsHasMore:false,alertsLoadingMore:false,adviceCursor:null,adviceHasMore:false,adviceLoadingMore:false})
  const centerTask=this.loadCenter()
  if(centerOnly){await centerTask;if(active())this.setData({loading:false});return}
  const allowed=code=>!this.data.permissions||this.data.permissions[code]===true
  const guarded=promise=>promise.catch(error=>{if(!this.expired(error,sequence,scope,unit.unit_id)&&active()&&isForbidden(error))this.deny(error);throw error})
  const r=await Promise.allSettled([!station&&allowed('iot.telemetry.read')?f.api.get(this.resourcePath+'/iot/snapshot'):Promise.resolve(null),allowed('iot.alerts.read')?f.api.get(this.resourcePath+'/alerts'):Promise.resolve(null),!station&&allowed('iot.advice.read')?f.api.get(this.resourcePath+'/advice'):Promise.resolve(null),allowed('iot.alerts.read')?f.api.get(this.resourcePath+'/water-monitor'):Promise.resolve(null)].map(guarded))
  if(!active())return
  const errors=[]
  if(r[0].status==='fulfilled'&&r[0].value){
   let channels=f.items(r[0].value).map(x=>({...x,key:x.gateway_id+':'+x.channel_id,metricLabel:x.metric_name||metricNames[x.metric_code]||'监测指标',sourceLabel:sourceNames[x.source_type]||'来源待核对',qualityLabel:qualityNames[x.quality]||'采集质量待核对',calibrationLabel:calibrationNames[x.calibration_state]||'标定状态待核对',observedTime:display(x.observed_at)}))
   const target=this.initialGateway&&this.initialChannel&&channels.find(x=>x.gateway_id===this.initialGateway&&x.channel_id===this.initialChannel)
   if(target)channels=[target,...channels.filter(x=>x!==target)]
   this.setData({snapshot:r[0].value,channels})
  }else if(r[0].status==='rejected')errors.push('读数：'+r[0].reason.message)
  if(r[1].status==='fulfilled'&&r[1].value)this.setData({alerts:f.items(r[1].value).map(x=>({...x,triggeredTime:display(x.triggered_at)})),alertsCursor:r[1].value.next_cursor,alertsHasMore:r[1].value.has_more===true});else if(r[1].status==='rejected')errors.push('预警读取失败：'+r[1].reason.message)
  if(r[2].status==='fulfilled'&&r[2].value)this.setData({advice:f.items(r[2].value).map(x=>({...x,validUntilTime:display(x.valid_until)})),adviceCursor:r[2].value.next_cursor,adviceHasMore:r[2].value.has_more===true});else if(r[2].status==='rejected')errors.push('建议：'+r[2].reason.message)
  if(r[3].status==='fulfilled'&&r[3].value){const water=r[3].value;this.setData({waterMonitor:{...water,savedTime:display(water.saved_at),sourceTime:display(water.source_time),items:f.items(water).map(x=>({...x,triggeredTime:display(x.triggered_at),resolvedTime:display(x.resolved_at),observedTime:display(x.evidence&&x.evidence.observed_at)}))}})}else if(r[3].status==='rejected')this.setData({waterMonitorError:'已保存联调状态读取失败：'+r[3].reason.message+'。不能视为没有预警。'})
  this.setData({loading:false,error:errors.join('；')})
  await centerTask
  if(this.initialGateway&&this.initialChannel){const channel=this.data.channels.find(x=>x.gateway_id===this.initialGateway&&x.channel_id===this.initialChannel);if(channel){this.initialGateway='';this.initialChannel='';await this.trend({currentTarget:{dataset:{channel:channel.key}}})}}
 },
 async loadCenter(){
  if(this.hidden||this.data.otherCompany||this.data.permissions&&this.data.permissions['iot.alerts.read']!==true)return
  const scope=f.session.snapshot(),pageSequence=this.sequence,request=this.centerSequence=(this.centerSequence||0)+1,status=this.data.centerStatus,active=()=>!this.hidden&&request===this.centerSequence&&pageSequence===this.sequence&&scope.generation===f.session.snapshot().generation
  this.setData({center:null,centerLoading:true,centerError:''})
  try{const query=f.query({unit_id:this.data.centerOnly||this.stationId?'':this.readUnitId||(this.data.unit||{}).unit_id||'',station_id:this.stationId||'',status}),value=await f.api.get('/alert-center'+(this.data.demoMode?'/demo':'')+query);if(!active())return;if(!value||!Array.isArray(value.items)||!value.health)throw new Error('预警中心返回不完整，请重试');if(this.data.demoMode&&value.items.some(row=>row.test_only!==true||row.source_type!=='TEST_GENERATOR'))throw new Error('演练数据来源不符，已停止显示');this.setData({center:{...value,items:value.items.map(alertView),healthText:this.data.demoMode?'':healthText(value.health)}})}
  catch(error){if(this.expired(error,pageSequence,scope,(this.data.unit||{}).unit_id))return;if(!active())return;if(isForbidden(error)){this.deny(error);return}this.setData({centerError:error.status===404?'预警中心尚未配置':error.message||'预警读取失败'})}
  finally{if(active())this.setData({centerLoading:false})}
 },
 centerFilter(e){const status=e.currentTarget.dataset.status;if(!['ACTIVE','ALL'].includes(status)||status===this.data.centerStatus)return;this.setData({centerStatus:status});return this.loadCenter()},
 alertSound(){if(this.data.demoMode)return;try{f.alerts.toggleSound();this.setData({alertNotice:''})}catch(error){this.setData({alertNotice:error.message})}},
 async subscribeAlerts(){if(this.subscribingAlerts||this.data.demoMode)return;const scope=f.session.snapshot();this.subscribingAlerts=true;this.setData({alertNotice:''});try{const text=await f.alerts.subscribeMessages(f.uuid());if(scope.generation===f.session.snapshot().generation&&!this.hidden)this.setData({alertNotice:text})}catch(error){if(scope.generation===f.session.snapshot().generation&&!this.hidden)this.setData({alertNotice:error.message})}finally{this.subscribingAlerts=false}},
 async muteAlert(e){const row=this.data.center&&this.data.center.items.find(item=>item.alert_id===e.currentTarget.dataset.id);if(!row||this.data.alertMuting||this.data.demoMode)return;const scope=f.session.snapshot();this.setData({alertMuting:row.alert_id,alertNotice:''});try{await f.alerts.mute(row,f.uuid());if(scope.generation===f.session.snapshot().generation&&!this.hidden)await this.loadCenter()}catch(error){if(scope.generation===f.session.snapshot().generation&&!this.hidden)this.setData({alertNotice:error.message})}finally{if(scope.generation===f.session.snapshot().generation&&!this.hidden)this.setData({alertMuting:''})}},
 switchAlertCompany(){f.route('/pages/login/index'+f.query({alert_company:this.targetCompany,alert_unit:this.readUnitId,alert_status:this.data.centerStatus}))},
 openAlertUnit(e){const id=e.currentTarget.dataset.unit;if(id&&!this.data.demoMode)f.route('/pages/unit/index'+f.query({unit_id:id}))},
 openAlertDemo(){if(this.data.localAlertDemo)f.route('/pages/aiDetection/index?all=1&demo=1')},
 async loadHistory(e){const kind=e.currentTarget.dataset.kind;if(!['alerts','advice'].includes(kind)||this.data.loading||this.data[kind+'LoadingMore']||!this.data[kind+'HasMore'])return;const sequence=this.sequence,scope=f.session.snapshot(),generation=scope.generation,unitId=this.data.unit.unit_id,context=this.timeContext,active=()=>!this.hidden&&sequence===this.sequence&&generation===f.session.snapshot().generation;this.setData({[kind+'LoadingMore']:true,error:''});try{const result=await f.api.get(this.resourcePath+'/'+kind+f.query({cursor:this.data[kind+'Cursor']}));if(!active())return;const id=kind==='alerts'?'alert_id':'advice_id',rows=f.items(result).filter(row=>!this.data[kind].some(old=>old[id]===row[id])).map(row=>({...row,[kind==='alerts'?'triggeredTime':'validUntilTime']:timeView(kind==='alerts'?row.triggered_at:row.valid_until,context.resource,context.bootstrap,context.directory)}));this.setData({[kind]:this.data[kind].concat(rows),[kind+'Cursor']:result.next_cursor,[kind+'HasMore']:result.has_more===true})}catch(e){if(this.expired(e,sequence,scope,unitId))return;if(active()){if(isForbidden(e)){this.deny(e);return}f.error(this,e)}}finally{if(active())this.setData({[kind+'LoadingMore']:false})}},
 toggleEvidence(){this.setData({showEvidence:!this.data.showEvidence})},
 async trend(e){const channel=this.data.channels.find(x=>x.key===e.currentTarget.dataset.channel);if(!channel)return;const unit=this.data.unit,context=this.timeContext,scope=f.session.snapshot(),generation=scope.generation,pageSequence=this.sequence,sequence=(this.trendSequence||0)+1;this.trendSequence=sequence;const active=()=>sequence===this.trendSequence&&generation===f.session.snapshot().generation&&this.data.unit&&this.data.unit.unit_id===unit.unit_id;this.setData({selectedChannel:channel.key,selectedChannelLabel:(channel.point_name||'未命名测点')+' · '+channel.metricLabel,points:[],trendError:''});try{const end=new Date(),start=new Date(end.getTime()-24*3600000);const s=await f.api.get('/units/'+unit.unit_id+'/iot/series'+f.query({gateway_id:channel.gateway_id,channel_id:channel.channel_id,time_from:start.toISOString(),time_to:end.toISOString(),buckets:48}));if(!active())return;const rows=f.items(s),values=rows.filter(p=>p.value!==null).map(p=>Number(p.value)).filter(Number.isFinite),max=Math.max(...values,1),min=Math.min(...values,0);this.setData({points:rows.map(p=>({...p,width:p.value===null||!Number.isFinite(Number(p.value))?0:Math.max(2,Math.round((Number(p.value)-min)/(max-min||1)*100)),time:p.observed_at,observedTime:timeView(p.observed_at,context.resource,context.bootstrap,context.directory)}))})}catch(e){if(this.expired(e,pageSequence,scope,unit.unit_id,sequence))return;if(active()){if(isForbidden(e)){this.deny(e);return}this.setData({trendError:e.message})}}},knowledge(){f.route('/pages/knowledge/index')}
})
