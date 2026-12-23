const {displayError,feedQuantitySummary}=require('../../services/labels')
const f = require('../../services/farm')
const drafts=require('../../services/event-drafts')
const {zoneForStation,cycleView}=require('../history/display')
const { TYPES, buildEvent, transferQuantitySummary } = require('../../services/production')
const supplementBatches=require('../../services/supplement-batches')
const { EVENT_PERMISSIONS } = require('../../services/permissions')
const { feedBindings, allItems, readProductionSources } = require('../../services/feed-sources')
const calculations=require('../../services/formulas')
const recordTime=require('../../services/record-time')
const { visibleFields, groupedFields, validateFields } = require('../../services/templates')
const inputDraft=require('../../services/input-draft')
const { compare }=require('../../services/list-view')
Page({
  data: { typeIndex:-1,speciesIndex:-1,batchIndex:-1,templateIndex:-1,alertStageIndex:0,alertStageOptions:[],alertStagesRetired:true,alertStageError:'',alertStageLoading:false,alertStageOffline:false,showReferenceDetails:false, form: { event_type: 'FEED', occurred_at: new Date().toISOString(), measurement_basis: 'REPORTED', count: '', weight_kg: '', note: '', destinations: [], feeds: [], extra_values: {},calculation_corrections:[] }, types: TYPES, bases: [{ code:'REPORTED',name:'现场报数' },{ code:'ESTIMATED',name:'估算' },{ code:'MEASURED',name:'实测' }], unit:null, recordTimeZone:'',recordTimeStationName:'',species:[], units:[], cycles:[],cycleIndex:-1,cycleName:'',batches:[],batchLoading:false,batchError:'',batchRestricted:false, issues:[], feedSourceError:'',feedSourcesRestricted:false,templates:[],selectedTemplate:null,dynamicFields:[],requiredAttachments:0,computedFields:[],calculationSnapshots:[],sourceIntakes:[],sourceContext:{},referenceError:'',referenceLoading:false,referenceVerified:false,templateUnavailable:false, files:[], loading:false,saving:false,nextRecordText:'再记一笔',draftRestored:false,pendingCommandId:null,pendingState:'',pendingQueueState:'',pendingOperationName:'',pendingQuantityText:'',error:'',success:'' },
  onLoad(options) { this.openedAt=new Date().toISOString();this.setData({'form.occurred_at':this.openedAt}); this.requestedCycleId = options.cycle_id; this.requestedEventType=TYPES.some(t=>t.code===options.type)?options.type:''; this.initialForm=JSON.parse(JSON.stringify(this.data.form)); if (options.type) this.setData({'form.event_type':options.type}); this.commandId = f.uuid(); this.recordId = f.uuid(); this.batchId = f.uuid(); this.newCycleId=f.uuid();this.syncSelectionIndexes() },
  async onShow() { this.visible=true; await this.reload() },
  expired(error,scope,current){if(!current||error.status!==401||!f.sessionExpired(error,scope))return false;if(this.data.selectedTemplate&&!this.draftTemplateRef)this.draftTemplateRef={template_id:this.data.selectedTemplate.template_id,version:this.data.selectedTemplate.version};this.referenceSequence=(this.referenceSequence||0)+1;this.templateSequence=(this.templateSequence||0)+1;this.workspace={};this.setData({session:{},permissions:{},unit:null,workspace:{},cycles:[],cycleIndex:-1,cycleName:'',batches:[],batchLoading:false,batchError:'',batchRestricted:false,issues:[],templates:[],selectedTemplate:null,dynamicFields:[],computedFields:[],calculationSnapshots:[],sourceIntakes:[],sourceContext:{state:'RESTRICTED'},units:[],species:[],alertStageOptions:[],alertStageError:'',alertStageLoading:false,types:[],requiredAttachments:0,templateUnavailable:!!this.draftTemplateRef,referenceVerified:false,referenceLoading:false,recordTimeStationName:'',loading:false,saving:false,error:displayError(error)});return true},
  onHide() { this.visible=false;if(this.draftSaver)this.draftSaver.cancel();this.saveDraft() },
  // 点左上角返回只会触发 onUnload，不会先触发 onHide
  onUnload() { this.onHide() },
  // 停下手就存：登录失效时账号先被清掉，等离开页面那一刻已经存不了
  scheduleDraft() { (this.draftSaver||(this.draftSaver=inputDraft.debounce(()=>this.saveDraft(true)))).schedule() },
  draftName(type=this.data.form.event_type) { return drafts.slot(this.data.unit.unit_id,this.entryCycleId,type) },
  // 返回 false 表示没存上（手机存储满等），调用方不能丢掉手上的内容
  saveDraft(quiet=false) {
    const scope=f.session.snapshot(),d=this.data
    // 没读过原草稿前不写，免得空表盖掉它；已提交的那笔在队列里，不再当草稿存
    if(!this.restored||d.pendingCommandId||!d.unit||!scope.organizationId||this.resourceContext!==drafts.contextKey(scope,d.unit))return true
    const templateRef=this.draftTemplateRef||(d.selectedTemplate?{template_id:d.selectedTemplate.template_id,version:d.selectedTemplate.version}:null)
    const row=drafts.filled(d.form,d.files,this.initialForm,this.openedAt)?{form:d.form,files:d.files,openedAt:this.openedAt,cycleId:this.cycleId||null,commandId:this.commandId,recordId:this.recordId,batchId:this.batchId,newCycleId:this.newCycleId,templateRef}:null
    try{this.writeDraft(row);return true}catch(_){if(!quiet)wx.showToast({title:'草稿没存上，请检查手机存储空间',icon:'none'});return false}
  },
  // 先写新位置，再清旧位置（改过作业类型时两处不同）
  writeDraft(row) {
    const name=row?this.draftName():null,old=this.draftSlot
    if(name)f.session.save(name,{...row,savedAt:Date.now()})
    this.draftSlot=name
    if(old&&old!==name)f.session.save(old,null)
  },
  // 清不掉也不要紧：下次按编号对照队列，已提交的不会再当草稿
  dropDraft(name) { if(name)try{f.session.save(name,null)}catch(_){} },
  // 队列读不出来时会抛错，不能当成“没提交过”，否则同一件事会记两笔
  queued(id) { return f.queue.list().find(x=>x.id===id)||null },
  // 读某种作业存着的草稿。编号已在队列里的是提交过的，清掉，不再当草稿。
  storedDraft(type) {
    if(!this.data.unit)return null
    const name=this.draftName(type),row=f.session.load(name,null)
    if(!row||!row.form)return null
    if(this.queued(row.commandId)){this.dropDraft(name);return null}
    return {...row,type,name}
  },
  // 每口塘只在第一次打开时找一次，之后以页面上正在填的为准（拍照回来也会重新读取页面）。
  // 没填完的草稿，和这种作业最近一笔还没同步成功的，哪个更近先显示哪个。后者直接看队列，点过再记一笔也不会漏，免得重复记。
  // 升级前在“我的塘”记的喂料、死鱼没带塘口编号，还没同步的话这里认不出来。
  restoreDraft() {
    if(this.restored||!this.data.types.length)return
    const types=this.requestedEventType?[this.data.form.event_type]:this.data.types.map(x=>x.code)
    const unitId=this.data.unit.unit_id,seen=f.session.load(drafts.seen(unitId),[])
    const waiting=f.queue.list().filter(x=>x.path==='/production/events'&&x.payload.unit_id===unitId&&(x.state==='NEEDS_ATTENTION'?!seen.includes(x.id):x.state!=='SYNCED'))
    const last=types.flatMap(type=>{
      const sent=waiting.filter(x=>x.payload.event_type===type).pop()
      return [this.storedDraft(type),sent&&{type,sent,savedAt:Date.parse(sent.created_at)}]
    }).filter(Boolean).sort((a,b)=>b.savedAt-a.savedAt)[0]
    this.restored=true
    if(!last)return
    if(!last.sent){this.openForm(last.type,last);return}
    this.setData({'form.event_type':last.type});this.showPending(last.sent)
  },
  // 被服务端拒收的（需要核对）不会自己变好，同步页也重试不了、删不掉：看过并点了再记一笔，就不再每次挡在前面
  passRejected() {
    if(this.data.pendingQueueState!=='NEEDS_ATTENTION')return
    try{
      const name=drafts.seen(this.data.unit.unit_id)
      f.session.save(name,[...new Set([...f.session.load(name,[]),this.data.pendingCommandId])])
    }catch(_){/* 没记下来，下次打开会再显示一次 */}
  },
  // 换成另一张表：有草稿就接着填，没有就是空表
  openForm(type,draft=null) {
    const row=draft||{commandId:f.uuid(),recordId:f.uuid(),batchId:f.uuid(),newCycleId:f.uuid(),openedAt:new Date().toISOString()}
    for(const key of ['commandId','recordId','batchId','newCycleId','openedAt'])this[key]=row[key]
    this.draftSlot=draft?draft.name:null;this.draftTemplateRef=row.templateRef||null
    // 草稿记着自己那一轮；空表不沿用上一张旧草稿的轮次
    this.cycleId=row.cycleId||(this.data.draftRestored?this.entryCycleId:this.cycleId)
    this.setData({showReferenceDetails:false,form:{...JSON.parse(JSON.stringify(this.initialForm)),event_type:type,occurred_at:row.openedAt,...row.form},files:row.files||[],draftRestored:!!draft,pendingCommandId:null,pendingState:'',pendingQueueState:'',pendingOperationName:'',pendingQuantityText:'',selectedTemplate:null,templateUnavailable:false,error:'',success:'',...this.referenceInvalidation()})
  },
  async reload() {
    if(!f.requireCompany(this))return
    const sequence=(this.reloadSequence||0)+1;this.reloadSequence=sequence
    const allowed=TYPES.filter(t=>f.permissions()[EVENT_PERMISSIONS[t.code]]);this.setData({types:allowed});
    if(!allowed.some(t=>t.code===this.data.form.event_type)&&allowed.length){
      // 填到一半这种作业的权限没了：内容留在原类型的草稿里，不带进别的作业
      if(this.restored&&!this.data.pendingCommandId&&this.saveDraft()){this.openForm(allowed[0].code);this.restored=false}
      else this.setData({'form.event_type':allowed[0].code})
    }
    // 去选塘再回来，要重新找一次草稿：可能已经在新打开的那页接着填过
    const unit=f.selectedUnit();if(!unit){if(this.saveDraft())this.restored=false;f.route('/pages/daily/context/index');return}
    const scope=f.session.snapshot();if(this.submitGeneration!==undefined&&this.submitGeneration!==scope.generation)this.setData({saving:false});const key=drafts.contextKey(scope,unit)
    const active=()=>this.reloadSequence===sequence&&this.resourceContext===key&&f.session.snapshot().generation===scope.generation
    if(this.resourceContext!==key){const first=!this.resourceContext;this.resourceContext=key;this.referenceSequence=(this.referenceSequence||0)+1;this.draftTemplateRef=null;this.restored=false;this.draftSlot=null;this.openedAt=new Date().toISOString();this.workspace=null;this.cycleId=first?this.requestedCycleId:null;this.entryCycleId=this.cycleId;this.templateSequence=(this.templateSequence||0)+1;this.commandId=f.uuid();this.recordId=f.uuid();this.batchId=f.uuid();this.newCycleId=f.uuid();const type=this.data.form.event_type;this.setData({showReferenceDetails:false,draftRestored:false,form:{...JSON.parse(JSON.stringify(this.initialForm)),event_type:type,occurred_at:this.openedAt},files:[],workspace:{},cycles:[],cycleIndex:-1,cycleName:'',batches:[],batchLoading:false,batchError:'',batchRestricted:false,issues:[],templates:[],computedFields:[],calculationSnapshots:[],sourceIntakes:[],sourceContext:{},referenceError:'',referenceLoading:false,referenceVerified:false,templateUnavailable:false,selectedTemplate:null,dynamicFields:[],requiredAttachments:0,pendingCommandId:null,pendingState:'',pendingQueueState:'',pendingOperationName:'',pendingQuantityText:''})}
    const directory=f.session.load('directory',{units:[]}),boot=f.session.load('bootstrap',{}),permissions=f.permissions()
    this.alertStandards=[];this.alertSpecies=[];this.setData({alertStageOptions:[],alertStageError:'',alertStageLoading:false});const stageTask=unit.unit_type==='POND'&&(permissions['production.stock']||permissions['production.supplement'])?this.loadAlertStandards(active):Promise.resolve()
    this.setData({recordTimeZone:unit.business_timezone||zoneForStation(unit.station_id,boot),recordTimeStationName:unit.station_name||([...(boot.stations||[]),...(directory.stations||[])].find(x=>x.station_id===unit.station_id)||{}).name||'',unit,units:(Array.isArray(boot.units)?boot.units:directory.units||[]).filter(x=>x.station_id===unit.station_id&&x.unit_id!==unit.unit_id).sort((a,b)=>compare(a.name,b.name)),species:permissions['species.read']?boot.species||[]:[],loading:true,error:''})
    try{
      this.restoreDraft()
      // 同一笔在别处已提交，或回来时同步状态变了，都按队列里的显示
      const sent=this.queued(this.data.pendingCommandId||this.commandId);if(sent)this.showPending(sent)
    }catch(e){f.error(this,e);this.setData({loading:true});return} // 本机队列读不出来：停在读取中不让提交，原草稿和编号都不动
    this.syncSelectionIndexes()
    const feedTask=permissions['production.feed']?this.loadFeedSources(unit,boot,scope,sequence,key,active):Promise.resolve();if(!permissions['production.feed'])this.setData({issues:[],feedSourceError:'',feedSourcesRestricted:false})
    try {
      const [w,s,t]=await Promise.all([permissions['production.read']?f.api.get('/units/'+unit.unit_id+'/workspace'):{source_context:{state:'RESTRICTED'}},permissions['species.read']?f.api.get('/species'):{items:boot.species||[]},permissions['templates.read']?allItems(f.api,'/templates'):[]])
      if(!active())return
      f.session.save('workspace:'+unit.unit_id,w);this.workspace=w;this.setData({workspace:w,sourceIntakes:w.source_intakes||[],sourceContext:w.source_context||{}});this.cycleId=this.cycleId||(w.current_cycle&&w.current_cycle.cycle_id);this.updateCycleChoices(w)
      const templates=t.filter(x=>x.status==='ACTIVE'&&x.current_version>0);await this.useTemplateCatalog(templates,active)
      if(!active())return
      this.setData({dynamicFields:groupedFields(this.data.selectedTemplate,calculations.manualFields(visibleFields(this.data.selectedTemplate,this.data.form.event_type))),computedFields:calculations.computedFields(visibleFields(this.data.selectedTemplate,this.data.form.event_type))})
      if(permissions['templates.read'])f.session.save('templates:v1',templates);this.setData({species:permissions['species.read']?f.items(s):this.alertSpecies||[],batches:supplementBatches.choices([],unit,w.source_batches||[])});this.filterAlertStages();if(this.data.form.event_type==='SUPPLEMENT')await this.loadSupplementBatches(w,active);await this.refreshReference(active)
    } catch(e) {
      if(this.expired(e,scope,this.reloadSequence===sequence&&this.resourceContext===key))return
      if(!active())return
      const w=e.reason_code==='NETWORK_ERROR'&&permissions['production.read']?f.session.load('workspace:'+unit.unit_id,{}):{};this.workspace=w;this.setData({workspace:w,sourceIntakes:w.source_intakes||[],sourceContext:w.source_context||{}});this.cycleId=this.cycleId||(w.current_cycle&&w.current_cycle.cycle_id);this.updateCycleChoices(w)
      if(e.reason_code==='NETWORK_ERROR'){const templates=permissions['templates.read']?f.session.load('templates:v1',[]):[];this.setData({batches:supplementBatches.choices([],unit,w.source_batches||[]),templates});try{await this.useTemplateCatalog(templates,active)}catch(templateError){if(active())f.error(this,templateError)}if(this.data.form.event_type==='SUPPLEMENT')await this.loadSupplementBatches(w,active)}
      else if(e.status===403||e.status===404){
        this.feedResourceDenied=sequence
        if(this.data.selectedTemplate&&!this.draftTemplateRef)this.draftTemplateRef={template_id:this.data.selectedTemplate.template_id,version:this.data.selectedTemplate.version}
        this.referenceSequence=(this.referenceSequence||0)+1;this.templateSequence=(this.templateSequence||0)+1
        this.setData({batches:[],batchRestricted:true,batchLoading:false,batchError:'',issues:[],templates:[],selectedTemplate:null,dynamicFields:[],computedFields:[],calculationSnapshots:[],sourceIntakes:[],sourceContext:{state:'RESTRICTED'},units:[],species:[],types:[],permissions:f.permissions(),requiredAttachments:0,templateUnavailable:!!this.draftTemplateRef,referenceLoading:false})
      }
      if(active()){this.setData({referenceError:e.reason_code==='NETWORK_ERROR'?'离线时保留原输入与校正草稿，联网后按原模板版本计算。':displayError(e),referenceVerified:false});f.error(this,e)}
    } finally {await Promise.all([stageTask,feedTask]);if(active()){this.syncSelectionIndexes();this.setData({loading:false})}}
  },
  updateCycleChoices(workspace){
    const boot=f.session.load('bootstrap',{}),directory=f.session.load('directory',{}),seen=new Set(),unit=this.data.unit,zone=unit.business_timezone||this.data.recordTimeZone
    const timeContext=unit.station_id&&zone?{...boot,business_timezones:{...(boot.business_timezones||{}),[unit.station_id]:zone}}:boot
    const rows=[...(workspace.cycles||[]),...(workspace.current_cycle?[workspace.current_cycle]:[])].filter(row=>row&&row.cycle_id&&row.state!=='VOIDED'&&!seen.has(row.cycle_id)&&seen.add(row.cycle_id)).map(row=>{const value=cycleView({...row,station_id:row.station_id||unit.station_id},timeContext,directory);return {...row,label:[value.opened_time_text,value.state_text].filter(Boolean).join(' · ')}})
    const index=rows.findIndex(row=>row.cycle_id===this.cycleId)
    this.setData({cycles:rows,cycleIndex:index,cycleName:index>=0?rows[index].label:this.cycleId?'原轮次暂不可选':''})
  },
  cycle(event){
    if(this.data.loading||this.data.saving||this.data.pendingCommandId||!f.permissions()['production.supplement'])return
    const index=Number(event.detail.value),row=Number.isInteger(index)&&index>=0?this.data.cycles[index]:null
    if(!row)return
    this.cycleId=row.cycle_id;this.setData({cycleIndex:index,cycleName:row.label});this.invalidateReference(true,true)
  },
  async loadSupplementBatches(workspace=this.workspace||{},guard=()=>true){
    const sequence=(this.batchSequence||0)+1;this.batchSequence=sequence
    const scope=f.session.snapshot(),context=this.resourceContext,unit=this.data.unit
    const active=()=>sequence===this.batchSequence&&this.resourceContext===context&&scope.generation===f.session.snapshot().generation&&this.data.form.event_type==='SUPPLEMENT'&&guard()
    if(!unit||!f.permissions()['production.supplement']){this.setData({cycles:[],cycleIndex:-1,cycleName:'',batches:[],batchLoading:false,batchError:'当前账号未开放补苗权限，请联系公司负责人。',batchRestricted:true});return}
    const key='supplement-options:'+unit.unit_id,latestRead=supplementBatches.beginRead(scope,unit.unit_id)
    this.setData({batches:[],batchLoading:true,batchError:'',batchRestricted:false})
    try{
      const value=await supplementBatches.readOptions(f.api,unit.unit_id),rows=supplementBatches.choices(value.items,unit)
      if(!active()||!latestRead())return
      f.session.save(key,value);f.session.save(key+':blocked',false);this.cycleId=this.cycleId||(value.cycles.find(row=>row.state==='OPEN')||{}).cycle_id;this.updateCycleChoices(value);this.setData({batches:rows,batchRestricted:false});this.updateBatchLabel();this.filterAlertStages()
    }catch(error){
      const denied=[403,404].includes(error.status)||error.reason_code==='CURSOR_INVALID',now=f.session.snapshot()
      if(denied&&scope.generation===now.generation&&scope.userId===now.userId&&scope.organizationId===now.organizationId&&latestRead()){f.session.save(key,null);f.session.save(key+':blocked',true)}
      if(this.expired(error,scope,this.resourceContext===context&&sequence===this.batchSequence)||!active()||!latestRead())return
      const blocked=denied||f.session.load(key+':blocked',false),cached=error.reason_code==='NETWORK_ERROR'&&!blocked?f.session.load(key,null):null
      const rows=error.reason_code==='NETWORK_ERROR'&&!blocked&&cached?supplementBatches.choices(cached.items,unit):[]
      if(cached){this.cycleId=this.cycleId||(cached.cycles.find(row=>row.state==='OPEN')||{}).cycle_id;this.updateCycleChoices(cached)}
      this.setData({batches:rows,batchRestricted:blocked,batchError:blocked?'原批次目录权限已变化，请联网重新读取。':error.reason_code==='NETWORK_ERROR'?'离线，使用本机保存的原批次目录。':displayError(error)});this.updateBatchLabel();this.filterAlertStages()
    }finally{if(active()){this.setData({batchLoading:false});this.syncSelectionIndexes()}}
  },
  updateBatchLabel(){const selected=this.data.batches.find(row=>row.batch_id===this.data.form.batch_id);if(selected)this.setData({'form.batch_name':selected.label})},
  retrySupplementBatches(){if(!this.data.saving&&!this.data.pendingCommandId&&!this.data.loading)return this.loadSupplementBatches()},
  feedChoices(unit,boot){return f.feedSources.productionForUnit(unit.unit_id).map(row=>{const view=recordTime.inspect(row.occurred_at,unit.business_timezone||zoneForStation(unit.station_id,boot));return {...row,label:f.labels.feedLabel(row,boot)+(row.occurred_at&&view.canPick?' / '+view.date+' '+view.time:'')+(row.pending?' · 本机待同步':'')}})},
  async loadFeedSources(unit,boot,scope,sequence,key,active){
    const read=f.feedSources.beginRead();this.setData({issues:[],feedSourceError:'',feedSourcesRestricted:f.feedSources.productionBlocked(unit.unit_id)})
    try{const rows=await readProductionSources(f.api,unit.unit_id);if(!active()||this.feedResourceDenied===sequence||!f.permissions()['production.feed'])return;f.feedSources.saveProduction(unit.unit_id,rows,read);const blocked=f.feedSources.productionBlocked(unit.unit_id);this.setData({issues:this.feedChoices(unit,boot),feedSourcesRestricted:blocked,feedSourceError:blocked?'原投喂来源目录已变化，请重新读取。':''})}
    catch(error){const denied=[403,404].includes(error.status)||error.reason_code==='CURSOR_INVALID',now=f.session.snapshot();if(denied&&scope.generation===now.generation&&scope.userId===now.userId&&scope.organizationId===now.organizationId)f.feedSources.saveProduction(unit.unit_id,[],read,true);if(this.expired(error,scope,this.reloadSequence===sequence&&this.resourceContext===key)||!active()||this.feedResourceDenied===sequence)return;this.setData({issues:error.reason_code==='NETWORK_ERROR'?this.feedChoices(unit,boot):[],feedSourcesRestricted:denied||f.feedSources.productionBlocked(unit.unit_id),feedSourceError:denied?'原投喂来源目录已变化，请重新读取。':error.reason_code==='NETWORK_ERROR'?'离线，使用本塘已保存的投喂来源。':displayError(error)})}
  },
  // 旧版鱼种阶段预警标准已随旧预警停用：不再请求停用接口，阶段字段隐藏；没有品种查看权限时用工作台资料里的品种。
  async loadAlertStandards(active){if(!active())return;const boot=f.session.load('bootstrap',{});this.alertStandards=[];this.alertSpecies=(boot.species||[]).filter(row=>row&&row.species_id&&row.status!=='INACTIVE');this.setData({alertStagesRetired:true,alertStageError:'',alertStageOffline:false,alertStageLoading:false});if(!f.permissions()['species.read'])this.setData({species:this.alertSpecies});this.filterAlertStages()},
  filterAlertStages(){const batch=this.data.batches.find(row=>row.batch_id===this.data.form.batch_id),speciesId=this.data.form.event_type==='SUPPLEMENT'?(batch&&batch.species_id):this.data.form.species_id;const options=(this.alertStandards||[]).filter(row=>row.species_id===speciesId);this.setData({alertStageOptions:options,alertStageIndex:Math.max(0,options.findIndex(row=>row.standard_id===this.data.form.alert_standard_id))});const selected=(this.alertStandards||[]).find(row=>row.standard_id===this.data.form.alert_standard_id);if(selected)this.setData({'form.alert_stage_name':selected.stage_name});this.syncSelectionIndexes()},
  clearAlertStage(){if(!this.data.saving&&!this.data.pendingCommandId)this.setData({'form.alert_standard_id':null,'form.alert_stage_name':''})},
  alertStage(event){if(this.data.saving||this.data.pendingCommandId)return;const row=this.data.alertStageOptions[Number(event.detail.value)];if(row)this.setData({'form.alert_standard_id':row.standard_id,'form.alert_stage_name':row.stage_name,alertStageIndex:Number(event.detail.value)})},
  async useTemplateCatalog(templates,active=()=>true){this.setData({templates});const ref=this.draftTemplateRef;if(ref){const original=templates.find(template=>template.template_id===ref.template_id);if(!original){this.setData({templateUnavailable:true,selectedTemplate:null,dynamicFields:[],computedFields:[]});throw new Error('原草稿模板不可用，草稿已保留；请核对原模板，不能自动换到其他模板')}if(!this.data.selectedTemplate||this.data.selectedTemplate.template_id!==ref.template_id||this.data.selectedTemplate.version!==ref.version)await this.loadTemplate(original,active,ref.version);return}if(this.data.selectedTemplate&&!templates.some(template=>template.template_id===this.data.selectedTemplate.template_id)){this.setData({templateUnavailable:true});throw new Error('当前模板已不可用，请明确选择新模板后再提交')}if(templates.length&&!this.data.selectedTemplate)await this.loadTemplate(templates[0],active)},
  async template(e){this.draftTemplateRef=null;this.invalidateReference(true,true);const context=this.resourceContext,generation=f.session.snapshot().generation;try{await this.loadTemplate(this.data.templates[Number(e.detail.value)],()=>this.resourceContext===context&&f.session.snapshot().generation===generation)}catch(e){if(this.resourceContext===context&&f.session.snapshot().generation===generation)f.error(this,e)}},
  async loadTemplate(template,active=()=>true,version=null){
    const sequence=(this.templateSequence||0)+1;this.templateSequence=sequence
    const scope=f.session.snapshot(),context=this.resourceContext,current=()=>active()&&sequence===this.templateSequence
    this.setData({templateUnavailable:true})
    let versions
    try{versions=await allItems(f.api,'/templates/'+template.template_id+'/versions');if(!current())return;f.session.save('template-versions:'+template.template_id,versions)}catch(e){if(this.expired(e,scope,sequence===this.templateSequence&&context===this.resourceContext))return;if(!current())return;if(e.reason_code!=='NETWORK_ERROR')throw e;versions=f.session.load('template-versions:'+template.template_id,[])}
    if(!current())return
    const selected=versions.find(x=>x.template_id===template.template_id&&x.version===(version||template.current_version));if(!selected)throw new Error('模板当前版本不可用，请联系管理人员')
    this.setData({templateUnavailable:false,selectedTemplate:{...selected,name:template.name},dynamicFields:groupedFields(selected,calculations.manualFields(visibleFields(selected,this.data.form.event_type))),computedFields:calculations.computedFields(visibleFields(selected,this.data.form.event_type)),requiredAttachments:selected.required_attachments||0});this.syncSelectionIndexes()
  },
  syncSelectionIndexes(){const d=this.data;this.setData({typeIndex:d.types.findIndex(row=>row.code===d.form.event_type),speciesIndex:d.form.species_id?d.species.findIndex(row=>row.species_id===d.form.species_id):-1,batchIndex:d.form.batch_id?d.batches.findIndex(row=>row.batch_id===d.form.batch_id):-1,templateIndex:d.selectedTemplate?d.templates.findIndex(row=>row.template_id===d.selectedTemplate.template_id):-1})},
  recordTimeChange(e){if(this.data.saving||this.data.pendingCommandId||this.data.loading||e.detail.value===this.data.form.occurred_at)return;this.input({currentTarget:{dataset:{field:'occurred_at'}},detail:{value:e.detail.value}})},
  // 每键只发一次 setData：值 + 尚未失效的参考字段 + 尚未清掉的成功提示；已是目标状态的字段不再重复渲染
  input(e){const field=e.currentTarget.dataset.field,clear=field==='occurred_at';inputDraft.setChanged(this,{['form.'+field]:e.detail.value,...this.referenceInvalidation(clear,clear),success:''});this.scheduleDraft()},
  async type(e){if(this.data.saving||this.data.pendingCommandId||this.data.loading)return;const item=this.data.types[Number(e.detail.value)];if(!item)return
    // 刚收到 403 时本机草稿也读不到，先重新读取，免得盖掉那种作业原来的草稿
    if(!f.permissions()[EVENT_PERMISSIONS[item.code]])return this.reload()
    const eventType=item.code,other=eventType!==this.data.form.event_type&&this.storedDraft(eventType)
    // 编号相同的是这张表自己换类型前的旧存档，不是另一张
    if(other&&other.commandId!==this.commandId){if(!this.saveDraft())return;this.openForm(eventType,other);return this.reload()}
    this.batchSequence=(this.batchSequence||0)+1;this.setData({'form.event_type':eventType,'form.alert_standard_id':null,'form.alert_stage_name':'',success:'',error:'',dynamicFields:groupedFields(this.data.selectedTemplate,calculations.manualFields(visibleFields(this.data.selectedTemplate,eventType))),computedFields:calculations.computedFields(visibleFields(this.data.selectedTemplate,eventType))});this.filterAlertStages();this.invalidateReference(true,true);if(eventType==='SUPPLEMENT')await this.loadSupplementBatches()},
  basis(e){this.setData({'form.measurement_basis':this.data.bases[Number(e.detail.value)].code})},
  species(e){const item=this.data.species[Number(e.detail.value)];if(!item)return;this.setData({'form.species_id':item.species_id,'form.species_name':item.name,'form.alert_standard_id':null,'form.alert_stage_name':''});this.filterAlertStages()},
  batch(e){if(this.data.loading||this.data.batchLoading||this.data.saving||this.data.pendingCommandId||this.data.batchRestricted)return;const index=Number(e.detail.value),item=Number.isInteger(index)&&index>=0?this.data.batches[index]:null;if(!item)return;this.setData({'form.batch_id':item.batch_id,'form.batch_name':item.label});this.setData({'form.alert_standard_id':null,'form.alert_stage_name':''});this.filterAlertStages();this.invalidateReference(true,true)},
  target(e){const unit=this.data.units[Number(e.detail.value)];if(!unit||this.data.saving||this.data.pendingCommandId)return;const targets=this.data.form.destinations;if(targets.some(row=>row.unit_id===unit.unit_id)){this.setData({error:'这口塘已添加，请直接填写该塘的尾数或重量'});return}this.setData({'form.destinations':targets.concat({unit_id:unit.unit_id,name:unit.name,count:'',weight_kg:''}),error:''})},
  // 保存中照常记下所填数量（不吞字），submit 自己拦重复提交；已保存待同步（pendingCommandId）仍只读
  targetQuantity(e){const {index,field}=e.currentTarget.dataset;if(!this.data.form.destinations[index]||this.data.pendingCommandId)return;this.setData({['form.destinations['+index+'].'+(field==='weight_kg'?'weight_kg':'count')]:e.detail.value});this.scheduleDraft()},
  removeTarget(e){this.setData({'form.destinations':this.data.form.destinations.filter((_,i)=>i!==Number(e.currentTarget.dataset.index))})},
  feed(e){if(this.data.loading||this.data.saving||this.data.pendingCommandId||this.data.feedSourcesRestricted||!f.permissions()['production.feed'])return;const scope=f.session.snapshot();if(this.resourceContext&&this.resourceContext!==drafts.contextKey(scope,this.data.unit))return;const item=this.data.issues[Number(e.detail.value)];if(!item)return;this.setData({'form.feeds':this.data.form.feeds.concat({issue_line_id:item.issue_line_id,source_binding_revision_id:item.source_binding_revision_id,lot_id:item.lot_id,allocation_id:item.allocation_id||null,allocation_revision_id:item.allocation_revision_id||null,source_ref:item.source_ref,allocation_ref:item.allocation_ref,name:item.label||item.lot_number||item.issue_line_id,quantity_kg:''})})},
  feedQuantity(e){this.setData({['form.feeds['+e.currentTarget.dataset.index+'].quantity_kg']:e.detail.value});this.scheduleDraft()},
  removeFeed(e){this.setData({'form.feeds':this.data.form.feeds.filter((_,i)=>i!==Number(e.currentTarget.dataset.index))})},
  extra(e){inputDraft.setChanged(this,{['form.extra_values.'+e.currentTarget.dataset.key]:e.detail.value,...this.referenceInvalidation()});this.scheduleDraft()},
  invalidateReference(clearCorrections=false,clearSources=false){this.setData(this.referenceInvalidation(clearCorrections,clearSources))},
  referenceInvalidation(clearCorrections=false,clearSources=false){this.referenceSequence=(this.referenceSequence||0)+1;const change={calculationSnapshots:[],referenceError:'',referenceLoading:false,referenceVerified:false};if(clearCorrections)change['form.calculation_corrections']=[];if(clearSources){change.sourceIntakes=[];change.sourceContext={state:'PENDING'}}return change},
  toggleReferenceDetails(){this.setData({showReferenceDetails:!this.data.showReferenceDetails})},
  referenceKey(){return calculations.contextKey(f.session.snapshot(),this.resourceContext,this.data.selectedTemplate,this.data.form,this.cycleId)},
  async refreshReference(guard=()=>true){if(!f.permissions()['production.read']){this.setData({sourceIntakes:[],sourceContext:{state:'RESTRICTED'},calculationSnapshots:[],referenceLoading:false,referenceVerified:false,referenceError:'当前账号无生产历史读取权限；来源与参考预览不展示，本次实际作业仍按授权保存。'});return}if(typeof guard!=='function')guard=()=>true;const sequence=(this.referenceSequence||0)+1;this.referenceSequence=sequence;const scope=f.session.snapshot(),context=this.resourceContext,key=this.referenceKey(),current=()=>sequence===this.referenceSequence&&key===this.referenceKey()&&guard();this.setData({referenceLoading:true,referenceError:'',referenceVerified:false});try{const template=this.data.selectedTemplate,form=this.data.form;let result;if(template){const body=calculations.previewBody(template,form,this.data.unit,this.cycleId);result=await f.api.post('/templates/'+template.template_id+'/calculate',body)}else{const occurredAt=recordTime.advanced(form.occurred_at);result=await f.api.get('/units/'+this.data.unit.unit_id+'/source-intakes'+f.query({occurred_at:occurredAt,cycle_id:this.cycleId||''}))}if(!current())return;this.setData({sourceIntakes:result.source_intakes||[],sourceContext:result.source_context||{},calculationSnapshots:calculations.rows(result,form.calculation_corrections),referenceVerified:true})}catch(e){if(this.expired(e,scope,sequence===this.referenceSequence&&context===this.resourceContext))return;if(current())this.setData({referenceError:e.reason_code==='NETWORK_ERROR'?'离线：输入及校正草稿已保留，联网后按原模板版本计算。':displayError(e),calculationSnapshots:[]})}finally{if(current())this.setData({referenceLoading:false})}},
  referenceCorrection(e){const index=Number(e.currentTarget.dataset.index),row=this.data.calculationSnapshots[index],field=e.currentTarget.dataset.field;if(!row||!row.canCorrect)return;this.referenceSequence=(this.referenceSequence||0)+1;this.setData({'form.calculation_corrections':calculations.changeCorrection(this.data.form.calculation_corrections,row,field,e.detail.value),['calculationSnapshots['+index+'].'+(field==='reason'?'correctionReasonDraft':'correctedDraft')]:e.detail.value,referenceVerified:false,referenceLoading:false});this.scheduleDraft()},
  clearReferenceCorrection(e){const index=Number(e.currentTarget.dataset.index),row=this.data.calculationSnapshots[index];if(!row)return;this.referenceSequence=(this.referenceSequence||0)+1;this.setData({'form.calculation_corrections':calculations.removeCorrection(this.data.form.calculation_corrections,row),['calculationSnapshots['+index+'].correctedDraft']:'',['calculationSnapshots['+index+'].correctionReasonDraft']:'',referenceVerified:false,referenceLoading:false})},
  draftReferenceCorrection(e){const index=Number(e.currentTarget.dataset.index),drafts=(this.data.form.calculation_corrections||[]).map(value=>({...value}));if(!drafts[index])return;drafts[index][e.currentTarget.dataset.field]=e.detail.value;this.referenceSequence=(this.referenceSequence||0)+1;this.setData({'form.calculation_corrections':drafts,referenceVerified:false,referenceLoading:false});this.scheduleDraft()},
  clearDraftReference(e){const index=Number(e.currentTarget.dataset.index);this.referenceSequence=(this.referenceSequence||0)+1;this.setData({'form.calculation_corrections':(this.data.form.calculation_corrections||[]).filter((_,i)=>i!==index),referenceVerified:false,referenceLoading:false})},
  async attach(){const commandId=this.commandId;try{const files=await f.files.capture();if(this.commandId!==commandId||this.data.pendingCommandId)throw Error('照片没有加上：原来那张表已经提交或换成了别的作业，请核对。');this.setData({files:this.data.files.concat(files)});this.saveDraft()}catch(e){if(!String(e.errMsg||'').includes('cancel'))f.error(this,e)}},
  nextEventType(){return this.requestedEventType&&this.data.types.some(t=>t.code===this.requestedEventType)&&f.permissions()[EVENT_PERMISSIONS[this.requestedEventType]]?this.requestedEventType:this.data.form.event_type},
  showPending(item){const p=item.payload||{},parts=[];if(p.count!==null&&p.count!==undefined)parts.push('本次数量 '+p.count);if(p.weight_kg!==null&&p.weight_kg!==undefined)parts.push('人工重量 '+p.weight_kg+' 公斤');if(p.event_type==='TRANSFER')parts.push(transferQuantitySummary(p));const fed=feedQuantitySummary(p);if(fed)parts.push('实际投喂 '+fed);const result=item.result||{},success=item.state==='SYNCED'?((result.discrepancies||[]).length?'已记录，有账实差异':result.review_status==='EXEMPT'?'已记录，免复核':result.review_status==='VERIFIED'?'已记录，已复核':'已记录，待事后复核'):'';this.setData({pendingCommandId:item.id,pendingState:f.queue.states[item.state],pendingQueueState:item.state,nextRecordText:this.nextEventType()!==p.event_type?'另记'+((TYPES.find(x=>x.code===this.nextEventType())||{}).name||'作业'):'再记一笔',pendingOperationName:(TYPES.find(x=>x.code===p.event_type)||{}).name||'本次作业',pendingQuantityText:parts.join('；'),success})},
  async submit(){
    if(this.data.saving)return
    if(this.data.pendingCommandId){this.setData({error:'这一笔已经保存。请先查看同步结果；另一件实际发生的作业请点击再记一笔。'});return}
    this.setData({saving:true,error:'',success:''})
    const submittingScope=f.session.snapshot(),submittingContext=this.resourceContext;this.submitGeneration=submittingScope.generation
    try {
      if(!this.data.types.some(type=>type.code===this.data.form.event_type))throw new Error('当前作业资料或权限不可用，草稿已保留；请重新读取后再提交')
      if(this.data.templateUnavailable)throw new Error('原模板或版本尚未就绪，草稿已保留，不能替换模板提交')
      f.requireAction(EVENT_PERMISSIONS[this.data.form.event_type]);if(this.data.form.event_type==='FEED'&&(this.data.feedSourcesRestricted||f.feedSources.productionBlocked(this.data.unit.unit_id)))throw Error('本塘投喂来源权限已变化，请重新读取后再记录；原作业已保留。')
      if(this.data.form.event_type==='SUPPLEMENT'){if(this.data.batchRestricted||this.data.batchLoading)throw Error('原批次目录尚未就绪，请重新读取；原作业已保留。');if(!this.data.batches.some(row=>row.batch_id===this.data.form.batch_id))throw Error('请选择当前可用的原批次；原输入已保留。');if(!this.data.cycles.some(row=>row.cycle_id===this.cycleId))throw Error('请选择当前塘口的有效养殖轮次；原输入已保留。')}
      this.data.form.calculation_corrections=calculations.corrections(this.data.form.calculation_corrections)
      this.data.form.extra_values=validateFields(this.data.dynamicFields,this.data.form.extra_values)
      if(this.data.files.length<this.data.requiredAttachments)throw new Error('当前模板要求至少'+this.data.requiredAttachments+'个附件，请先拍照或添加文件')
      const existing=f.session.load('local-cycle:'+this.data.unit.unit_id,null)
      const cycleId=this.data.form.event_type==='STOCK'?(this.cycleId||this.newCycleId):(this.cycleId||(existing&&existing.cycle_id))
      const payload=buildEvent(this.data.form,{unit:this.data.unit,units:this.data.units,cycleId,recordId:this.recordId,batchId:this.batchId},this.commandId)
      if(this.data.selectedTemplate)payload.template_ref={template_id:this.data.selectedTemplate.template_id,version:this.data.selectedTemplate.version}
      const item=f.queue.add({path:'/production/events',payload,sourceBindings:this.data.form.event_type==='FEED'?feedBindings(this.data.form.feeds):[],requiredAttachments:this.data.requiredAttachments>0,files:this.data.files,commandId:this.commandId,dependencies:existing&&existing.command_id&&f.queue.list().some(x=>x.id===existing.command_id&&x.state!=='SYNCED')?[existing.command_id]:[]})
      if(this.data.form.event_type==='STOCK')f.session.save('local-cycle:'+this.data.unit.unit_id,{cycle_id:cycleId,batch_id:payload.batch_id,command_id:item.id})
      this.showPending(item);this.dropDraft(this.draftSlot)
      this.revealSubmitResult('#work-receipt',submittingScope,submittingContext)
      this.setData({files:[],success:'已保存在本机；正在尝试同步。每次真实作业分别记录。'})
      await f.queue.synchronize();if(f.session.snapshot().generation!==submittingScope.generation||this.resourceContext!==submittingContext)return;const saved=f.queue.list().find(x=>x.id===item.id)
      this.showPending(saved)
    }catch(e){
      if(f.session.snapshot().generation===submittingScope.generation&&this.resourceContext===submittingContext){
        f.error(this,e)
        this.revealSubmitResult('#work-error',submittingScope,submittingContext)
      }
    }finally{if(f.session.snapshot().generation===submittingScope.generation&&this.resourceContext===submittingContext)this.setData({saving:false})}
  },
  revealSubmitResult(selector,scope,context){
    if(typeof wx.pageScrollTo!=='function')return
    this.setData({},()=>{
      if(this.visible&&f.session.snapshot().generation===scope.generation&&this.resourceContext===context)wx.pageScrollTo({selector,duration:180})
    })
  },
  async nextRecord(){if(this.data.saving)return;const type=this.nextEventType();if(!f.permissions()[EVENT_PERMISSIONS[type]])return this.reload();this.passRejected();this.openForm(type,this.storedDraft(type));await this.reload()},
  discardDraft(){
    if(this.data.saving||this.data.loading||this.data.pendingCommandId)return
    const commandId=this.commandId
    wx.showModal({title:'清空重填',content:'这张表里已填的内容和照片会清掉，不能恢复。',confirmText:'清空',cancelText:'不清空',success:result=>{
      if(!result.confirm||this.commandId!==commandId||this.data.saving||this.data.pendingCommandId)return
      this.dropDraft(this.draftSlot);this.openForm(this.data.form.event_type);return this.reload()
    }})
  },
  sync(){
    const id=this.data.pendingCommandId
    f.route('/pages/sync/index'+(id?'?command_id='+encodeURIComponent(id):''))
  }
})
