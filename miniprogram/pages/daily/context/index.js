const {displayError}=require('../../../services/labels')
const f=require('../../../services/farm')
const {createList,listEvents,blank,compare}=require('../../../services/list-view')
const fieldMonitor=require('../../../services/field-monitor')
const {allItems}=require('../../../services/pagination')
const {readProductionUnits}=require('../../../services/feed-sources')
const {unitTypeNames}=require('../../../services/labels')
const {unitView,overviewUnits,isForbidden}=require('../../../services/overview')
Page({
 ...listEvents,
 data:{feedingDirectory:false,supplementDirectory:false,overviewAvailable:true,live:false,overviewError:'',overviewOffline:false,overviewLoading:false,session:{},unitTypeNames,list:blank(),error:'',loading:false,choosing:false,offline:false,pondMapsAvailable:false},
 onShow(){f.tab(this,1);return this.reload()},
 deny(error){const current=f.session.snapshot(),known=this.pondMapsScope,pondMapsAvailable=Boolean(error.status!==401&&current.userId&&current.organizationId&&known&&known.generation===current.generation&&known.userId===current.userId&&known.organizationId===current.organizationId);if(!pondMapsAvailable)this.pondMapsScope=null;this.sequence=(this.sequence||0)+1;this.wipe();this.setData({permissions:{},loading:false,overviewLoading:false,choosing:false,error:displayError(error),pondMapsAvailable})},
 expired(error,scope,sequence){if(sequence!==this.sequence||error.status!==401||!f.sessionExpired(error,scope))return false;this.deny(error);this.setData({session:{}});return true},
 // 目录和概况都是一次读全的，放在 this 上；画出来的只有 list 里那一批
 wipe(){this.stations=[];this.groups=[];this.units=[];this.overviewUnits=[];this.setData({live:false});this.ready().set([])},
 async reload(){
  if(!f.requireCompany(this)){this.pondMapsScope=null;this.setData({pondMapsAvailable:false});return}
  const scope=f.session.snapshot(),sequence=(this.sequence||0)+1;this.sequence=sequence
  const bootstrap=f.session.load('bootstrap',null),known=this.pondMapsScope,offered=Boolean(bootstrap?(bootstrap.capabilities||{}).pond_maps===true:known&&known.generation===scope.generation&&known.userId===scope.userId&&known.organizationId===scope.organizationId)
  this.pondMapsScope=offered?{generation:scope.generation,userId:scope.userId,organizationId:scope.organizationId}:null;this.setData({pondMapsAvailable:offered})
  if(this.chooseGeneration!==undefined&&this.chooseGeneration!==scope.generation)this.setData({choosing:false})
  // 从详情返回：旧的先留着、停在原处，新的到了再换；换了账号或公司一条都不留
  if(this.shownGeneration!==scope.generation){this.shownGeneration=scope.generation;this.wipe()}
  const active=()=>sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  const permissions=f.permissions(),feedingDirectory=!permissions['structure.unit.read']&&!!permissions['production.feed'],supplementDirectory=!permissions['structure.unit.read']&&!feedingDirectory&&!!permissions['production.supplement'],directoryKey=feedingDirectory?'production-feed-units:v1':supplementDirectory?'production-supplement-units:v1':'directory',overviewAvailable=!(feedingDirectory||supplementDirectory)||['production.read','iot.telemetry.read','iot.alerts.read','photos.read'].some(code=>permissions[code]);this.setData({feedingDirectory,supplementDirectory,overviewAvailable,loading:true,error:'',offline:false,choosing:false,overviewError:'',overviewLoading:overviewAvailable});this.settle();if(overviewAvailable)this.loadOverview(sequence,scope);else this.overviewUnits=[]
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
   else{this.showDirectory({});f.error(this,e)}
  }finally{if(active()){this.setData({loading:false});this.settle()}}
 },
 showFeedDirectory(units){const stations=[...new Map(units.map(row=>[row.station_id,{station_id:row.station_id,name:row.station_name}])).values()],groups=[...new Map(units.map(row=>[row.group_id,{group_id:row.group_id,station_id:row.station_id,name:row.group_name}])).values()];this.showDirectory({stations,groups,units})},
 showDirectory(directory){this.stations=directory.stations||[];this.groups=directory.groups||[];this.units=directory.units||[];this.render()},
 async loadOverview(sequence=this.sequence,scope=f.session.snapshot()){
  const active=()=>sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  // 读到一批换一批，没轮到的旧卡先留着；读完只剩这一轮的。没读成时有目录还看得到全部塘名，没有目录就不拿一部分当全部
  const old=this.overviewUnits||[];let fresh=[]
  const show=rows=>{if(!active())return false;fresh=rows.map(unitView);const ids=new Set(rows.map(row=>row.unit_id));this.showOverview(fresh.concat(old.filter(row=>!ids.has(row.unit_id))),true)}
  this.setData({overviewLoading:true,overviewError:'',overviewOffline:false});this.settle();try{const rows=await overviewUnits(f,show);if(!active())return;this.showOverview(rows.map(unitView))}catch(error){if(this.expired(error,scope,sequence))return;if(active()){if(isForbidden(error)){this.deny(error);return}this.showOverview((this.units||[]).length?fresh:[]);this.setData({overviewError:displayError(error),overviewOffline:error.reason_code==='NETWORK_ERROR'})}}finally{if(active()){this.setData({overviewLoading:false});this.settle()}}
 },
 showOverview(rows,more){this.overviewUnits=rows;this.overviewMore=more===true;this.setData({live:rows.length>0});this.render()},
 retryOverview(){return this.loadOverview()},
 pondMaps(){const current=f.session.snapshot(),known=this.pondMapsScope;if(this.data.pondMapsAvailable&&current.userId&&current.organizationId&&known&&known.generation===current.generation&&known.userId===current.userId&&known.organizationId===current.organizationId)f.route('/pages/pondMaps/index'+(this.list&&this.list.values.station_id?f.query({station_id:this.list.values.station_id}):''))},
 openUnit(e){f.route('/pages/unit/index'+f.query({unit_id:e.detail.unit_id}))},
 monitor(e){const detail=e.detail||{};fieldMonitor.openReading(f,detail)},
 unitPhotos(e){f.route('/pages/unitGallery/day/index'+f.query({unit_id:e.detail.unit_id}))},
 ready(){
  if(!this.list)this.list=createList(this,'list',{name:'塘口/地块',unit:'个',id:'unit_id',search:'名称或编号',scope:()=>f.session.snapshot().generation,
   empty:'尚未分配基地或塘口，请联系公司管理员',reload:()=>this.reload(),text:row=>[row.name,row.code],
   filters:[{key:'station_id',label:'基地',of:row=>row.station_id},{key:'group_id',label:'管理组',of:row=>row.group_id}],
   sorts:[{key:'name',label:'按名称'},{key:'-alerts',label:'有异常的在前',by:row=>row.alerts&&row.alerts.total||0}]})
  return this.list
 },
 // 有实时数据的画成卡片，其余画成一行；同一口塘只出现一次
 render(){
  const list=this.ready(),stations=new Map((this.stations||[]).map(row=>[row.station_id,row.name])),groups=new Map((this.groups||[]).map(row=>[row.group_id,row.name])),own=new Set((this.units||[]).map(row=>row.unit_id)),rows=new Map()
  for(const [source,live] of [[this.overviewUnits||[],true],[this.units||[],false]])for(const row of source)if(!rows.has(row.unit_id))rows.set(row.unit_id,{...row,live,canChoose:own.has(row.unit_id),locationLabel:[row.station_name||stations.get(row.station_id),row.group_name||groups.get(row.group_id)].filter(Boolean).join(' / ')})
  if(!rows.size&&(this.data.loading||this.data.overviewLoading)){list.wait();return}
  // 有目录就知道一共有哪些塘；没有目录只能等概况一批批补齐
  list.set([...rows.values()].sort((a,b)=>compare(a.name,b.name)),this.overviewMore&&!own.size);this.choices()
 },
 // 还没有内容时才跟着“读取中 / 读完了”换提示；有内容就不重画
 settle(){if(!(this.overviewUnits||[]).length&&!(this.units||[]).length)this.render()},
 // 只有一个就不用选；选了基地，管理组只列这个基地的
 choices(){
  const station=this.list.values.station_id,choice=rows=>rows.length>1?rows:[],stations=this.stations||[],many=stations.length>1&&!station
  this.list.options('station_id',choice(stations.map(row=>({value:row.station_id,label:row.name}))))
  this.list.options('group_id',choice((this.groups||[]).filter(row=>!station||row.station_id===station).map(row=>{const base=many&&stations.find(item=>item.station_id===row.station_id);return {value:row.group_id,label:(base?base.name+' / ':'')+row.name}})))
 },
 changeList(e){listEvents.changeList.call(this,e);this.choices()},
 onReachBottom(){if(this.list)return this.list.more()},
 async choose(e){
  if(this.data.choosing)return
  const unit=(this.units||[]).find(x=>x.unit_id===e.currentTarget.dataset.id)
  if(!unit){this.setData({error:'该单元已不在当前列表，请刷新后重新选择。'});return}
  const scope=f.session.snapshot(),sequence=this.sequence,active=()=>sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  this.chooseGeneration=scope.generation;this.setData({choosing:true,error:''})
  try{
   if(f.permissions()['production.read']){try{const workspace=await f.api.get('/units/'+unit.unit_id+'/workspace');if(!active())return;const {daily_totals,...rest}=workspace;try{f.session.save('workspace:'+unit.unit_id,rest)}catch(_){/* 本机存不下不影响选塘 */}}catch(error){if(error.reason_code!=='NETWORK_ERROR')throw error}}
   if(!active())return
   const station=(this.stations||[]).find(x=>x.station_id===unit.station_id),group=(this.groups||[]).find(x=>x.group_id===unit.group_id)
   f.setUnit({...unit,path:[scope.company&&scope.company.name,station&&station.name,group&&group.name,unit.name].filter(Boolean).join(' / ')});f.route(this.data.feedingDirectory?'/pages/daily/index?type=FEED':this.data.supplementDirectory?'/pages/daily/index?type=SUPPLEMENT':'/pages/unit/index')
  }catch(error){if(this.expired(error,scope,sequence))return;if(active()){if(isForbidden(error)){this.deny(error);return}f.error(this,error)}}finally{if(active())this.setData({choosing:false})}
 }
})
