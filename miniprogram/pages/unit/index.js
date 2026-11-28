const {displayError,unitTypeNames}=require('../../services/labels')
function showUnitTitle(unit){const type=unit&&Object.prototype.hasOwnProperty.call(unitTypeNames,unit.unit_type)?unitTypeNames[unit.unit_type]:'';if(typeof wx.setNavigationBarTitle==='function')wx.setNavigationBarTitle({title:type?type+'详情':'详情'})}
const f=require('../../services/farm')
const alerts=require('../../services/alerts')
const {allItems}=require('../../services/pagination')
const {batchView,timeView,cycleView}=require('../history/display')
const {overviewView,readUnit,isForbidden}=require('../../services/overview')
const waterAnalysis=require('../../services/water-analysis')
Page({
 data:{overviewUnit:null,waterAnalysis:null,overviewError:'',overviewOffline:false,overviewLoading:false,isCurrentWorkUnit:false,sourceIntakes:[],productionDenied:false,unit:null,workspace:{},events:[],cycles:[],totals:[],error:'',loading:false,offline:false},
 onLoad(options){this.readUnitId=options.unit_id||''},
 onShow(){this.hidden=false;return this.reload()},
 onHide(){this.hidden=true;this.sequence=(this.sequence||0)+1},onUnload(){this.onHide()},
 deny(error){showUnitTitle(null);this.sequence=(this.sequence||0)+1;this.setData({unit:null,overviewUnit:null,waterAnalysis:null,workspace:{},events:[],cycles:[],totals:[],sourceIntakes:[],permissions:{},isCurrentWorkUnit:false,loading:false,overviewLoading:false,overviewError:'',offline:false,productionDenied:false,error:displayError(error)})},
 inaccessible(error,unit){if(error.status!==404||error.reason_code!=='RESOURCE_NOT_FOUND')return false;if((f.selectedUnit()||{}).unit_id===unit.unit_id)f.setUnit(null);for(const key of ['workspace:','unit-view:'])f.session.save(key+unit.unit_id,null);f.session.save('unit-unavailable:'+unit.unit_id,true);this.deny(error);return true},
 available(unit){showUnitTitle(unit);if(f.session.load('unit-unavailable:'+unit.unit_id,false))f.session.save('unit-unavailable:'+unit.unit_id,false);this.setData({unit,permissions:f.permissions(),isCurrentWorkUnit:(f.selectedUnit()||{}).unit_id===unit.unit_id})},
 expired(error,scope,sequence,unitId){if(this.hidden||sequence!==this.sequence||this.activeUnitId!==unitId||error.status!==401||!f.sessionExpired(error,scope))return false;this.deny(error);this.setData({session:{}});return true},
 async reload(){
  if(!f.requireCompany(this))return
  const unit=readUnit(f,this.readUnitId);if(!unit){f.route('/pages/daily/context/index');return}
  showUnitTitle(unit)
  const scope=f.session.snapshot(),sequence=(this.sequence||0)+1;this.sequence=sequence;this.activeUnitId=unit.unit_id
  const active=()=>!this.hidden&&sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  if(!this.data.unit||this.data.unit.unit_id!==unit.unit_id)this.setData({workspace:{},events:[],cycles:[],totals:[],sourceIntakes:[],waterAnalysis:null})
  const unavailable=f.session.load('unit-unavailable:'+unit.unit_id,false)
  this.setData({unit:unavailable?null:unit,permissions:unavailable?{}:f.permissions(),loading:true,error:'',offline:false,productionDenied:false,isCurrentWorkUnit:!unavailable&&(f.selectedUnit()||{}).unit_id===unit.unit_id,overviewUnit:null,overviewError:'',overviewOffline:false,overviewLoading:true});this.loadOverview(unit,active,scope,sequence)
  if(unit.unit_type==='POND'&&f.permissions()['iot.telemetry.read'])this.loadWaterAnalysis(unit,active);else this.setData({waterAnalysis:null})
  if(!f.permissions()['production.read']){this.setData({workspace:{},events:[],cycles:[],totals:[],sourceIntakes:[],loading:false,error:'',productionDenied:true});return}
  try{
   const [w,c,t,e]=await Promise.all([f.api.get('/units/'+unit.unit_id+'/workspace'),allItems(f.api,'/units/'+unit.unit_id+'/cycles'),allItems(f.api,'/units/'+unit.unit_id+'/daily-totals'),allItems(f.api,'/production/events'+f.query({unit_id:unit.unit_id}))])
   if(!active())return
   const view={workspace:w,cycles:c,totals:t,events:e};this.available({...unit,...w.unit});this.showView(view);f.session.save('workspace:'+unit.unit_id,w);f.session.save('unit-view:'+unit.unit_id,view)
  }catch(e){
   if(this.expired(e,scope,sequence,unit.unit_id))return
   if(!active())return
   if(isForbidden(e)){this.deny(e);return}
   if(this.inaccessible(e,unit))return
   const cached=e.reason_code==='NETWORK_ERROR'&&(f.session.load('unit-view:'+unit.unit_id,null)||f.session.load('workspace:'+unit.unit_id,null)&&{workspace:f.session.load('workspace:'+unit.unit_id,{}),events:[],cycles:[],totals:[]})
   if(cached){this.showView(cached);this.setData({offline:true,error:'生产资料显示缓存'})}
   else{this.setData({workspace:{},events:[],cycles:[],totals:[],sourceIntakes:[]});f.error(this,e)}
  }finally{if(active())this.setData({loading:false})}
 },
 async loadOverview(unit,active,scope,sequence){try{const value=overviewView(await f.api.get('/overview'+f.query({scope:'COMPANY',unit_id:unit.unit_id,limit:1})));if(!active())return;const row=value.units.items.find(item=>item.unit_id===unit.unit_id);this.available(row?{...unit,...row}:unit);this.setData({overviewUnit:row||null})}catch(error){if(this.expired(error,scope,sequence,unit.unit_id))return;if(active()){if(isForbidden(error)){this.deny(error);return}if(this.inaccessible(error,unit))return;this.setData({overviewError:displayError(error),overviewOffline:error.reason_code==='NETWORK_ERROR'})}}finally{if(active())this.setData({overviewLoading:false})}},
 // AI 水质分析只是附加卡片：失败时页面只隐藏卡片，不改页面其他资料和错误提示（403 时 api.js 仍会照常冻结公司授权）。
 async loadWaterAnalysis(unit,active){try{const value=waterAnalysis.analysisView(((await waterAnalysis.read(f,unit.unit_id))||{}).water_analysis);if(active())this.setData({waterAnalysis:value})}catch(error){if(active())this.setData({waterAnalysis:null})}},
 waterAnalysisDetail(){if(this.data.unit)f.route('/pages/waterAnalysis/index'+f.query({unit_id:this.data.unit.unit_id}))},
 report(){const scope=f.session.snapshot();if(!this.hidden&&this.data.unit&&this.data.session&&this.data.session.generation===scope.generation&&f.permissions()['reports.read'])f.route('/pages/reports/index'+f.query({unit_id:this.data.unit.unit_id}))},
 materials(){const scope=f.session.snapshot();if(!this.hidden&&this.data.unit&&this.data.session&&this.data.session.generation===scope.generation&&(f.permissions()['lab.read']||f.permissions()['lab.edit']))f.route('/pages/reports/materials/index'+f.query({unit_id:this.data.unit.unit_id}))},
 monitor(e){const data=e.detail||{};alerts.openMonitor(f,{unit_id:this.data.unit&&this.data.unit.unit_id,channel_id:data.channel_id})},
 pondAlerts(){if(this.data.unit)f.route('/pages/alerts/pond/index'+f.query({unit_id:this.data.unit.unit_id}))},
 unitPhotos(){f.route('/pages/unitGallery/day/index'+f.query({unit_id:this.data.unit.unit_id}))},
 selectWorkUnit(){if(this.data.unit){const {unit_id,station_id,group_id,name,unit_type,code,path}=this.data.unit;f.setUnit({unit_id,station_id,group_id,name,unit_type,code,path});this.setData({isCurrentWorkUnit:true})}},
 showView(view){const boot=f.session.load('bootstrap',{}),directory=f.session.load('directory',{});this.setData({...view,totals:(view.totals||[]).map(item=>({...item,known_count:item.known_count===undefined?item.count:item.known_count,known_weight_kg:item.known_weight_kg===undefined?item.weight_kg:item.known_weight_kg})),sourceIntakes:((view.workspace||{}).source_intakes||[]).map(item=>({...item,...timeView(item.arrival_at,{...item,station_id:item.station_id||view.workspace.unit&&view.workspace.unit.station_id},boot,directory)})),workspace:{...view.workspace,source_batches:((view.workspace||{}).source_batches||[]).map(batchView)},events:(view.events||[]).map(x=>({...x,...timeView(x.occurred_at,x,boot,directory)})),cycles:(view.cycles||[]).map(x=>cycleView(x,boot,directory))})},
 go(e){
  const {url,view,mode}=e.currentTarget.dataset
  if(!view&&!mode){f.route(url);return}
  if(this.data.unit)f.route(url+f.query({view,mode,unit_id:this.data.unit.unit_id}))
 }
})
