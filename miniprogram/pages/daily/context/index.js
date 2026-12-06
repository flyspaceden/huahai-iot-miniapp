const {displayError}=require('../../../services/labels')
const f=require('../../../services/farm')
const inputDraft=require('../../../services/input-draft')
const alerts=require('../../../services/alerts')
const fieldMonitor=require('../../../services/field-monitor')
const {allItems}=require('../../../services/pagination')
const {readProductionUnits}=require('../../../services/feed-sources')
const {unitTypeNames}=require('../../../services/labels')
const {unitView,overviewUnits,isForbidden}=require('../../../services/overview')
Page({
 data:{feedingDirectory:false,supplementDirectory:false,overviewAvailable:true,overviewUnits:[],summaryUnits:[],plainUnits:[],allUnits:[],allGroups:[],stationChoices:[{station_id:'',name:'全部基地'}],groupChoices:[{group_id:'',name:'全部管理组'}],stationIndex:0,groupIndex:0,overviewError:'',overviewOffline:false,overviewLoading:false,session:{},unitTypeNames,stations:[],groups:[],units:[],station:null,group:null,search:'',error:'',loading:false,choosing:false,offline:false,pondMapsAvailable:false},
 onShow(){f.tab(this,1);return this.reload()},
 deny(error){const current=f.session.snapshot(),known=this.pondMapsScope,pondMapsAvailable=Boolean(error.status!==401&&current.userId&&current.organizationId&&known&&known.generation===current.generation&&known.userId===current.userId&&known.organizationId===current.organizationId);if(!pondMapsAvailable)this.pondMapsScope=null;this.sequence=(this.sequence||0)+1;this.setData({overviewUnits:[],summaryUnits:[],plainUnits:[],stations:[],groups:[],units:[],allUnits:[],allGroups:[],station:null,group:null,stationChoices:[{station_id:'',name:'全部基地'}],groupChoices:[{group_id:'',name:'全部管理组'}],stationIndex:0,groupIndex:0,permissions:{},loading:false,overviewLoading:false,choosing:false,error:displayError(error),pondMapsAvailable})},
 expired(error,scope,sequence){if(sequence!==this.sequence||error.status!==401||!f.sessionExpired(error,scope))return false;this.deny(error);this.setData({session:{}});return true},
 async reload(){
  if(!f.requireCompany(this)){this.pondMapsScope=null;this.setData({pondMapsAvailable:false});return}
  const scope=f.session.snapshot(),sequence=(this.sequence||0)+1;this.sequence=sequence
  const bootstrap=f.session.load('bootstrap',null),known=this.pondMapsScope,offered=Boolean(bootstrap?(bootstrap.capabilities||{}).pond_maps===true:known&&known.generation===scope.generation&&known.userId===scope.userId&&known.organizationId===scope.organizationId)
  this.pondMapsScope=offered?{generation:scope.generation,userId:scope.userId,organizationId:scope.organizationId}:null;this.setData({pondMapsAvailable:offered})
  if(this.chooseGeneration!==undefined&&this.chooseGeneration!==scope.generation)this.setData({choosing:false})
  const active=()=>sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  const permissions=f.permissions(),feedingDirectory=!permissions['structure.unit.read']&&!!permissions['production.feed'],supplementDirectory=!permissions['structure.unit.read']&&!feedingDirectory&&!!permissions['production.supplement'],directoryKey=feedingDirectory?'production-feed-units:v1':supplementDirectory?'production-supplement-units:v1':'directory',overviewAvailable=!(feedingDirectory||supplementDirectory)||['production.read','iot.telemetry.read','iot.alerts.read','photos.read'].some(code=>permissions[code]);this.setData({feedingDirectory,supplementDirectory,overviewAvailable,loading:true,error:'',offline:false,choosing:false,overviewUnits:[],summaryUnits:[],overviewError:'',overviewLoading:overviewAvailable});if(overviewAvailable)this.loadOverview(sequence,scope)
  try{
   if(feedingDirectory||supplementDirectory){const units=await readProductionUnits(f.api,supplementDirectory?'supplement':'feed');if(!active()||!f.permissions()[supplementDirectory?'production.supplement':'production.feed'])return;f.session.save(directoryKey,{units});this.showFeedDirectory(units);return}
   const [stations,groups,units]=await Promise.all([['/stations','structure.station.read'],['/groups','structure.group.read'],['/units','structure.unit.read']].map(([path,code])=>permissions[code]?allItems(f.api,path):[]))
   if(!active())return
   f.session.save('directory',{stations,groups,units});this.showDirectory({stations,groups,units})
  }catch(e){
   if(this.expired(e,scope,sequence))return
   if(!active())return
   if(isForbidden(e)||supplementDirectory&&e.reason_code==='CURSOR_INVALID'){if(feedingDirectory||supplementDirectory)f.session.save(directoryKey,null);this.deny(e);return}
   const cached=e.reason_code==='NETWORK_ERROR'&&f.session.load(directoryKey,null)
   if(cached){if(feedingDirectory||supplementDirectory)this.showFeedDirectory(cached.units||[]);else this.showDirectory(cached);this.setData({offline:true,error:'离线 · 显示缓存目录'})}
   else{this.setData({stations:[],allGroups:[],allUnits:[],groups:[],units:[],station:null,group:null});this.filter();f.error(this,e)}
  }finally{if(active())this.setData({loading:false})}
 },
 showFeedDirectory(units){const stations=[...new Map(units.map(row=>[row.station_id,{station_id:row.station_id,name:row.station_name}])).values()],groups=[...new Map(units.map(row=>[row.group_id,{group_id:row.group_id,station_id:row.station_id,name:row.group_name}])).values()];this.showDirectory({stations,groups,units})},
 showDirectory(directory){const stations=directory.stations||[],groups=directory.groups||[],station=this.data.station&&stations.find(x=>x.station_id===this.data.station.station_id)||null,group=this.data.group&&groups.find(x=>x.group_id===this.data.group.group_id&&(!station||x.station_id===station.station_id))||null;this.setData({stations,allGroups:groups,allUnits:directory.units||[],station,group});this.filter()},
 async loadOverview(sequence=this.sequence,scope=f.session.snapshot()){
  const active=()=>sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  this.setData({overviewLoading:true,overviewError:'',overviewOffline:false,overviewUnits:[],summaryUnits:[]});this.filter();try{const rows=await overviewUnits(f);if(!active())return;this.setData({overviewUnits:rows.map(unitView)});this.filter()}catch(error){if(this.expired(error,scope,sequence))return;if(active()){if(isForbidden(error)){this.deny(error);return}this.setData({overviewError:displayError(error),overviewOffline:error.reason_code==='NETWORK_ERROR'})}}finally{if(active())this.setData({overviewLoading:false})}
 },
 retryOverview(){return this.loadOverview()},
 pondMaps(){const current=f.session.snapshot(),known=this.pondMapsScope;if(this.data.pondMapsAvailable&&current.userId&&current.organizationId&&known&&known.generation===current.generation&&known.userId===current.userId&&known.organizationId===current.organizationId)f.route('/pages/pondMaps/index'+(this.data.station?f.query({station_id:this.data.station.station_id}):''))},
 openUnit(e){f.route('/pages/unit/index'+f.query({unit_id:e.detail.unit_id}))},
 monitor(e){const detail=e.detail||{};fieldMonitor.openReading(f,detail)},
 unitPhotos(e){f.route('/pages/unitGallery/day/index'+f.query({unit_id:e.detail.unit_id}))},
 filter(){
  const matches=u=>(!this.data.station||u.station_id===this.data.station.station_id)&&(!this.data.group||u.group_id===this.data.group.group_id)&&(!this.data.search||(u.name+' '+(u.code||'')).includes(this.data.search))
  const locationLabel=u=>[u.station_name||((this.data.stations||[]).find(row=>row.station_id===u.station_id)||{}).name,u.group_name||((this.data.allGroups||[]).find(row=>row.group_id===u.group_id)||{}).name].filter(Boolean).join(' / ')
  const groups=(this.data.allGroups||[]).filter(g=>!this.data.station||g.station_id===this.data.station.station_id),units=(this.data.allUnits||[]).filter(matches),directoryIds=new Set(units.map(row=>row.unit_id)),seen=new Set()
  const summaryUnits=(this.data.overviewUnits||[]).filter(matches).filter(row=>!seen.has(row.unit_id)&&seen.add(row.unit_id)).map(row=>({...row,locationLabel:locationLabel(row),canChoose:directoryIds.has(row.unit_id)})),summaryIds=new Set(summaryUnits.map(row=>row.unit_id)),plainIds=new Set()
  const stationChoices=[{station_id:'',name:'全部基地'},...(this.data.stations||[])],groupChoices=[{group_id:'',name:'全部管理组'},...groups.map(row=>{const base=(this.data.stations||[]).find(station=>station.station_id===row.station_id);return {...row,name:!this.data.station&&this.data.stations.length>1&&base?base.name+' / '+row.name:row.name}})]
  this.setData({groups,units,summaryUnits,plainUnits:units.filter(row=>!summaryIds.has(row.unit_id)&&!plainIds.has(row.unit_id)&&plainIds.add(row.unit_id)).map(row=>({...row,locationLabel:locationLabel(row)})),stationChoices,groupChoices,stationIndex:Math.max(0,stationChoices.findIndex(row=>row.station_id===(this.data.station||{}).station_id)),groupIndex:Math.max(0,groupChoices.findIndex(row=>row.group_id===(this.data.group||{}).group_id))})
 },
 stationChoice(e){const index=Number(e.detail.value),row=Number.isInteger(index)&&index>=0?this.data.stationChoices[index]:null;if(!row||this.data.choosing||this.data.stationChoices.length<2)return;if(!row.station_id)return this.reset();this.station({currentTarget:{dataset:{id:row.station_id}}})},
 groupChoice(e){const index=Number(e.detail.value),row=Number.isInteger(index)&&index>=0?this.data.groupChoices[index]:null;if(!row||this.data.choosing||this.data.groupChoices.length<2)return;this.group({currentTarget:{dataset:{id:row.group_id}}})},
 station(e){this.setData({station:this.data.stations.find(x=>x.station_id===e.currentTarget.dataset.id)||null,group:null});this.filter()},
 group(e){this.setData({group:this.data.groups.find(x=>x.group_id===e.currentTarget.dataset.id)||null});this.filter()},
 // 搜索框：按键只记搜索词，停顿后再筛列表（打字期间保留旧列表）；键盘“搜索”立即筛
 input(e){this.setData({search:e.detail.value});(this.searchFilter||(this.searchFilter=inputDraft.debounce(()=>this.filter(),inputDraft.SEARCH_FILTER_DELAY))).schedule()},
 applySearch(){if(this.searchFilter)this.searchFilter.cancel();this.filter()},
 async choose(e){
  if(this.data.choosing)return
  const unit=this.data.units.find(x=>x.unit_id===e.currentTarget.dataset.id)
  if(!unit){this.setData({error:'该单元已不在当前列表，请刷新后重新选择。'});return}
  const scope=f.session.snapshot(),sequence=this.sequence,active=()=>sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  this.chooseGeneration=scope.generation;this.setData({choosing:true,error:''})
  try{
   if(f.permissions()['production.read']){try{const workspace=await f.api.get('/units/'+unit.unit_id+'/workspace');if(!active())return;f.session.save('workspace:'+unit.unit_id,workspace)}catch(error){if(error.reason_code!=='NETWORK_ERROR')throw error}}
   if(!active())return
   const station=this.data.stations.find(x=>x.station_id===unit.station_id),group=(this.data.allGroups||[]).find(x=>x.group_id===unit.group_id)
   f.setUnit({...unit,path:[scope.company&&scope.company.name,station&&station.name,group&&group.name,unit.name].filter(Boolean).join(' / ')});f.route(this.data.feedingDirectory?'/pages/daily/index?type=FEED':this.data.supplementDirectory?'/pages/daily/index?type=SUPPLEMENT':'/pages/unit/index')
  }catch(error){if(this.expired(error,scope,sequence))return;if(active()){if(isForbidden(error)){this.deny(error);return}f.error(this,error)}}finally{if(active())this.setData({choosing:false})}
 },
 reset(){this.setData({station:null,group:null});this.filter()}
})
