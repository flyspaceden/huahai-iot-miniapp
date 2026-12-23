const {displayError,unitTypeNames}=require('../../services/labels')
function showUnitTitle(unit){const type=unit&&Object.prototype.hasOwnProperty.call(unitTypeNames,unit.unit_type)?unitTypeNames[unit.unit_type]:'';if(typeof wx.setNavigationBarTitle==='function')wx.setNavigationBarTitle({title:type?type+'详情':'详情'})}
const f=require('../../services/farm')
const alerts=require('../../services/alerts')
const {allItems}=require('../../services/pagination')
const {batchView,timeView,cycleView,eventView}=require('../history/display')
const {createList,listEvents,blank,chinaDay}=require('../../services/list-view')
const {overviewView,readUnit,isForbidden}=require('../../services/overview')
const waterAnalysis=require('../../services/water-analysis')
const fieldMonitor=require('../../services/field-monitor')
const devices=require('../../services/devices')
const soilNutrients=require('../../services/soil-nutrients')
const labFile=require('../../services/lab-file')
// 详情页只露最近几条作业，全部到历史页看
const RECENT=8
// 按日汇总看多久；没网时能看的只存最近这么多行，别把上千行塞进一个本机键（微信单键上限 1 MB）
const SPANS={'7d':7,'30d':30},KEEP=60
Page({
 ...listEvents,
 data:{fieldAlerts:null,overviewUnit:null,waterAnalysis:null,fieldCurve:null,fieldDevices:null,fieldObserved:null,fieldNutrients:null,nutrientsOpening:false,overviewError:'',overviewOffline:false,overviewLoading:false,isCurrentWorkUnit:false,sourceIntakes:[],productionDenied:false,unit:null,workspace:{},events:[],eventsTotal:0,eventsMore:false,cycles:[],totals:blank(),totalsSpan:'7d',hasTotals:false,totalsCut:false,error:'',loading:false,offline:false},
 onLoad(options){this.readUnitId=options.unit_id||''},
 onReachBottom(){if(this.data.hasTotals)return this.totals.more()},
 // 生产资料整块清掉
 clearRecords(){this.showTotals([]);this.setData({workspace:{},events:[],eventsTotal:0,eventsMore:false,cycles:[],sourceIntakes:[]})},
 // 按日汇总：接口一次给全部，这里按天数截一段、分批画；数字口径用后端的，不在这里合计
 showTotals(rows=this.totalRows||[]){
  if(!this.totals)this.totals=createList(this,'totals',{name:'汇总',id:row=>[row.business_date,row.event_type,row.direction].join(':'),scope:()=>f.session.snapshot().generation,empty:'这段时间没有作业',view:row=>({...row,known_count:row.known_count===undefined?row.count:row.known_count,known_weight_kg:row.known_weight_kg===undefined?row.weight_kg:row.known_weight_kg})})
  const days=SPANS[this.data.totalsSpan],from=days?chinaDay(Date.now()-(days-1)*86400000):''
  this.totalRows=rows;this.setData({hasTotals:rows.length>0});this.totals.set(from?rows.filter(row=>row.business_date>=from):rows)
 },
 pickSpan(e){const {span}=e.currentTarget.dataset;if(span===this.data.totalsSpan)return;this.setData({totalsSpan:span});this.showTotals()},
 allEvents(){if(this.data.unit)f.route('/pages/history/index'+f.query({unit_id:this.data.unit.unit_id}))},
 // 本机存不下（满了、超过单键上限）不影响这次看到的内容
 keep(key,value){try{f.session.save(key,value)}catch(_){/* 下次没网时看到的是更早存下的 */}},
 onShow(){this.hidden=false;return this.reload()},
 onHide(){this.hidden=true;this.sequence=(this.sequence||0)+1},onUnload(){this.onHide()},
 deny(error){showUnitTitle(null);this.sequence=(this.sequence||0)+1;this.clearRecords();this.setData({unit:null,fieldAlerts:null,overviewUnit:null,waterAnalysis:null,fieldCurve:null,fieldDevices:null,fieldObserved:null,fieldNutrients:null,permissions:{},isCurrentWorkUnit:false,loading:false,overviewLoading:false,overviewError:'',offline:false,productionDenied:false,error:displayError(error)})},
 inaccessible(error,unit){if(error.status!==404||error.reason_code!=='RESOURCE_NOT_FOUND')return false;if((f.selectedUnit()||{}).unit_id===unit.unit_id)f.setUnit(null);for(const key of ['workspace:','unit-view:'])f.session.save(key+unit.unit_id,null);f.session.save('unit-unavailable:'+unit.unit_id,true);this.deny(error);return true},
 available(unit){showUnitTitle(unit);if(f.session.load('unit-unavailable:'+unit.unit_id,false))f.session.save('unit-unavailable:'+unit.unit_id,false);this.setData({unit,permissions:f.permissions(),isCurrentWorkUnit:(f.selectedUnit()||{}).unit_id===unit.unit_id})},
 expired(error,scope,sequence,unitId){if(this.hidden||sequence!==this.sequence||this.activeUnitId!==unitId||error.status!==401||!f.sessionExpired(error,scope))return false;this.deny(error);this.setData({session:{}});return true},
 async reload(){
  if(!f.requireCompany(this))return
  const unit=readUnit(f,this.readUnitId);if(!unit){f.route('/pages/daily/context/index');return}
  showUnitTitle(unit)
  const scope=f.session.snapshot(),sequence=(this.sequence||0)+1;this.sequence=sequence;this.activeUnitId=unit.unit_id
  const active=()=>!this.hidden&&sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  if(!this.data.unit||this.data.unit.unit_id!==unit.unit_id){this.clearRecords();this.setData({waterAnalysis:null,fieldAlerts:null,fieldCurve:null,fieldDevices:null,fieldObserved:null,fieldNutrients:null})}
  const unavailable=f.session.load('unit-unavailable:'+unit.unit_id,false)
  this.setData({unit:unavailable?null:unit,permissions:unavailable?{}:f.permissions(),loading:true,error:'',offline:false,productionDenied:false,isCurrentWorkUnit:!unavailable&&(f.selectedUnit()||{}).unit_id===unit.unit_id,overviewUnit:null,overviewError:'',overviewOffline:false,overviewLoading:true});this.loadOverview(unit,active,scope,sequence)
  if(unit.unit_type==='POND'&&f.permissions()['iot.telemetry.read'])this.loadWaterAnalysis(unit,active);else this.setData({waterAnalysis:null})
  if(unit.unit_type==='FIELD')this.loadField(unit,active);else this.setData({fieldAlerts:null,fieldCurve:null,fieldDevices:null,fieldObserved:null,fieldNutrients:null})
  if(!f.permissions()['production.read']){this.clearRecords();this.setData({loading:false,error:'',productionDenied:true});return}
  try{
   const [w,c,t,e]=await Promise.all([f.api.get('/units/'+unit.unit_id+'/workspace'),allItems(f.api,'/units/'+unit.unit_id+'/cycles'),allItems(f.api,'/units/'+unit.unit_id+'/daily-totals'),f.api.get('/production/events'+f.query({unit_id:unit.unit_id,offset:0,limit:RECENT}))])
   if(!active())return
   const events=f.items(e),total=Number.isInteger(e.total)?e.total:0,view={workspace:w,cycles:c,totals:t,events,eventsTotal:total,eventsMore:total?total>events.length:!!e.has_more};this.available({...unit,...w.unit});this.showView(view)
   const {daily_totals,...rest}=w;this.keep('workspace:'+unit.unit_id,rest);this.keep('unit-view:'+unit.unit_id,{...view,workspace:rest,cycles:c.slice(0,KEEP),totals:t.slice(0,KEEP),totalsCut:t.length>KEEP})
  }catch(e){
   if(this.expired(e,scope,sequence,unit.unit_id))return
   if(!active())return
   if(isForbidden(e)){this.deny(e);return}
   if(this.inaccessible(e,unit))return
   const cached=e.reason_code==='NETWORK_ERROR'&&(f.session.load('unit-view:'+unit.unit_id,null)||f.session.load('workspace:'+unit.unit_id,null)&&{workspace:f.session.load('workspace:'+unit.unit_id,{})})
   if(cached){this.showView(cached);this.setData({offline:true,error:'生产资料显示缓存'})}
   else{this.clearRecords();f.error(this,e)}
  }finally{if(active())this.setData({loading:false})}
 },
 async loadOverview(unit,active,scope,sequence){try{const value=overviewView(await f.api.get('/overview'+f.query({scope:'COMPANY',unit_id:unit.unit_id,limit:1})));if(!active())return;const row=value.units.items.find(item=>item.unit_id===unit.unit_id);this.available(row?{...unit,...row}:unit);this.setData({overviewUnit:row||null})}catch(error){if(this.expired(error,scope,sequence,unit.unit_id))return;if(active()){if(isForbidden(error)){this.deny(error);return}if(this.inaccessible(error,unit))return;this.setData({overviewError:displayError(error),overviewOffline:error.reason_code==='NETWORK_ERROR'})}}finally{if(active())this.setData({overviewLoading:false})}},
 // AI 水质分析只是附加卡片：失败时页面只隐藏卡片，不改页面其他资料和错误提示（403 时 api.js 仍会照常冻结公司授权）。
 async loadWaterAnalysis(unit,active){try{const value=waterAnalysis.analysisView(((await waterAnalysis.read(f,unit.unit_id))||{}).water_analysis);if(active())this.setData({waterAnalysis:value})}catch(error){if(active())this.setData({waterAnalysis:null})}},
 // 地块附加卡片：设备（iot.telemetry.read 或 collection.read）、土壤养分化验值（lab.read 或 lab.edit）和基地气象站实测（iot.weather.read）。各自失败只影响自己这一块。
 loadField(unit,active){
  const permissions=f.permissions()
  // 没有对应权限的块立即清掉；有权限的保留旧内容直到新结果回来，避免每次回到页面闪一下。
  if(!devices.canView(permissions))this.setData({fieldDevices:null})
  if(!permissions['iot.weather.read'])this.setData({fieldObserved:null})
  if(!permissions['iot.alerts.read'])this.setData({fieldAlerts:null})
  const canLab=!!(permissions['lab.read']||permissions['lab.edit'])
  if(!canLab)this.setData({fieldNutrients:null})
  if(this.data.fieldCurve&&this.data.fieldCurve.unitId!==unit.unit_id)this.setData({fieldCurve:null})
  else if(this.data.fieldCurve)this.loadCurve(unit,active)
  const tasks=[]
  if(devices.canView(permissions))tasks.push(f.api.get('/device-board'+f.query({unit_id:unit.unit_id})).then(raw=>{if(!active())return;const rows=fieldMonitor.deviceRows({items:((raw&&raw.items)||[]).filter(item=>item&&(!item.unit_id||item.unit_id===unit.unit_id))});this.setData({fieldDevices:{rows,empty:rows.length?'':fieldMonitor.NO_DEVICE,error:''}})},error=>{if(active())this.setData({fieldDevices:{rows:[],empty:'',error:displayError(error)}})}))
  // 化验值来自化验单或直接填的化验结果；能看检测资料的人才去读、才显示
  if(canLab)tasks.push(f.api.get('/units/'+encodeURIComponent(unit.unit_id)+'/soil-nutrients').then(raw=>{if(active())this.setData({fieldNutrients:soilNutrients.nutrientView(raw)})},error=>{if(active())this.setData({fieldNutrients:{available:false,cells:[],lines:[],assetId:'',empty:'',error:displayError(error)}})}))
  // 预警块（照塘口的预警入口）：这块地的土壤预警 + 所在基地的天气预警，列出前 3 条无人处理的
  if(permissions['iot.alerts.read'])tasks.push(alerts.api.list(f,'active',{unit_id:unit.unit_id,limit:3}).then(raw=>{if(!active())return;const counts=(raw&&raw.counts)||{};this.setData({fieldAlerts:{rows:((raw&&raw.items)||[]).slice(0,3).map(row=>alerts.rowView(row)),active:counts.active||0,handling:counts.handling||0,error:''}})},error=>{if(active())this.setData({fieldAlerts:{rows:[],active:0,handling:0,error:displayError(error)}})}))
  if(permissions['iot.weather.read']){
   if(!unit.station_id)this.setData({fieldObserved:fieldMonitor.observedView(null)})
   else tasks.push(f.api.get('/stations/'+encodeURIComponent(unit.station_id)+'/weather-observed').then(raw=>{if(active())this.setData({fieldObserved:fieldMonitor.observedView(raw)})},error=>{if(active())this.setData({fieldObserved:{configured:false,stationName:'',rows:[],empty:'',error:displayError(error)}})}))
  }
  return Promise.all(tasks)
 },
 // 直接填化验值：只有能编辑检测资料的人；填完返回时 onShow 会整页重读
 editNutrients(){const unit=this.data.unit;if(!this.hidden&&unit&&unit.unit_type==='FIELD'&&f.permissions()['lab.edit'])f.route('/planting/soil/index'+f.query({unit_id:unit.unit_id}))},
 // 查看化验单：走现有看原件流程（申请查看凭据再下载），按文件头判断 PDF 还是图片，打开时不给转发菜单
 async openLab(){
  const nutrients=this.data.fieldNutrients,assetId=nutrients&&nutrients.assetId,unit=this.data.unit
  if(this.hidden||!unit||unit.unit_type!=='FIELD'||!assetId||this.data.nutrientsOpening)return
  const permissions=f.permissions();if(!permissions['lab.read']&&!permissions['lab.edit'])return
  const scope=f.session.snapshot(),sequence=this.sequence,active=()=>!this.hidden&&sequence===this.sequence&&scope.generation===f.session.snapshot().generation&&this.data.fieldNutrients===nutrients
  this.setData({nutrientsOpening:true})
  try{
   const file=await f.files.download(assetId,{purpose:'VIEW',scope,active});if(!active())return
   await labFile.openLabFile(file,wx)
  }catch(error){if(active()&&typeof wx.showToast==='function')wx.showToast({title:displayError(error),icon:'none'})}
  finally{this.setData({nutrientsOpening:false})}
 },
 // 地块点一项读数：在卡片下面展开这一项的曲线（再点同一项收起），不跳到本塘读数页。
 openCurve(detail){
  const metric=detail.metric_code===''||detail.metric_code===undefined||detail.metric_code===null?null:Number(detail.metric_code)
  const key=[detail.gateway_id,detail.channel_id,metric].join(':')
  if(this.data.fieldCurve&&this.data.fieldCurve.key===key){this.curveSequence=(this.curveSequence||0)+1;this.setData({fieldCurve:null});return}
  const reading=(((this.data.overviewUnit||{}).readings)||[]).find(item=>item.gateway_id===detail.gateway_id&&item.channel_id===detail.channel_id&&(metric===null||Number(item.metric_code)===metric))||{}
  this.setData({fieldCurve:{key,unitId:this.data.unit.unit_id,gateway_id:detail.gateway_id,channel_id:detail.channel_id,metric_code:metric,label:reading.label||'读数',unit:reading.unit||'',range:'24h',points:[],loading:true,empty:'',error:''}})
  return this.loadCurve(this.data.unit)
 },
 curveRange(e){const range=e.currentTarget.dataset.range;if(!this.data.fieldCurve||!fieldMonitor.RANGES[range]||this.data.fieldCurve.range===range)return;this.setData({'fieldCurve.range':range});return this.loadCurve(this.data.unit)},
 async loadCurve(unit,active=()=>!this.hidden){
  const curve=this.data.fieldCurve;if(!curve||!unit)return
  const sequence=(this.curveSequence||0)+1;this.curveSequence=sequence
  const current=()=>active()&&sequence===this.curveSequence&&this.data.fieldCurve&&this.data.fieldCurve.key===curve.key
  this.setData({'fieldCurve.loading':true,'fieldCurve.error':'','fieldCurve.empty':''})
  try{const raw=await f.api.get('/units/'+encodeURIComponent(unit.unit_id)+'/iot/series'+f.query(fieldMonitor.seriesQuery(curve,this.data.fieldCurve.range)));if(!current())return;const points=fieldMonitor.seriesPoints(raw,curve.metric_code);this.setData({'fieldCurve.points':points,'fieldCurve.empty':points.length?'':fieldMonitor.NO_SERIES,'fieldCurve.loading':false})}
  catch(error){if(current())this.setData({'fieldCurve.points':[],'fieldCurve.error':displayError(error),'fieldCurve.loading':false})}
 },
 waterAnalysisDetail(){if(this.data.unit)f.route('/pages/waterAnalysis/index'+f.query({unit_id:this.data.unit.unit_id}))},
 report(){const scope=f.session.snapshot();if(!this.hidden&&this.data.unit&&this.data.session&&this.data.session.generation===scope.generation&&f.permissions()['reports.read'])f.route('/pages/reports/index'+f.query({unit_id:this.data.unit.unit_id}))},
 materials(){const scope=f.session.snapshot();if(!this.hidden&&this.data.unit&&this.data.session&&this.data.session.generation===scope.generation&&(f.permissions()['lab.read']||f.permissions()['lab.edit']))f.route('/pages/reports/materials/index'+f.query({unit_id:this.data.unit.unit_id}))},
 monitor(e){const data=e.detail||{};if(this.data.unit&&this.data.unit.unit_type==='FIELD'){if(data.channel_id)return this.openCurve(data);return}alerts.openMonitor(f,{unit_id:this.data.unit&&this.data.unit.unit_id,channel_id:data.channel_id})},
 fieldAlertList(){if(this.data.unit)f.route('/pages/alerts/index'+f.query({unit_id:this.data.unit.unit_id}))},
 openFieldAlert(e){const id=e.currentTarget.dataset.id;if(id)f.route('/pages/alerts/detail/index'+f.query({alert_id:id,organization_id:f.session.snapshot().organizationId}))},
 planting(){if(this.data.unit&&this.data.unit.unit_type==='FIELD'&&f.permissions()['production.read'])f.route('/planting/list/index'+f.query({unit_id:this.data.unit.unit_id}))},
 pondAlerts(){if(this.data.unit)f.route('/pages/alerts/pond/index'+f.query({unit_id:this.data.unit.unit_id}))},
 unitPhotos(){f.route('/pages/unitGallery/day/index'+f.query({unit_id:this.data.unit.unit_id}))},
 selectWorkUnit(){if(this.data.unit){const {unit_id,station_id,group_id,name,unit_type,code,path}=this.data.unit;f.setUnit({unit_id,station_id,group_id,name,unit_type,code,path});this.setData({isCurrentWorkUnit:true})}},
 showView(view){const boot=f.session.load('bootstrap',{}),directory=f.session.load('directory',{});this.showTotals(view.totals||[]);this.setData({eventsTotal:view.eventsTotal||0,eventsMore:!!view.eventsMore,totalsCut:!!view.totalsCut,sourceIntakes:((view.workspace||{}).source_intakes||[]).map(item=>({...item,...timeView(item.arrival_at,{...item,station_id:item.station_id||view.workspace.unit&&view.workspace.unit.station_id},boot,directory)})),workspace:{...view.workspace,source_batches:((view.workspace||{}).source_batches||[]).map(batchView)},events:(view.events||[]).slice(0,RECENT).map(x=>eventView(x,boot,directory)),cycles:(view.cycles||[]).map(x=>cycleView(x,boot,directory))})},
 go(e){
  const {url,view,mode}=e.currentTarget.dataset
  if(!view&&!mode){f.route(url);return}
  if(this.data.unit)f.route(url+f.query({view,mode,unit_id:this.data.unit.unit_id}))
 }
})
