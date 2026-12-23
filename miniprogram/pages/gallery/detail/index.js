const f=require('../../../services/farm')
const {metadataCorrection}=require('../../../services/photo-metadata')
const {contentVersions}=require('../../../services/photo-history')
const {allItems}=require('../../../services/pagination')
const {photoView}=require('../../../services/photo-dates')
const {compare}=require('../../../services/list-view')
const {advanced}=require('../../../services/record-time')
const {cycleView}=require('../../history/display')
const inputDraft=require('../../../services/input-draft')
const timeSourceNames={DEVICE:'设备拍摄时间',USER_REPORTED:'本人补充',EXIF:'照片元数据',UNKNOWN:'未知'}
const coordinateNames={GCJ02:'腾讯／高德地图坐标',WGS84:'GPS原始坐标'}
const draftFields=['note','reason','category','categoryIndex','captureAtDraft','latitudeDraft','longitudeDraft','accuracyDraft','coordinateSystemDraft','coordinateSystemIndex','timeDirty','positionDirty','assignmentUnit','assignmentCycle','assignmentUnitIndex','assignmentCycleIndex','cycles','showMetadata']
const hasNumber=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))
const isCorrectionConflict=(row,id)=>row&&row.path==='/photos/'+id+'/corrections'&&row.state==='NEEDS_ATTENTION'&&row.reason_code==='VERSION_CONFLICT'
function captureTime(data){const value=data.timeDirty?data.captureAtDraft:data.photo&&data.photo.capture_at;return value===null||value===undefined?'':String(value).trim()}
function cycleOption(row,unit,bootstrap){
 const context=Object.prototype.hasOwnProperty.call(unit,'business_timezone')?{...bootstrap,business_timezones:{...(bootstrap.business_timezones||{}),[unit.station_id]:unit.business_timezone||'UNKNOWN'}}:bootstrap
 const view=cycleView({...row,unit_id:unit.unit_id,...(unit.station_id?{station_id:unit.station_id}:{})},context)
 const basis=view.time_basis.startsWith('原始时间')?'基地时区待核对':view.time_basis
 return {...row,label:[view.opened_time_text+' 至 '+view.closed_time_text,basis,view.state_text].filter(Boolean).join(' · '),unavailable:row.state==='VOIDED'}
}
async function assignmentUnits(api,active){
 const seen=new Set(),keys=['unit_id','code','name','station_id','station_name','group_id','group_name','unit_type','status','business_timezone']
 const rows=await allItems({get:async path=>{
  if(!active())throw new Error('归档页面已切换')
  const result=await api.get(path);if(!active())throw new Error('归档页面已切换')
  if(!result||!Array.isArray(result.items)||typeof result.has_more!=='boolean')throw new Error('归属塘目录未完整读取，请重试')
  for(const row of result.items){
   if(!row||Object.keys(row).length!==keys.length||!keys.every(key=>Object.prototype.hasOwnProperty.call(row,key))||!['unit_id','station_id','group_id'].every(key=>typeof row[key]==='string'&&row[key])||!['name','station_name','group_name'].every(key=>typeof row[key]==='string')||row.code!==null&&typeof row.code!=='string'||row.business_timezone!==null&&(typeof row.business_timezone!=='string'||!row.business_timezone.trim())||!['POND','COOP','FIELD','OTHER'].includes(row.unit_type)||!['ACTIVE','INACTIVE'].includes(row.status)||seen.has(row.unit_id))throw new Error('归属塘目录未完整读取，请重试')
   seen.add(row.unit_id)
  }
  return result
 }},'/photo-assignment-units?limit=200')
 return rows.map(row=>({...row,pickerLabel:[row.station_name||'基地待核对',row.group_name||'管理组待核对',(row.name||'名称待核对')+(row.code&&!row.name.includes(row.code)?'（编号'+row.code+'）':'')].join(' / ')+(row.status==='INACTIVE'?'（已停用）':'')})).sort((a,b)=>compare(a.pickerLabel,b.pickerLabel))
}
async function assignmentCycles(api,unit,bootstrap,active){
 const seen=new Set()
 const rows=await allItems({get:async path=>{
  if(!active())throw new Error('归档页面已切换')
  const result=await api.get(path);if(!active())throw new Error('归档页面已切换')
  if(!result||!Array.isArray(result.items)||typeof result.has_more!=='boolean')throw new Error('归档轮次选项未完整读取，请重新选择塘口')
  for(const row of result.items){
   if(!row||typeof row.cycle_id!=='string'||!row.cycle_id||!['OPEN','CLOSED','CONFLICT','VOIDED'].includes(row.state)||!['cycle_id','opened_at','closed_at','state'].every(key=>Object.prototype.hasOwnProperty.call(row,key))||Object.keys(row).length!==4||seen.has(row.cycle_id))throw new Error('归档轮次选项未完整读取，请重新选择塘口')
   advanced(row.opened_at);if(row.closed_at!==null)advanced(row.closed_at);seen.add(row.cycle_id)
  }
  return result
 }},'/photo-assignment-options'+f.query({unit_id:unit.unit_id,limit:200}))
 return rows.map(row=>cycleOption(row,unit,bootstrap))
}
function commandDraft(row,photo,units){
 const body=row.payload,has=key=>Object.prototype.hasOwnProperty.call(body,key),text=value=>value==null?'':String(value)
 const unit=body.unit_id?(units.find(item=>item.unit_id===body.unit_id)||{unit_id:body.unit_id,name:'原更正选择的塘'}):null,cycle=body.cycle_id?{cycle_id:body.cycle_id,label:'原选择轮次 · '+String(body.cycle_id).slice(-8)}:null
 return {photoId:photo.photo_id,local:false,version:body.expected_version,assignmentVersion:body.expected_assignment_version??photo.assignment_version,commandId:row.id,values:{note:body.note??photo.note??'',reason:body.reason||'',category:body.category_code||photo.category_code,captureAtDraft:has('capture_at')?text(body.capture_at):photo.capture_at||'',timeDirty:has('capture_at'),latitudeDraft:text(has('latitude')?body.latitude:photo.latitude),longitudeDraft:text(has('longitude')?body.longitude:photo.longitude),accuracyDraft:text(has('accuracy_m')?body.accuracy_m:photo.accuracy_m),coordinateSystemDraft:has('coordinate_system')?body.coordinate_system||'':photo.coordinate_system||'',positionDirty:has('latitude'),showMetadata:has('capture_at')||has('latitude'),assignmentUnit:unit,assignmentCycle:cycle,assignmentUnitIndex:Math.max(0,units.findIndex(item=>unit&&item.unit_id===unit.unit_id)),assignmentCycleIndex:0,cycles:cycle?[cycle]:[]}}
}
function locationLabel(photo){return hasNumber(photo.latitude)&&hasNumber(photo.longitude)?'纬度 '+photo.latitude+' · 经度 '+photo.longitude:'未知（照片未提供完整定位）'}
function accuracyLabel(value){return hasNumber(value)?String(value)+' 米':'未知'}
function historyDisplay(rows,original,categoryNames){return contentVersions(rows,original).map(row=>({...row,changes:row.changes.map(change=>({...change,value:change.field==='category_code'?(categoryNames[row.category_code]||'未知类别'):change.field==='time_basis'?(timeSourceNames[row.time_basis]||'未知'):change.field==='location_override'?locationLabel(row.location_override||{})+' · 坐标来源 '+(coordinateNames[(row.location_override||{}).coordinate_system]||'未知')+' · 精度 '+accuracyLabel((row.location_override||{}).accuracy_m):change.value}))}))}
Page({
 data:{photo:{},history:[],contentHistory:[],captureDateHistory:[],photoDateView:{},note:'',reason:'',url:'',error:'',loading:false,busy:false,local:false,canCorrect:false,canVoid:false,units:[],assignmentUnitsError:'',cycles:[],assignmentUnit:null,assignmentCycle:null,assignmentUnitIndex:0,assignmentCycleIndex:0,assignmentHasTime:false,category:'NORMAL',categoryIndex:0,coordinateSystemIndex:0,showMetadata:false,timeDirty:false,positionDirty:false,captureAtDraft:'',latitudeDraft:'',longitudeDraft:'',accuracyDraft:'',coordinateSystemDraft:'',positionLabel:'未知（照片未提供完整定位）',accuracyLabel:'未知',timeSourceLabel:'未知',showDetails:false,editing:false,showHistory:false,dirty:false,draftVersion:null,draftAssignmentVersion:null,draftConflict:false,pendingCommandId:null,pendingState:'',pendingConflict:false,pendingVersion:null,coordinateSystems:[{code:'GCJ02',name:'腾讯／高德地图坐标'},{code:'WGS84',name:'GPS原始坐标'}]},
 onLoad(o){this.id=o.id||''},onShow(){this.hidden=false;return this.reload()},onHide(){this.flushDraft();this.hidden=true;this.sequence=(this.sequence||0)+1},onUnload(){this.onHide();this.assignmentSequence=(this.assignmentSequence||0)+1},
 draftContext(){const scope=f.session.snapshot();return [scope.userId,scope.organizationId,this.id].join(':')},
 rememberDraft(){if(this.markDraft())this.saveDraftNow()},
 // 按键只标记未保存（已标记就不再 setData），草稿停顿后再落盘；失焦/离开页面立即落盘
 draftMark(){
  if(this.data.pendingCommandId||this.photoContext!==this.draftContext()||!(this.data.local||this.data.photo.photo_id))return null
  const local=this.data.local,version=this.data.draftVersion??(local?0:this.data.photo.current_version),assignmentVersion=this.data.draftAssignmentVersion??this.data.photo.assignment_version
  return inputDraft.changedOnly(this.data,{dirty:true,draftVersion:version,draftAssignmentVersion:assignmentVersion})||{}
 },
 markDraft(){const mark=this.draftMark();if(!mark)return false;if(Object.keys(mark).length)this.setData(mark);return true},
 scheduleDraft(){(this.draftSaver||(this.draftSaver=inputDraft.debounce(()=>this.saveDraftNow()))).schedule()},
 flushDraft(){if(this.draftSaver)this.draftSaver.flush()},
 saveDraftNow(){
  if(this.draftSaver)this.draftSaver.cancel()
  if(!this.data.dirty||this.data.pendingCommandId||this.photoContext!==this.draftContext()||!(this.data.local||this.data.photo.photo_id))return
  const local=this.data.local,version=this.data.draftVersion??(local?0:this.data.photo.current_version),assignmentVersion=this.data.draftAssignmentVersion??this.data.photo.assignment_version
  const values=Object.fromEntries(draftFields.map(key=>[key,this.data[key]]))
  try{f.session.save('draft:photo-detail:'+this.id,{photoId:this.id,local,version,assignmentVersion,signature:local?JSON.stringify(this.data.localItem.payload):null,values})}catch(e){f.error(this,e)}
 },
 // 每键一次 setData：只写这个值（及首次的未保存标记），草稿防抖落盘
 applyInput(change){const mark=this.draftMark();const next=inputDraft.changedOnly(this.data,{...change,...(mark||{})});if(next)this.setData(next);if(mark)this.scheduleDraft()},
 clearDraft(){if(this.draftSaver)this.draftSaver.cancel();f.session.save('draft:photo-detail:'+this.id,null);this.setData({dirty:false,draftVersion:null,draftAssignmentVersion:null,draftConflict:false})},
 discardDraft(){if(this.data.busy||this.data.pendingCommandId||this.photoContext!==this.draftContext())return;this.clearDraft();this.setData({editing:false});return this.reload()},
 beginEdit(){if(!this.data.busy&&!this.data.loading&&!this.data.pendingCommandId&&(this.data.canCorrect||this.data.canVoid)){this.setData({editing:true})}},
 cancelEdit(){if(!this.data.busy&&!this.data.pendingCommandId&&!this.data.dirty)this.setData({editing:false})},
 toggleHistory(){if(this.data.local||this.data.photo.photo_id)this.setData({showHistory:!this.data.showHistory})},
 sync(){f.route('/pages/sync/index')},
 pendingCommand(){const reviewed=f.session.load('photo-reviewed-conflicts:'+this.id,[]);return f.queue.list().slice().reverse().find(row=>['/photos/'+this.id+'/corrections','/photos/'+this.id+'/voids'].includes(row.path)&&row.state!=='SYNCED'&&!(isCorrectionConflict(row,this.id)&&Array.isArray(reviewed)&&reviewed.includes(row.id)))},
 async reload(){
  if(!f.requireCompany(this))return
  const context=this.draftContext()
  if(this.photoContext!==context){if(this.draftSaver)this.draftSaver.cancel();this.photoContext=context;this.setData({dirty:false,draftVersion:null,draftAssignmentVersion:null,draftConflict:false,editing:false,showHistory:false,note:'',reason:'',captureAtDraft:'',latitudeDraft:'',longitudeDraft:'',accuracyDraft:'',coordinateSystemDraft:'',timeDirty:false,positionDirty:false,assignmentUnit:null,assignmentCycle:null,cycles:[],pendingCommandId:null});this.pendingMutation=null}
  const inMemoryDraft=this.data.dirty&&(this.data.local||this.data.photo.photo_id)?{photoId:this.id,local:this.data.local,version:this.data.draftVersion,assignmentVersion:this.data.draftAssignmentVersion,signature:this.data.localItem?JSON.stringify(this.data.localItem.payload):null,values:Object.fromEntries(draftFields.map(key=>[key,this.data[key]]))}:null
  const scope=f.session.snapshot(),generation=scope.generation,sequence=(this.sequence||0)+1;this.sequence=sequence;this.assignmentSequence=(this.assignmentSequence||0)+1
  if(this.mutationGeneration!==generation){this.mutationGeneration=generation;this.setData({busy:false})}
  const active=()=>!this.hidden&&sequence===this.sequence&&generation===f.session.snapshot().generation&&context===this.photoContext
  const pending=this.pendingCommand()
  this.pendingMutation=pending?pending.id:null;this.pendingScope=pending?scope:null
  this.setData({loading:true,error:'',units:[],assignmentUnitsError:'',url:'',photo:{},history:[],contentHistory:[],captureDateHistory:[],photoDateView:{},canCorrect:false,canVoid:false,local:false,showDetails:false,pendingCommandId:pending?pending.id:null,pendingState:pending?f.queue.states[pending.state]:'',pendingConflict:!!isCorrectionConflict(pending,this.id),pendingVersion:pending?pending.payload.expected_version:null})
  try{
   if(!this.id)throw new Error('缺少照片编号，请从图库重新打开')
   const stored=f.session.load('draft:photo-detail:'+this.id,null),completed=stored&&stored.commandId&&f.queue.list().some(row=>row.id===stored.commandId&&row.state==='SYNCED')
   if(completed)this.clearDraft()
   const saved=completed?null:inMemoryDraft||stored
   let draft=saved&&saved.photoId===this.id&&saved.values&&typeof saved.values==='object'?saved:null
   let retained=draft?Object.fromEntries(draftFields.filter(key=>Object.prototype.hasOwnProperty.call(draft.values,key)).map(key=>[key,draft.values[key]])):{}
   if(this.id.startsWith('local:')){
    const item=f.queue.list().find(row=>row.id===this.id.slice(6));if(!item)throw new Error('当前账号公司没有该本机照片')
    if(item.state==='SYNCED'&&item.result&&item.result.photo_id){
     if(draft){f.session.save('draft:photo-detail:'+item.result.photo_id,{...draft,photoId:item.result.photo_id,local:false,version:Number.isSafeInteger(item.result.revision)?item.result.revision:0,assignmentVersion:null});f.session.save('draft:photo-detail:'+this.id,null)}
     this.id=item.result.photo_id;return this.reload()
    }
    this.setData({local:true,category:item.payload.category_code,categoryIndex:Math.max(0,(this.data.photoCategories||[]).findIndex(row=>row.code===item.payload.category_code)),canCorrect:!item.attempted&&(item.state==='LOCAL_ONLY'||item.state==='RETRYABLE_ERROR'),canVoid:false,photo:item.payload,photoDateView:photoView(item.payload),note:item.payload.note||'',positionLabel:locationLabel(item.payload),accuracyLabel:accuracyLabel(item.payload.accuracy_m),timeSourceLabel:timeSourceNames[item.payload.time_source]||'未知',url:item.files&&item.files[0]?item.files[0].local_path:'',localItem:item,...retained,dirty:!!draft,editing:!!draft,draftVersion:draft?draft.version:null,draftAssignmentVersion:null,draftConflict:!!draft&&draft.signature!==JSON.stringify(item.payload)})
    return
   }
   const [photo,history,content,dates]=await Promise.all([f.api.get('/photos/'+this.id),allItems(f.api,'/photos/'+this.id+'/assignment-history'),allItems(f.api,'/photos/'+this.id+'/content-history'),allItems(f.api,'/photos/'+this.id+'/capture-date-history')]);if(!active())return
   let units=[],assignmentUnitsError=''
   if((photo.allowed_actions||[]).includes('CORRECT')&&(this.data.permissions||{})['photos.rearchive']){try{units=await assignmentUnits(f.api,active)}catch(error){if(!active())return;assignmentUnitsError=f.displayError?f.displayError(error):error.message}if(!active())return}
   if(pending&&!draft){draft=commandDraft(pending,photo,units);retained=draft.values;retained.categoryIndex=Math.max(0,(this.data.photoCategories||[]).findIndex(row=>row.code===retained.category));retained.coordinateSystemIndex=Math.max(0,this.data.coordinateSystems.findIndex(row=>row.code===retained.coordinateSystemDraft))}
   if(retained.assignmentUnit){
    const unit=units.find(row=>row.unit_id===retained.assignmentUnit.unit_id),cycle=retained.assignmentCycle
    retained.cycles=null
    if(unit){
     retained.assignmentUnit=unit;retained.assignmentUnitIndex=units.indexOf(unit)
     const when=captureTime({photo,...retained})
     if(!when)retained.cycles=[]
     else try{advanced(when);retained.cycles=await assignmentCycles(f.api,unit,f.session.load('bootstrap',{}),active)}catch(error){if(!active())return;assignmentUnitsError=assignmentUnitsError||(f.displayError?f.displayError(error):error.message)}
     if(!active())return
     if(cycle){retained.assignmentCycle=retained.cycles&&retained.cycles.find(row=>row.cycle_id===cycle.cycle_id)||{cycle_id:cycle.cycle_id,label:'原选择轮次 · '+String(cycle.cycle_id).slice(-8)};retained.assignmentCycleIndex=Math.max(0,retained.cycles?retained.cycles.findIndex(row=>row.cycle_id===cycle.cycle_id):-1)}
    }else assignmentUnitsError=assignmentUnitsError||'原选择塘当前不可操作，请重新读取并选择归属塘'
   }
   const keep=!!draft
   this.setData({local:false,photo,photoDateView:photoView(photo),captureDateHistory:dates,canCorrect:(photo.allowed_actions||[]).includes('CORRECT'),canVoid:(photo.allowed_actions||[]).includes('VOID'),history,contentHistory:historyDisplay(content,photo.original_capture_metadata,this.data.photoCategoryNames||{}),positionLabel:locationLabel(photo),accuracyLabel:accuracyLabel(photo.accuracy_m),timeSourceLabel:timeSourceNames[photo.time_source]||'未知',note:photo.note||'',reason:'',category:photo.category_code,categoryIndex:Math.max(0,(this.data.photoCategories||[]).findIndex(row=>row.code===photo.category_code)),coordinateSystemIndex:Math.max(0,this.data.coordinateSystems.findIndex(row=>row.code===photo.coordinate_system)),captureAtDraft:photo.capture_at||'',latitudeDraft:photo.latitude==null?'':String(photo.latitude),longitudeDraft:photo.longitude==null?'':String(photo.longitude),accuracyDraft:photo.accuracy_m==null?'':String(photo.accuracy_m),coordinateSystemDraft:photo.coordinate_system||'',timeDirty:false,positionDirty:false,units,assignmentUnitsError,assignmentUnit:null,assignmentCycle:null,cycles:[],assignmentHasTime:!!captureTime({photo,...retained}),...(keep?retained:{}),dirty:!!keep,editing:!!keep,draftVersion:keep?draft.version:null,draftAssignmentVersion:keep?draft.assignmentVersion:null,draftConflict:!!keep&&(draft.version!==photo.current_version||retained.assignmentUnit&&(draft.assignmentVersion!==photo.assignment_version||!this.data.permissions['photos.rearchive']))})
   if(photo.asset_id&&photo.effect_status!=='VOIDED'&&photo.assignment_state!=='RETRACTED'){const path=await f.files.download(photo.asset_id,{scope,active});if(active())this.setData({url:path})}
   if(active())return true
  }catch(e){this.photoError(e,generation,sequence)}finally{if(active())this.setData({loading:false})}
 },
 photoError(e,generation,sequence){const current=f.session.snapshot();if(sequence!==this.sequence||(current.generation!==generation&&!(e.status===401&&current.generation===generation+1&&!current.userId&&!current.organizationId&&!current.token)))return;if(e.status===401||e.status===403&&e.reason_code!=='MEDIA_ACCESS_INVALID')this.setData({loading:false,loadingMore:false,local:false,localItem:null,photo:{},url:'',history:[],contentHistory:[],captureDateHistory:[],photoDateView:{},note:'',reason:'',canCorrect:false,canVoid:false,units:[],assignmentUnitsError:'',cycles:[],assignmentUnit:null,assignmentCycle:null,assignmentUnitIndex:0,assignmentCycleIndex:0,assignmentHasTime:false,category:'NORMAL',categoryIndex:0,coordinateSystemIndex:0,showMetadata:false,timeDirty:false,positionDirty:false,captureAtDraft:'',latitudeDraft:'',longitudeDraft:'',accuracyDraft:'',coordinateSystemDraft:'',positionLabel:'未知（照片未提供完整定位）',accuracyLabel:'未知',timeSourceLabel:'未知',showDetails:false,permissions:{}});if(/^MEDIA_ACCESS_/.test(e.reason_code||''))this.setData({url:''});f.error(this,e)},
 toggleDetails(){if(this.data.local||this.data.photo.photo_id)this.setData({showDetails:!this.data.showDetails})},
 input(e){if(!this.data.pendingCommandId&&this.photoContext===this.draftContext())this.applyInput({[e.currentTarget.dataset.field]:e.detail.value})},
 async assignmentUnit(e){
  if(this.hidden||this.data.busy||this.data.pendingCommandId||this.photoContext!==this.draftContext())return
  const unit=this.data.units[Number(e.detail.value)];if(!unit)return
  this.setData({assignmentUnit:unit,assignmentUnitIndex:Number(e.detail.value),error:''})
  return this.refreshAssignmentCycles()
 },
 async refreshAssignmentCycles(){
  if(this.hidden||this.data.busy||this.data.pendingCommandId||this.photoContext!==this.draftContext())return
  const when=captureTime(this.data),unit=this.data.assignmentUnit&&this.data.units.find(row=>row.unit_id===this.data.assignmentUnit.unit_id),generation=f.session.snapshot().generation,sequence=(this.assignmentSequence||0)+1,context=this.photoContext
  this.assignmentSequence=sequence
  const active=()=>!this.hidden&&sequence===this.assignmentSequence&&generation===f.session.snapshot().generation&&context===this.photoContext&&when===captureTime(this.data)
  this.setData({assignmentHasTime:!!when,assignmentCycle:null,assignmentCycleIndex:0,cycles:unit&&when?null:[],error:''});if(this.markDraft())this.scheduleDraft()
  if(!unit||!when)return
  try{advanced(when)}catch(_){return}
  try{const cycles=await assignmentCycles(f.api,unit,f.session.load('bootstrap',{}),active);if(active()){this.setData({cycles,assignmentUnitsError:''});this.rememberDraft()}}catch(error){if(active())f.error(this,error)}
 },
 assignmentCycle(e){if(!this.data.busy&&!this.data.pendingCommandId&&this.photoContext===this.draftContext()){const row=this.data.cycles&&this.data.cycles[Number(e.detail.value)];if(!row)return;if(row.state==='VOIDED'){this.setData({error:'已作废的轮次不能用于照片归档'});return}this.setData({assignmentCycle:row,assignmentCycleIndex:Number(e.detail.value)});this.rememberDraft()}},photoCategory(e){if(!this.data.busy&&!this.data.pendingCommandId&&this.photoContext===this.draftContext()){const row=this.data.photoCategories[Number(e.detail.value)];if(!row)return;this.setData({category:row.code,categoryIndex:Number(e.detail.value)});this.rememberDraft()}},toggleMetadata(){if(!this.data.busy&&!this.data.pendingCommandId)this.setData({showMetadata:!this.data.showMetadata})},metadata(e){if(!this.data.pendingCommandId&&this.photoContext===this.draftContext()){if(e.currentTarget.dataset.field==='captureAtDraft'){this.setData({captureAtDraft:e.detail.value,timeDirty:true});return this.refreshAssignmentCycles()}this.applyInput({[e.currentTarget.dataset.field]:e.detail.value,positionDirty:true})}},coordinateSystem(e){if(!this.data.busy&&!this.data.pendingCommandId&&this.photoContext===this.draftContext()){const row=this.data.coordinateSystems[Number(e.detail.value)];if(!row)return;this.setData({coordinateSystemDraft:row.code,coordinateSystemIndex:Number(e.detail.value),positionDirty:true});this.rememberDraft()}},async preview(){
  if(!this.data.url||this.data.loading)return
  if(this.previewPending&&this.previewPending.generation===f.session.snapshot().generation&&this.previewPending.sequence===this.sequence)return
  const scope=f.session.snapshot(),sequence=this.sequence,url=this.data.url,active=()=>!this.hidden&&scope.generation===f.session.snapshot().generation&&sequence===this.sequence&&url===this.data.url
  const attempt={generation:scope.generation,sequence};this.previewPending=attempt;this.setData({error:''})
  try{
   let path=url
   if(!this.data.local){
    path=await f.files.download(this.data.photo.asset_id,{scope,active})
   }
   if(!active())return
   await new Promise((resolve,reject)=>wx.previewImage({urls:[path],success:resolve,fail:()=>reject(new Error('原图无法打开，请重试'))}))
  }catch(e){if(url===this.data.url)this.photoError(e,scope.generation,sequence)}finally{if(this.previewPending===attempt)this.previewPending=null}
 },
 clearAssignmentUnit(){if(this.hidden||this.data.busy||this.data.loading||this.data.pendingCommandId||this.data.draftConflict||this.photoContext!==this.draftContext())return;this.assignmentSequence=(this.assignmentSequence||0)+1;this.setData({assignmentUnit:null,assignmentCycle:null,assignmentUnitIndex:0,assignmentCycleIndex:0,cycles:[],error:''});this.rememberDraft()},
 clearAssignmentCycle(){if(this.data.assignmentUnit&&!this.data.busy&&!this.data.loading&&!this.data.pendingCommandId&&this.photoContext===this.draftContext()){this.setData({assignmentCycle:null,assignmentCycleIndex:0});this.rememberDraft()}},
 async reviewConflict(){
  if(this.data.busy||this.data.loading||this.photoContext!==this.draftContext()||!this.data.pendingConflict||!this.data.photo.photo_id)return
  const scope=f.session.snapshot(),id=this.id,context=this.draftContext(),pending=this.pendingCommand(),version=this.data.photo.current_version,assignmentVersion=this.data.photo.assignment_version,sequence=(this.sequence||0)+1
  if(!isCorrectionConflict(pending,id)||pending.id!==this.data.pendingCommandId)return
  const active=()=>scope.generation===f.session.snapshot().generation&&context===this.draftContext()&&id===this.id&&sequence===this.sequence
  this.setData({busy:true,error:''})
  try{
   if(await this.reload()!==true||!active())return
   const current=this.pendingCommand(),photo=this.data.photo
   if(!isCorrectionConflict(current,id)||current.id!==pending.id)return
   if(photo.current_version!==version||photo.assignment_version!==assignmentVersion)throw new Error('照片又有更新，请重新核对上方最新信息。')
   if(!this.data.canCorrect)throw new Error('当前照片仅可查看，不能继续更正')
   f.requireAction('photos.correct')
   if(this.data.assignmentUnit)f.requireAction('photos.rearchive')
   if(!Number.isSafeInteger(photo.current_version)||photo.current_version<1||this.data.assignmentUnit&&!Number.isSafeInteger(photo.assignment_version))throw new Error('最新照片版本不完整，请重新读取')
   const draft={photoId:id,local:false,version:photo.current_version,assignmentVersion:photo.assignment_version,values:Object.fromEntries(draftFields.map(key=>[key,this.data[key]]))}
   // 先保存新草稿，最后确认旧失败；任何存储失败都不解除原命令锁。
   f.session.save('draft:photo-detail:'+id,draft)
   const reviewed=f.session.load('photo-reviewed-conflicts:'+id,[])
   f.session.save('photo-reviewed-conflicts:'+id,[...new Set([...(Array.isArray(reviewed)?reviewed:[]),pending.id])])
   this.pendingMutation=null;this.pendingScope=null
   this.setData({pendingCommandId:null,pendingState:'',pendingConflict:false,pendingVersion:null,dirty:true,draftVersion:photo.current_version,draftAssignmentVersion:photo.assignment_version,draftConflict:false,editing:true})
  }catch(e){if(active())f.error(this,e)}finally{if(scope.generation===f.session.snapshot().generation&&context===this.draftContext())this.setData({busy:false})}
 },
 async mutate(path,payload){
  const frozen=f.session.snapshot()
  if(this.pendingMutation){const existing=f.queue.list().find(x=>x.id===this.pendingMutation);if(existing&&existing.state!=='SYNCED')throw new Error('原命令已保存在本机，请到同步页用原命令重试或核对');if(existing){this.pendingMutation=null;this.setData({pendingCommandId:null,pendingState:'',pendingConflict:false});await this.reload();return}}
  const commandId=f.uuid(),draft={photoId:this.id,local:false,version:payload.expected_version,assignmentVersion:this.data.draftAssignmentVersion??this.data.photo.assignment_version,commandId,values:Object.fromEntries(draftFields.map(key=>[key,this.data[key]]))}
  f.session.save('draft:photo-detail:'+this.id,draft)
  this.setData({dirty:true,draftVersion:draft.version,draftAssignmentVersion:draft.assignmentVersion})
  const command=f.queue.add({path,payload,frozen,commandId});this.pendingMutation=command.id;this.pendingScope=frozen
  this.setData({pendingCommandId:command.id,pendingState:f.queue.states[command.state],pendingConflict:false,pendingVersion:payload.expected_version})
  await f.queue.synchronize();if(frozen.generation!==f.session.snapshot().generation)return
  const item=f.queue.list().find(x=>x.id===command.id)
  if(!item||item.state!=='SYNCED'){
   this.setData({pendingState:item?f.queue.states[item.state]:'待核对',pendingConflict:!!isCorrectionConflict(item,this.id)})
   if(isCorrectionConflict(item,this.id)){await this.reload();return}
   throw new Error(item&&item.error||'原命令已保存在本机，请到同步页核对')
  }
  this.clearDraft();this.pendingMutation=null;this.setData({pendingCommandId:null,pendingState:'',pendingConflict:false,pendingVersion:null});await this.reload()
 },
 async correct(){if(this.data.busy||this.data.loading)return;if(this.data.draftConflict||this.photoContext!==this.draftContext()){this.setData({error:'原照片资料已有变化，请先放弃未保存修改并重新读取。'});return}const generation=f.session.snapshot().generation;this.setData({busy:true,error:''});try{if(this.mutationGeneration!==generation)throw new Error('账号或公司已切换，请重新加载照片');if(!this.data.canCorrect)throw new Error('当前照片仅可查看，不能更正');if(!this.data.local&&!this.data.reason.trim())throw new Error('更正须填写原因');if(this.data.local){const item=f.queue.list().find(x=>x.id===this.id.slice(6));if(!item)throw new Error('当前公司没有这条本机照片');if(item.attempted || (item.state!=='LOCAL_ONLY'&&item.state!=='RETRYABLE_ERROR'))throw new Error('原命令已尝试提交，不能改写；请先同步核对原回执，登记后使用版本更正');f.queue.update(item.id,{payload:{...item.payload,note:this.data.note,category_code:this.data.category}});this.clearDraft();await this.reload();return}f.requireAction('photos.correct');if(this.data.assignmentUnit){f.requireAction('photos.rearchive');if(!this.data.units.some(row=>row.unit_id===this.data.assignmentUnit.unit_id))throw new Error('请重新读取归属塘并确认当前选择');const when=captureTime(this.data);if(!when&&this.data.assignmentCycle)throw new Error('请先填写真实拍摄时间后再选择养殖轮次');if(when){advanced(when);if(this.data.assignmentCycle&&(!Array.isArray(this.data.cycles)||!this.data.cycles.some(row=>row.cycle_id===this.data.assignmentCycle.cycle_id&&row.state!=='VOIDED')))throw new Error('原选择轮次当前不可用，请重新选择');if(!Array.isArray(this.data.cycles))throw new Error('养殖轮次尚未读取，请重新选择归属塘后重试')}}await this.mutate('/photos/'+this.id+'/corrections',{expected_version:this.data.dirty?this.data.draftVersion:this.data.photo.current_version,reason:this.data.reason,note:this.data.note,category_code:this.data.category,...metadataCorrection(this.data),...(this.data.assignmentUnit?{expected_assignment_version:this.data.dirty?this.data.draftAssignmentVersion:this.data.photo.assignment_version,unit_id:this.data.assignmentUnit.unit_id,...(this.data.assignmentCycle?{cycle_id:this.data.assignmentCycle.cycle_id}:{})}:{})})}catch(e){if(generation===f.session.snapshot().generation)f.error(this,e)}finally{if(generation===f.session.snapshot().generation)this.setData({busy:false})}},
 async voidPhoto(){if(this.data.busy||this.data.loading)return;if(this.data.draftConflict||this.photoContext!==this.draftContext()){this.setData({error:'原照片资料已有变化，请先放弃未保存修改并重新读取。'});return}const generation=f.session.snapshot().generation;this.setData({busy:true,error:''});try{if(this.mutationGeneration!==generation)throw new Error('账号或公司已切换，请重新加载照片');if(this.data.local)throw new Error('本机原件保留；联网登记后可按版本撤销。');if(!this.data.canVoid)throw new Error('当前照片仅可查看，不能撤销');if(!this.data.reason.trim())throw new Error('撤销须填写原因');f.requireAction('photos.void');await this.mutate('/photos/'+this.id+'/voids',{expected_version:this.data.dirty?this.data.draftVersion:this.data.photo.current_version,reason:this.data.reason})}catch(e){if(generation===f.session.snapshot().generation)f.error(this,e)}finally{if(generation===f.session.snapshot().generation)this.setData({busy:false})}}
})
