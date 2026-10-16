const f = require('../../services/farm')
const { TYPES, buildEvent } = require('../../services/production')
const { EVENT_PERMISSIONS } = require('../../services/permissions')
const { feedBindings, allItems } = require('../../services/feed-sources')
const calculations=require('../../services/formulas')
const { visibleFields, validateFields } = require('../../services/templates')
Page({
  data: { form: { event_type: 'FEED', occurred_at: new Date().toISOString(), measurement_basis: 'REPORTED', count: '', weight_kg: '', note: '', destinations: [], feeds: [], extra_values: {},calculation_corrections:[] }, types: TYPES, bases: [{ code:'REPORTED',name:'现场报数' },{ code:'ESTIMATED',name:'估算' },{ code:'MEASURED',name:'实测' }], unit:null, species:[], units:[], batches:[], issues:[], templates:[],selectedTemplate:null,dynamicFields:[],requiredAttachments:0,computedFields:[],calculationSnapshots:[],sourceIntakes:[],sourceContext:{},referenceError:'',referenceLoading:false,referenceVerified:false,templateUnavailable:false, files:[], loading:false,error:'',success:'' },
  onLoad(options) { this.setData({'form.occurred_at':new Date().toISOString()}); this.requestedCycleId = options.cycle_id; this.initialForm=JSON.parse(JSON.stringify(this.data.form)); if (options.type) this.setData({'form.event_type':options.type}); this.commandId = f.uuid(); this.recordId = f.uuid(); this.batchId = f.uuid(); this.newCycleId=f.uuid() },
  async onShow() { await this.reload() },
  onHide() { const s=f.session.snapshot(); if(this._farmContext===s.userId+':'+s.organizationId && s.organizationId && this.data.unit) f.session.save('draft:event:'+this.data.unit.unit_id, { form: this.data.form, files:this.data.files, commandId:this.commandId, recordId:this.recordId, batchId:this.batchId,newCycleId:this.newCycleId,templateRef:this.draftTemplateRef||(this.data.selectedTemplate?{template_id:this.data.selectedTemplate.template_id,version:this.data.selectedTemplate.version}:null) }) },
  async reload() {
    if(!f.requireCompany(this))return
    const sequence=(this.reloadSequence||0)+1;this.reloadSequence=sequence
    const allowed=TYPES.filter(t=>f.permissions()[EVENT_PERMISSIONS[t.code]]);this.setData({types:allowed});if(!allowed.some(t=>t.code===this.data.form.event_type)&&allowed.length)this.setData({'form.event_type':allowed[0].code})
    const unit=f.selectedUnit();if(!unit){f.route('/pages/daily/context/index');return}
    const scope=f.session.snapshot(),key=scope.userId+':'+scope.organizationId+':'+unit.unit_id
    const active=()=>this.reloadSequence===sequence&&this.resourceContext===key&&f.session.snapshot().generation===scope.generation
    if(this.resourceContext!==key){const first=!this.resourceContext;this.resourceContext=key;this.referenceSequence=(this.referenceSequence||0)+1;this.draftTemplateRef=null;this.restored=false;this.workspace=null;this.cycleId=first?this.requestedCycleId:null;this.templateSequence=(this.templateSequence||0)+1;this.commandId=f.uuid();this.recordId=f.uuid();this.batchId=f.uuid();this.newCycleId=f.uuid();const type=this.data.form.event_type;this.setData({form:{...JSON.parse(JSON.stringify(this.initialForm)),event_type:type,occurred_at:new Date().toISOString()},files:[],workspace:{},batches:[],issues:[],templates:[],computedFields:[],calculationSnapshots:[],sourceIntakes:[],sourceContext:{},referenceError:'',referenceLoading:false,referenceVerified:false,templateUnavailable:false,selectedTemplate:null,dynamicFields:[],requiredAttachments:0})}
    const directory=f.session.load('directory',{units:[]}),boot=f.session.load('bootstrap',{})
    this.setData({unit,units:directory.units.filter(x=>x.station_id===unit.station_id&&x.unit_id!==unit.unit_id),species:boot.species||[],loading:true,error:''})
    const draft=f.session.load('draft:event:'+unit.unit_id,null)
    if(draft&&!this.restored){this.restored=true;this.commandId=draft.commandId;this.recordId=draft.recordId;this.batchId=draft.batchId;this.newCycleId=draft.newCycleId||f.uuid();this.draftTemplateRef=draft.templateRef||null;this.setData({form:draft.form,files:draft.files||[]})}
    const sourceRead=f.feedSources.beginRead()
    try {
      const [w,s,i,t,a]=await Promise.all([f.api.get('/units/'+unit.unit_id+'/workspace'),f.api.get('/species'),allItems(f.api,'/material-issues'),allItems(f.api,'/templates'),allItems(f.api,'/material-allocations')])
      if(!active())return
      f.session.save('workspace:'+unit.unit_id,w);this.workspace=w;this.setData({workspace:w,sourceIntakes:w.source_intakes||[],sourceContext:w.source_context||{}});this.cycleId=this.cycleId||(w.current_cycle&&w.current_cycle.cycle_id)
      const templates=t.filter(x=>x.status==='ACTIVE'&&x.current_version>0);await this.useTemplateCatalog(templates,active)
      if(!active())return
      f.feedSources.save({issues:i,allocations:a},sourceRead);f.session.save('templates:v1',templates);this.setData({species:f.items(s),batches:w.source_batches||[],issues:f.feedSources.forUnit(unit.unit_id).map(x=>({...x,label:f.labels.feedLabel(x,boot)+(x.pending?' · 本机待同步':'' )}))});await this.refreshReference(active)
    } catch(e) {
      if(!active())return
      const w=f.session.load('workspace:'+unit.unit_id,{});this.workspace=w;this.setData({workspace:w,sourceIntakes:w.source_intakes||[],sourceContext:w.source_context||{}});this.cycleId=this.cycleId||(w.current_cycle&&w.current_cycle.cycle_id)
      if(e.reason_code==='NETWORK_ERROR'){const templates=f.session.load('templates:v1',[]);this.setData({batches:w.source_batches||[],issues:f.feedSources.forUnit(unit.unit_id).map(x=>({...x,label:f.labels.feedLabel(x,boot)+(x.pending?' · 本机待同步':'' )})),templates});try{await this.useTemplateCatalog(templates,active)}catch(templateError){if(active())f.error(this,templateError)}}
      if(active()){this.setData({referenceError:e.reason_code==='NETWORK_ERROR'?'离线时保留原输入与校正草稿，联网后按原模板版本计算。':e.message,referenceVerified:false});f.error(this,e)}
    } finally {if(active())this.setData({loading:false})}
  },
  async useTemplateCatalog(templates,active=()=>true){this.setData({templates});const ref=this.draftTemplateRef;if(ref){const original=templates.find(template=>template.template_id===ref.template_id);if(!original){this.setData({templateUnavailable:true,selectedTemplate:null,dynamicFields:[],computedFields:[]});throw new Error('原草稿模板不可用，草稿已保留；请核对原模板，不能自动换到其他模板')}if(!this.data.selectedTemplate||this.data.selectedTemplate.template_id!==ref.template_id||this.data.selectedTemplate.version!==ref.version)await this.loadTemplate(original,active,ref.version);return}if(this.data.selectedTemplate&&!templates.some(template=>template.template_id===this.data.selectedTemplate.template_id)){this.setData({templateUnavailable:true});throw new Error('当前模板已不可用，请明确选择新模板后再提交')}if(templates.length&&!this.data.selectedTemplate)await this.loadTemplate(templates[0],active)},
  async template(e){this.draftTemplateRef=null;this.invalidateReference(true,true);const context=this.resourceContext,generation=f.session.snapshot().generation;try{await this.loadTemplate(this.data.templates[Number(e.detail.value)],()=>this.resourceContext===context&&f.session.snapshot().generation===generation)}catch(e){if(this.resourceContext===context&&f.session.snapshot().generation===generation)f.error(this,e)}},
  async loadTemplate(template,active=()=>true,version=null){
    const sequence=(this.templateSequence||0)+1;this.templateSequence=sequence
    const current=()=>active()&&sequence===this.templateSequence
    this.setData({templateUnavailable:true})
    let versions
    try{versions=await allItems(f.api,'/templates/'+template.template_id+'/versions');if(!current())return;f.session.save('template-versions:'+template.template_id,versions)}catch(e){if(!current())return;if(e.reason_code!=='NETWORK_ERROR')throw e;versions=f.session.load('template-versions:'+template.template_id,[])}
    if(!current())return
    const selected=versions.find(x=>x.template_id===template.template_id&&x.version===(version||template.current_version));if(!selected)throw new Error('模板当前版本不可用，请联系管理人员')
    this.setData({templateUnavailable:false,selectedTemplate:{...selected,name:template.name},dynamicFields:calculations.manualFields(visibleFields(selected,this.data.form.event_type)),computedFields:calculations.computedFields(visibleFields(selected,this.data.form.event_type)),requiredAttachments:selected.required_attachments||0})
  },
  input(e){this.setData({['form.'+e.currentTarget.dataset.field]:e.detail.value});this.invalidateReference(e.currentTarget.dataset.field==='occurred_at',e.currentTarget.dataset.field==='occurred_at');this.setData({success:''})},
  type(e){const eventType=this.data.types[Number(e.detail.value)].code;this.setData({'form.event_type':eventType,success:'',error:'',dynamicFields:calculations.manualFields(visibleFields(this.data.selectedTemplate,eventType)),computedFields:calculations.computedFields(visibleFields(this.data.selectedTemplate,eventType))});this.invalidateReference(true,true)},
  basis(e){this.setData({'form.measurement_basis':this.data.bases[Number(e.detail.value)].code})},
  species(e){const item=this.data.species[Number(e.detail.value)];this.setData({'form.species_id':item.species_id,'form.species_name':item.name})},
  batch(e){const item=this.data.batches[Number(e.detail.value)];this.setData({'form.batch_id':item.batch_id,'form.batch_name':item.batch_code});this.invalidateReference(true,true)},
  target(e){const unit=this.data.units[Number(e.detail.value)];this.setData({'form.destinations':this.data.form.destinations.concat({unit_id:unit.unit_id,name:unit.name,count:''})})},
  targetQuantity(e){this.setData({['form.destinations['+e.currentTarget.dataset.index+'].count']:e.detail.value})},
  removeTarget(e){this.setData({'form.destinations':this.data.form.destinations.filter((_,i)=>i!==Number(e.currentTarget.dataset.index))})},
  feed(e){const item=this.data.issues[Number(e.detail.value)];this.setData({'form.feeds':this.data.form.feeds.concat({issue_line_id:item.issue_line_id,source_binding_revision_id:item.source_binding_revision_id,lot_id:item.lot_id,allocation_id:item.allocation_id||null,allocation_revision_id:item.allocation_revision_id||null,source_ref:item.source_ref,allocation_ref:item.allocation_ref,name:item.label||item.lot_number||item.issue_line_id,quantity_kg:''})})},
  feedQuantity(e){this.setData({['form.feeds['+e.currentTarget.dataset.index+'].quantity_kg']:e.detail.value})},
  removeFeed(e){this.setData({'form.feeds':this.data.form.feeds.filter((_,i)=>i!==Number(e.currentTarget.dataset.index))})},
  extra(e){this.setData({['form.extra_values.'+e.currentTarget.dataset.key]:e.detail.value});this.invalidateReference()},
  invalidateReference(clearCorrections=false,clearSources=false){this.referenceSequence=(this.referenceSequence||0)+1;const change={calculationSnapshots:[],referenceError:'',referenceLoading:false,referenceVerified:false};if(clearCorrections)change['form.calculation_corrections']=[];if(clearSources){change.sourceIntakes=[];change.sourceContext={state:'PENDING'}}this.setData(change)},
  referenceKey(){return calculations.contextKey(f.session.snapshot(),this.resourceContext,this.data.selectedTemplate,this.data.form,this.cycleId)},
  async refreshReference(guard=()=>true){if(typeof guard!=='function')guard=()=>true;const sequence=(this.referenceSequence||0)+1;this.referenceSequence=sequence;const key=this.referenceKey(),current=()=>sequence===this.referenceSequence&&key===this.referenceKey()&&guard();this.setData({referenceLoading:true,referenceError:'',referenceVerified:false});try{const template=this.data.selectedTemplate,form=this.data.form;let result;if(template){const body=calculations.previewBody(template,form,this.data.unit,this.cycleId);result=await f.api.post('/templates/'+template.template_id+'/calculate',body)}else{const date=new Date(form.occurred_at);if(!Number.isFinite(date.getTime()))throw new Error('请先填写有效发生时间');result=await f.api.get('/units/'+this.data.unit.unit_id+'/source-intakes'+f.query({occurred_at:date.toISOString(),cycle_id:this.cycleId||''}))}if(!current())return;this.setData({sourceIntakes:result.source_intakes||[],sourceContext:result.source_context||{},calculationSnapshots:calculations.rows(result,form.calculation_corrections),referenceVerified:true})}catch(e){if(current())this.setData({referenceError:e.reason_code==='NETWORK_ERROR'?'离线：输入及校正草稿已保留，联网后按原模板版本计算。':e.message,calculationSnapshots:[]})}finally{if(current())this.setData({referenceLoading:false})}},
  referenceCorrection(e){const index=Number(e.currentTarget.dataset.index),row=this.data.calculationSnapshots[index],field=e.currentTarget.dataset.field;if(!row||!row.canCorrect)return;this.referenceSequence=(this.referenceSequence||0)+1;this.setData({'form.calculation_corrections':calculations.changeCorrection(this.data.form.calculation_corrections,row,field,e.detail.value),['calculationSnapshots['+index+'].'+(field==='reason'?'correctionReasonDraft':'correctedDraft')]:e.detail.value,referenceVerified:false,referenceLoading:false})},
  clearReferenceCorrection(e){const index=Number(e.currentTarget.dataset.index),row=this.data.calculationSnapshots[index];if(!row)return;this.referenceSequence=(this.referenceSequence||0)+1;this.setData({'form.calculation_corrections':calculations.removeCorrection(this.data.form.calculation_corrections,row),['calculationSnapshots['+index+'].correctedDraft']:'',['calculationSnapshots['+index+'].correctionReasonDraft']:'',referenceVerified:false,referenceLoading:false})},
  draftReferenceCorrection(e){const index=Number(e.currentTarget.dataset.index),drafts=(this.data.form.calculation_corrections||[]).map(value=>({...value}));if(!drafts[index])return;drafts[index][e.currentTarget.dataset.field]=e.detail.value;this.referenceSequence=(this.referenceSequence||0)+1;this.setData({'form.calculation_corrections':drafts,referenceVerified:false,referenceLoading:false})},
  clearDraftReference(e){const index=Number(e.currentTarget.dataset.index);this.referenceSequence=(this.referenceSequence||0)+1;this.setData({'form.calculation_corrections':(this.data.form.calculation_corrections||[]).filter((_,i)=>i!==index),referenceVerified:false,referenceLoading:false})},
  async attach(){try{const files=await f.files.capture();this.setData({files:this.data.files.concat(files)})}catch(e){if(!String(e.errMsg||'').includes('cancel'))f.error(this,e)}},
  async submit(){
    if(this.data.saving)return
    this.setData({saving:true,error:'',success:''})
    try {
      const submittingScope=f.session.snapshot(),submittingContext=this.resourceContext
      if(this.data.templateUnavailable)throw new Error('原模板或版本尚未就绪，草稿已保留，不能替换模板提交')
      f.requireAction(EVENT_PERMISSIONS[this.data.form.event_type])
      this.data.form.calculation_corrections=calculations.corrections(this.data.form.calculation_corrections)
      this.data.form.extra_values=validateFields(this.data.dynamicFields,this.data.form.extra_values)
      if(this.data.files.length<this.data.requiredAttachments)throw new Error('当前模板要求至少'+this.data.requiredAttachments+'个附件，请先拍照或添加文件')
      const existing=f.session.load('local-cycle:'+this.data.unit.unit_id,null)
      const cycleId=this.data.form.event_type==='STOCK'?(this.cycleId||this.newCycleId):(this.cycleId||(existing&&existing.cycle_id))
      const payload=buildEvent(this.data.form,{unit:this.data.unit,units:this.data.units,cycleId,recordId:this.recordId,batchId:this.batchId},this.commandId)
      if(this.data.selectedTemplate)payload.template_ref={template_id:this.data.selectedTemplate.template_id,version:this.data.selectedTemplate.version}
      const item=f.queue.add({path:'/production/events',payload,sourceBindings:this.data.form.event_type==='FEED'?feedBindings(this.data.form.feeds):[],requiredAttachments:this.data.requiredAttachments>0,files:this.data.files,commandId:this.commandId,dependencies:existing&&existing.command_id&&f.queue.list().some(x=>x.id===existing.command_id&&x.state!=='SYNCED')?[existing.command_id]:[]})
      if(this.data.form.event_type==='STOCK')f.session.save('local-cycle:'+this.data.unit.unit_id,{cycle_id:cycleId,batch_id:payload.batch_id,command_id:item.id})
      this.invalidateReference(true);this.commandId=f.uuid();this.recordId=f.uuid();this.batchId=f.uuid();this.newCycleId=f.uuid();f.session.save('draft:event:'+this.data.unit.unit_id,null)
      this.setData({files:[],success:'已保存在本机；正在尝试同步。每次真实作业分别记录。'})
      await f.queue.synchronize();if(f.session.snapshot().generation!==submittingScope.generation||this.resourceContext!==submittingContext)return;const saved=f.queue.list().find(x=>x.id===item.id)
      this.setData({success:saved.state==='SYNCED'?((saved.result.discrepancies||[]).length?'已记录，有账实差异':saved.result.review_status==='EXEMPT'?'已记录，免复核':'已记录，待事后复核'):'已保存在本机，'+f.queue.states[saved.state]})
    }catch(e){f.error(this,e)}finally{this.setData({saving:false})}
  },sync(){f.route('/pages/sync/index')}
})
