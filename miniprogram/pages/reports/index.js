const f=require('../../services/farm'),s=require('../../services/reports')
const {createRulePage}=require('../../services/rule-page')
const api=s.createReports(f.api),commandKey='quality-report-create-command:v1'
Page(createRulePage(f,{
 ordinaryDraft:{pendingKey(){return commandKey},key(){return'ordinary-form:quality-report'},base(fields){const id=fields&&fields.unitId||this.data.unitId,unit=this.catalog&&this.catalog.unit_options.find(row=>row.unit_id===id);return{version:unit&&Number.isSafeInteger(unit.timezone_version)?unit.timezone_version:0,unitId:id||''}},versionText:base=>base.version?'基地设置第'+base.version+'版':'基地设置版本未提供',identity:fields=>fields&&fields.unitId||'',
  capture(){if(this.data.mode!=='POND'||!this.data.access.can_generate||!this.data.unit||!this.data.unit.can_generate||!this.data.dateFrom&&!this.data.dateTo)return null;this.setData({draftTargetLabel:this.data.unit.choiceLabel});return{unitId:this.data.unitId,dateFrom:this.data.dateFrom,dateTo:this.data.dateTo}},
  allowed(fields){return this.data.access.can_generate===true&&!!fields&&this.catalog.unit_options.some(row=>row.unit_id===fields.unitId&&row.can_generate)&&!!(fields.dateFrom||fields.dateTo)&&(!this.options.unit_id||fields.unitId===this.options.unit_id)},
  restore(fields){this.selectUnit(fields.unitId);this.setData({dateFrom:fields.dateFrom,dateTo:fields.dateTo});this.readReports();this.readPreview()},watch:['unit','date'],commits:['generate']},
 data:{mode:'POND',unitId:'',unitIndex:-1,unit:null,units:[],batchId:'',batchIndex:-1,batches:[],dateFrom:'',dateTo:'',access:{},reports:[],listLoading:false,listError:'',hasMore:false,cursor:null,preview:null,previewLoading:false,previewError:'',pending:false,commandBlocked:false,checkingNetwork:false,continuing:false,draftTargetLabel:''},
 load:async function(scope,sequence){
  const catalog=await api.options();if(!this.current(scope,sequence))return;this.catalog=catalog
  if(this.ordinaryRecord){const original=catalog.unit_options.find(row=>row.unit_id===this.ordinaryRecord.fields.unitId);this.setData({draftTargetLabel:original?original.choiceLabel:'塘标识 '+this.ordinaryRecord.fields.unitId})}
  this.command=f.session.load(commandKey,null)
  if(this.command&&(!this.command.body||!s.identifier(this.command.body.client_command_id)||this.command.body.report_type!=='POND_PERIOD'||!s.identifier(this.command.body.unit_id)||!s.date(this.command.body.date_from)||!s.date(this.command.body.date_to)))throw Error('原生成请求未完整读取，已保留原记录，请联系负责人核对')
  const retained=this.formOwner===scope.userId+':'+scope.organizationId?this.formSelection:null
  this.formOwner=scope.userId+':'+scope.organizationId
  const mode=this.options.batch_id?'BATCH':retained&&retained.mode||'POND',unitId=this.command&&this.command.body.unit_id||this.options.unit_id||retained&&retained.unitId||'',batchId=this.options.batch_id||retained&&retained.batchId||''
  this.setData({access:catalog.permissions,units:catalog.unit_options,batches:catalog.batch_options,mode,dateFrom:this.command?this.command.body.date_from:retained&&retained.dateFrom||'',dateTo:this.command?this.command.body.date_to:retained&&retained.dateTo||'',pending:!!this.command})
  this.selectUnit(unitId);this.selectBatch(batchId)
  if(this.command&&(!this.data.unit||!this.data.unit.can_generate)){this.setData({commandBlocked:true,error:'原生成请求的塘口已不在当前授权目录，原请求仍保留，请核对权限'});return}
  if(unitId&&!this.data.unit)this.setData({error:'原塘口已不在当前授权目录，请重新选择'})
  if(batchId&&!this.data.batchId){this.setData({error:'原批次已不在当前授权目录，请重新选择'});return}
  await this.readReports(scope,sequence)
 },methods:{
  editable(){return !!(this.data.access.can_read||this.data.access.can_generate)&&!this.hidden&&this.loadedGeneration===f.session.snapshot().generation&&!this.data.loading&&!this.data.saving&&!this.data.checkingNetwork&&!this.data.pending&&!this.data.ordinaryDraftConflict&&!this.data.ordinaryDraftBlocked&&!this.data.ordinaryDraftLocalConflict},
  rememberSelection(){this.formSelection={mode:this.data.mode,unitId:this.data.unitId,batchId:this.data.batchId,dateFrom:this.data.dateFrom,dateTo:this.data.dateTo}},
  selectUnit(id){const unit=this.catalog.unit_options.find(row=>row.unit_id===id)||null;this.setData({unit,unitId:unit?unit.unit_id:'',unitIndex:unit?this.catalog.unit_options.indexOf(unit):-1,preview:null,previewError:''})},
  selectBatch(id){const batch=this.catalog.batch_options.find(row=>row.batch_id===id);this.setData({batchId:batch?batch.batch_id:'',batchIndex:batch?this.catalog.batch_options.indexOf(batch):-1})},
  unit(e){if(!this.editable())return;const row=this.data.units[Number(e.detail.value)];if(!row)return;this.selectUnit(row.unit_id);this.rememberSelection();this.readReports();this.readPreview()},
  batch(e){if(!this.editable())return;const row=this.data.batches[Number(e.detail.value)];if(row){this.selectBatch(row.batch_id);this.rememberSelection();this.readReports()}},
  mode(e){if(!this.editable())return;const mode=e.currentTarget.dataset.mode;if(!['POND','BATCH'].includes(mode)||mode===this.data.mode)return;this.setData({mode,preview:null,previewError:''});this.rememberSelection();this.readReports()},
  date(e){if(!this.editable()||!this.data.access.can_generate||!this.data.unit||!this.data.unit.can_generate)return;const field=e.currentTarget.dataset.field;if(!['dateFrom','dateTo'].includes(field))return;this.setData({[field]:e.detail.value,preview:null});this.rememberSelection();return this.readPreview()},
  filter(){return this.data.mode==='BATCH'?{report_type:'BATCH',batch_id:this.data.batchId}:{report_type:'POND_PERIOD',unit_id:this.data.unitId}},
  async readReports(scope=f.session.snapshot(),sequence=this.sequence,cursor=''){
   const request=this.listRequest=(this.listRequest||0)+1,key=JSON.stringify(this.filter()),active=()=>this.current(scope,sequence)&&request===this.listRequest&&JSON.stringify(this.filter())===key
   if(!this.data.access.can_read){this.setData({reports:[],hasMore:false});return}
   if(!cursor){this.seenCursors=new Set();this.setData({reports:[],cursor:null,hasMore:false})}
   this.setData({listLoading:true,listError:''})
   try{if(cursor&&this.seenCursors.has(cursor))throw Error('报告分页没有继续，请重新读取');const result=await api.reports({...this.filter(),cursor,limit:20});if(!active())return
    if(cursor)this.seenCursors.add(cursor)
    const reports=cursor?this.data.reports.concat(result.items.filter(row=>!this.data.reports.some(old=>old.report_id===row.report_id))):result.items
    this.setData({reports,hasMore:result.has_more,cursor:result.next_cursor})
   }catch(error){if(active()){if([401,403].includes(error.status)){this.fail(error,scope,sequence);return}this.setData({listError:f.displayError(error)})}}finally{if(active())this.setData({listLoading:false})}
  },
  more(){if(!this.data.listLoading&&this.data.hasMore&&this.data.cursor)return this.readReports(f.session.snapshot(),this.sequence,this.data.cursor)},retryReports(){return this.readReports()},
  async readPreview(){
   const scope=f.session.snapshot(),sequence=this.sequence,request=this.previewRequest=(this.previewRequest||0)+1,unit=this.data.unit,from=this.data.dateFrom,to=this.data.dateTo
   this.setData({preview:null,previewError:'',previewLoading:false});if(!unit||!unit.can_generate||!this.data.access.can_generate||!s.date(from)||!s.date(to)||from>to)return
   const active=()=>this.current(scope,sequence)&&request===this.previewRequest&&this.data.unitId===unit.unit_id&&from===this.data.dateFrom&&to===this.data.dateTo
   this.setData({previewLoading:true})
   try{const value=await api.preview({report_type:'POND_PERIOD',unit_id:unit.unit_id,date_from:from,date_to:to});if(active())this.setData({preview:value})}catch(error){if(active()){if([401,403].includes(error.status)){this.fail(error,scope,sequence);return}this.setData({previewError:f.displayError(error)})}}finally{if(active())this.setData({previewLoading:false})}
  },
  async generate(){if(!this.editable()||!this.data.access.can_generate||!f.permissions()['reports.generate'])return;const scope=f.session.snapshot(),sequence=this.sequence;this.setData({checkingNetwork:true,error:''});try{if(await s.knownOffline(wx)){if(this.current(scope,sequence))this.setData({notice:'当前离线，表单已保留；联网后再提交'});return}if(!this.current(scope,sequence))return;const body=s.generate(this.data.unit,this.data.dateFrom,this.data.dateTo,f.uuid());this.command={body};this.ordinaryCreatedCommandId=body.client_command_id;f.session.save(commandKey,this.command);this.setData({pending:true});return this.retry()}catch(error){if(this.current(scope,sequence))this.setData({error:f.displayError(error)})}finally{if(this.current(scope,sequence))this.setData({checkingNetwork:false})}},
  continueSave(){return this.retry(true)},
  async retry(continueOriginal=false){const explicit=continueOriginal===true,command=this.command,scope=f.session.snapshot(),sequence=this.sequence;if(!command||this.hidden||this.loadedGeneration!==scope.generation||this.data.saving||!this.data.access.can_generate||!f.permissions()['reports.generate']||this.data.commandBlocked)return
   const active=()=>{const now=f.session.snapshot();return this.current(scope,sequence)&&now.userId===scope.userId&&now.organizationId===scope.organizationId&&now.token===scope.token},held=()=>{const durable=f.session.load(commandKey,null);if(durable&&JSON.stringify(durable.body)!==JSON.stringify(command.body))throw Error('本机已有另一笔待办，已保留全部原请求，请重新读取')}
   this.setData({saving:true,continuing:explicit,error:''});const checking=command.attempted===true;let submitted=false;try{let result=null
    if(explicit&&await s.knownOffline(wx)){if(active())this.setData({notice:'当前离线，原请求仍保留；联网后再继续'});return}if(!active())return
    if(checking||explicit){try{result=s.created(await api.receipt(command.body.client_command_id));if(!active())return}catch(error){if(!active())return;if(!explicit||error.status!==404||error.reason_code!=='RESOURCE_NOT_FOUND')throw error}}
    if(!result){if(explicit){const catalog=await api.options();if(!active())return;const target=catalog.unit_options.find(row=>row.unit_id===command.body.unit_id);if(!catalog.permissions.can_generate||!target||!target.can_generate)throw Error('原塘口当前没有生成权限，原请求仍保留，请核对权限后重新读取')}
     held();if(!active())return;command.attempted=true;f.session.save(commandKey,command);submitted=true;result=await api.generate(command.body)}if(!active())return;held()
    this.clearOrdinaryDraft();f.session.save(commandKey,null);this.command=null;this.setData({pending:false,notice:'生成请求已提交'})
    if(this.data.access.can_read)f.route('/pages/reports/detail/index'+f.query({id:result.report_id,job_id:result.job_id}));else this.setData({notice:'生成请求已提交，任务将在后台完成'})
   }catch(error){if(!active()&&!f.sessionExpired(error,scope))return;if([401,403].includes(error.status)){this.fail(error,scope,sequence);return}if(explicit&&submitted&&(error.status===422&&error.reason_code==='VALIDATION_FAILED'||error.status===409&&error.reason_code==='VERSION_CONFLICT')){try{held();const key='quality-report-rejected-command:'+command.body.client_command_id,previous=f.session.load(key,null);if(previous&&JSON.stringify(previous.command.body)!==JSON.stringify(command.body))throw Error('原失败记录不一致');if(!previous)f.session.save(key,{command:JSON.parse(JSON.stringify(command)),status:error.status,reason_code:error.reason_code,message:f.displayError(error),owner_user_id:scope.userId,owner_organization_id:scope.organizationId});f.session.save(commandKey,null);this.command=null;this.setData({pending:false,...(error.status===409?{ordinaryDraftConflict:true}:{}),error:f.displayError(error),notice:error.status===409?'当前资料或设置已有新版本，原失败记录与填写内容已保留；请重新读取并人工核对':'本次保存已明确拒绝，原失败记录与填写内容已保留；修改后可重新保存'})}catch(_){this.setData({error:'原拒绝结果暂未完整保存在本机，原请求仍保留，请稍后重试'})}return}if(!checking&&!explicit&&s.known(error)){try{f.session.save(commandKey,null);this.command=null;this.setData({pending:false})}catch(_){this.setData({error:'原请求状态尚未保存在本机，请继续核对原结果'});return}}this.setData({...(explicit&&error.status===404?{commandBlocked:true}:{}),error:explicit?'本次保存尚未完成：'+f.displayError(error)+'；原编号与内容仍保留':checking?'原结果尚未核对：'+f.displayError(error)+'；原请求仍保留':f.displayError(error)})}finally{if(active())this.setData({saving:false,continuing:false})}
  },
  open(e){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation||!this.data.access.can_read)return;const row=this.data.reports.find(item=>item.report_id===e.currentTarget.dataset.id);if(row)f.route('/pages/reports/detail/index'+f.query({id:row.report_id}))},
  materials(){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation||!this.data.access.can_read_lab&&!this.data.access.can_edit_lab)return;f.route('/pages/reports/materials/index'+f.query(this.data.mode==='BATCH'?{batch_id:this.data.batchId}:{unit_id:this.data.unitId}))}
 }
}))
