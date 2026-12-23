const f=require('../../services/farm'),s=require('../../services/reports'),ai=require('../../services/ai-report-view'),c=require('../../services/lab-category')
const {createRulePage}=require('../../services/rule-page')
const {createList,listEvents,blank,dayRange}=require('../../services/list-view')
// 养殖报告的综合解读（AI 解读）会用 AI 额度：生成请求提交成功后让额度细线重新读取
const quota=require('../../services/quota-bar')
const reports=s.createReports(f.api),commandKey='quality-report-create-command:v1'
// 养殖报告只适用于塘口：选塘只列塘口，地块不出现（旧后端不带单元类型的按塘口算）；只有塘口，名称不加类型前缀，沿用“基地 · 名称”
const api={...reports,options:async()=>{const catalog=await reports.options();return{...catalog,unit_options:catalog.unit_options.filter(c.isPond).map(row=>({...row,choiceLabel:[row.base_name,row.name].filter(Boolean).join(' · ')}))}}}
// 列表不放进页面初值：重新读取时整页回到初值，列表留在原处，从详情回来不跳回开头
const page=createRulePage(f,{
 ordinaryDraft:{pendingKey(){return commandKey},key(){return'ordinary-form:quality-report'},base(fields){const id=fields&&fields.unitId||this.data.unitId,unit=this.catalog&&this.catalog.unit_options.find(row=>row.unit_id===id);return{version:unit&&Number.isSafeInteger(unit.timezone_version)?unit.timezone_version:0,unitId:id||''}},versionText:base=>base.version?'基地设置第'+base.version+'版':'基地设置版本未提供',identity:fields=>fields&&fields.unitId||'',
  capture(){if(this.data.mode!=='POND'||!this.data.access.can_generate||!this.data.unit||!this.data.unit.can_generate||!this.data.dateFrom&&!this.data.dateTo)return null;this.setData({draftTargetLabel:this.data.unit.choiceLabel});return{unitId:this.data.unitId,dateFrom:this.data.dateFrom,dateTo:this.data.dateTo,...(this.data.comparisonEnabled?{comparison:{mode:this.data.comparisonMode,...(this.data.comparisonMode==='CUSTOM'?{date_from:this.data.referenceFrom,date_to:this.data.referenceTo}:{})}}:{})}},
  allowed(fields){return this.data.access.can_generate===true&&!!fields&&this.catalog.unit_options.some(row=>row.unit_id===fields.unitId&&row.can_generate)&&!!(fields.dateFrom||fields.dateTo)&&(!this.options.unit_id||fields.unitId===this.options.unit_id)},
  restore(fields){this.selectUnit(fields.unitId);this.setData({dateFrom:fields.dateFrom,dateTo:fields.dateTo,...this.comparisonFields(fields.comparison)});this.readReports();this.readPreview()},watch:['unit','date','compareToggle','compareMode','referenceDate'],commits:['generate']},
 data:{comparisonEnabled:false,comparisonMode:'PREVIOUS_EQUAL_DAYS',referenceFrom:'',referenceTo:'',mode:'POND',unitId:'',unitIndex:-1,unit:null,units:[],batchId:'',batchIndex:-1,batches:[],dateFrom:'',dateTo:'',access:{},preview:null,previewLoading:false,previewError:'',pending:false,commandBlocked:false,checkingNetwork:false,continuing:false,draftTargetLabel:'',aiEnabled:false,aiTab:false,aiCanDownload:false,aiGroups:[],aiEmpty:false,aiLoading:false,aiError:'',aiOpening:''},
 load:async function(scope,sequence){
  const catalog=await api.options();if(!this.current(scope,sequence))return;this.catalog=catalog
  if(this.ordinaryRecord){const original=catalog.unit_options.find(row=>row.unit_id===this.ordinaryRecord.fields.unitId);this.setData({draftTargetLabel:original?original.choiceLabel:'塘标识 '+this.ordinaryRecord.fields.unitId})}
  const pending=f.session.load(commandKey,null)
  this.command=pending
  let pendingError=''
  try{
   if(pending&&(!pending.body||!s.identifier(pending.body.client_command_id)||pending.body.report_type!=='POND_PERIOD'||!s.identifier(pending.body.unit_id)||!s.date(pending.body.date_from)||!s.date(pending.body.date_to)))throw Error()
   if(pending&&pending.body.comparison!==undefined)s.selection(pending.body.comparison)
  }catch(_){this.command=null;pendingError='原生成请求未完整读取，已保留原记录，请联系场长或公司超级管理员核对'}
  const retained=this.formOwner===scope.userId+':'+scope.organizationId?this.formSelection:null
  this.formOwner=scope.userId+':'+scope.organizationId
  const command=this.command&&this.command.body,target=command&&catalog.unit_options.find(row=>row.unit_id===command.unit_id)
  const mode=this.options.batch_id?'BATCH':retained&&retained.mode||'POND',unitId=this.options.unit_id||retained&&retained.unitId||(mode==='POND'&&target?target.unit_id:''),batchId=this.options.batch_id||retained&&retained.batchId||''
  const original=mode==='POND'&&command&&unitId===command.unit_id?command:null
  const commandBlocked=!!pending&&(!target||!target.can_generate||!catalog.permissions.can_generate)
  this.setData({access:catalog.permissions,units:catalog.unit_options,batches:catalog.batch_options,mode,dateFrom:original?original.date_from:retained&&retained.dateFrom||'',dateTo:original?original.date_to:retained&&retained.dateTo||'',pending:!!pending,commandBlocked,pendingError,pendingLabel:command?[target?.choiceLabel||'原塘口',command.date_from+' 至 '+command.date_to].join(' · '):'',...this.comparisonFields(original?original.comparison:retained&&retained.comparison)})
  // AI 分析报告单独读取、不等它：慢或失败都不影响原有报告；记住上次是否停在这一项
  this.aiTabWanted=!!(retained&&retained.aiTab);this.readAi(scope,sequence).catch(()=>{})
  this.selectUnit(unitId);this.selectBatch(batchId)
  if(unitId&&!this.data.unit)this.setData({error:'原塘口已不在当前授权目录，请重新选择'})
  if(batchId&&!this.data.batchId){this.setData({error:'原批次已不在当前授权目录，请重新选择'});return}
  if(this.data.access.can_read){this.setData({listOn:true});await this.readReports(true)}else this.setData({listOn:false})
 },onLoad(){this.makeList()},methods:{...listEvents,
  makeList(){this.listKey='';if(this.reports)this.reports.stop();this.reports=createList(this,'reports',{name:'报告',unit:'份',id:'report_id',search:'报告名称',scope:()=>f.session.snapshot().generation,
    filters:[{key:'time',label:'报告时段',kind:'time'}],sorts:[{key:'-created_at',label:'最近生成的在前'},{key:'-date_to',label:'最近时段的在前'},{key:'title',label:'按名称'}],
    load:async({values,...rest})=>{const scope=f.session.snapshot(),sequence=this.sequence;const{time,...other}=values,{from,to}=dayRange(time);try{return await api.reports({...this.filter(),...other,date_from:from,date_to:to,...rest})}catch(error){if([401,403].includes(error.status))this.fail(error,scope,sequence);throw error}},
    view:row=>({report_id:row.report_id,title:row.title,stateLabel:row.stateLabel,attention:row.pending_update,periodLabel:row.periodLabel,comparisonLabel:row.comparison?row.comparison.date_from+' 至 '+row.comparison.date_to:'',versionLabel:row.latest_version?'第'+row.latest_version+'版':row.awaiting_batch_completion?'首版待再次结批':'首次生成中'}),
    errorText:f.displayError});this.setData({listOn:false,reports:blank()})},
  onReachBottom(){if(this.data.listOn&&!this.data.aiTab&&!this.hidden)return this.reports.more()},
  // 换了塘口、批次或报告类型才从头读；没换就停在原处
  readReports(again){if(!this.data.access.can_read)return;const key=JSON.stringify(this.filter()),same=key===this.listKey;this.listKey=key;return !same?this.reports.load():again?this.reports.refresh():undefined},
  browsable(){return !!(this.data.access.can_read||this.data.access.can_generate)&&!this.hidden&&this.loadedGeneration===f.session.snapshot().generation&&!this.data.loading&&!this.data.saving&&!this.data.checkingNetwork},
  editable(){return this.browsable()&&!this.data.pending&&!this.data.ordinaryDraftConflict&&!this.data.ordinaryDraftBlocked&&!this.data.ordinaryDraftLocalConflict},
  comparisonFields(value){return{comparisonEnabled:!!value,comparisonMode:value&&value.mode==='CUSTOM'?'CUSTOM':'PREVIOUS_EQUAL_DAYS',referenceFrom:value&&value.date_from||'',referenceTo:value&&value.date_to||''}},
  comparisonChoice(){return this.data.comparisonEnabled?{mode:this.data.comparisonMode,...(this.data.comparisonMode==='CUSTOM'?{date_from:this.data.referenceFrom,date_to:this.data.referenceTo}:{})}:undefined},
  compareToggle(e){if(!this.editable()||!this.data.access.can_generate||!this.data.unit||!this.data.unit.can_generate)return;this.setData({comparisonEnabled:e.detail.value===true,preview:null});this.rememberSelection();return this.readPreview()},
  compareMode(e){if(!this.editable())return;const mode=e.currentTarget.dataset.mode;if(!['PREVIOUS_EQUAL_DAYS','CUSTOM'].includes(mode))return;this.setData({comparisonMode:mode,preview:null});this.rememberSelection();return this.readPreview()},
  referenceDate(e){if(!this.editable())return;const key=e.currentTarget.dataset.field;if(!['referenceFrom','referenceTo'].includes(key))return;this.setData({[key]:e.detail.value,preview:null});this.rememberSelection();return this.readPreview()},
  rememberSelection(){this.formSelection={aiTab:this.data.aiTab===true,mode:this.data.mode,unitId:this.data.unitId,batchId:this.data.batchId,dateFrom:this.data.dateFrom,dateTo:this.data.dateTo,...(this.data.comparisonEnabled?{comparison:this.comparisonChoice()}:{})}},
  selectUnit(id){const unit=this.catalog.unit_options.find(row=>row.unit_id===id)||null;this.setData({unit,unitId:unit?unit.unit_id:'',unitIndex:unit?this.catalog.unit_options.indexOf(unit):-1,preview:null,previewError:''})},
  selectBatch(id){const batch=this.catalog.batch_options.find(row=>row.batch_id===id);this.setData({batchId:batch?batch.batch_id:'',batchIndex:batch?this.catalog.batch_options.indexOf(batch):-1})},
  unit(e){if(!this.browsable()||!this.data.pending&&!this.editable())return;const row=this.data.units[Number(e.detail.value)];if(!row)return;this.selectUnit(row.unit_id);this.rememberSelection();this.readReports();if(!this.data.pending)this.readPreview()},
  batch(e){if(!this.browsable())return;const row=this.data.batches[Number(e.detail.value)];if(row){this.selectBatch(row.batch_id);this.rememberSelection();this.readReports()}},
  mode(e){if(!this.browsable()||!this.data.pending&&!this.editable())return;const mode=e.currentTarget.dataset.mode;if(this.data.aiTab&&['POND','BATCH'].includes(mode)){this.aiTabWanted=false;this.setData({aiTab:false});this.rememberSelection()}if(!['POND','BATCH'].includes(mode)||mode===this.data.mode)return;this.previewRequest=(this.previewRequest||0)+1;this.setData({mode,preview:null,previewError:'',previewLoading:false});this.rememberSelection();this.readReports();if(mode==='POND'&&!this.data.pending)return this.readPreview()},
  date(e){if(!this.editable()||!this.data.access.can_generate||!this.data.unit||!this.data.unit.can_generate)return;const field=e.currentTarget.dataset.field;if(!['dateFrom','dateTo'].includes(field))return;this.setData({[field]:e.detail.value,preview:null});this.rememberSelection();return this.readPreview()},
  filter(){return this.data.mode==='BATCH'?{report_type:'BATCH',batch_id:this.data.batchId}:{report_type:'POND_PERIOD',unit_id:this.data.unitId}},
  async readPreview(){
   const scope=f.session.snapshot(),sequence=this.sequence,request=this.previewRequest=(this.previewRequest||0)+1,unit=this.data.unit,from=this.data.dateFrom,to=this.data.dateTo
   this.setData({preview:null,previewError:'',previewLoading:false});if(!unit||!unit.can_generate||!this.data.access.can_generate||!s.date(from)||!s.date(to)||from>to)return
   let comparison;try{comparison=s.selection(this.comparisonChoice())}catch(error){this.setData({previewError:f.displayError(error)});return}
   const selectionKey=JSON.stringify(comparison),active=()=>this.current(scope,sequence)&&request===this.previewRequest&&this.data.mode==='POND'&&this.data.unitId===unit.unit_id&&from===this.data.dateFrom&&to===this.data.dateTo&&JSON.stringify(this.comparisonChoice())===selectionKey
   this.setData({previewLoading:true})
   try{const value=await api.preview({report_type:'POND_PERIOD',unit_id:unit.unit_id,date_from:from,date_to:to,...(Number.isSafeInteger(unit.timezone_version)?{expected_timezone_version:unit.timezone_version}:{}),...(comparison?{comparison_mode:comparison.mode,...(comparison.mode==='CUSTOM'?{reference_date_from:comparison.date_from,reference_date_to:comparison.date_to}:{})}:{})});if(active()){if(comparison&&!value.comparison)throw Error('对比期范围未完整读取，请重新读取');this.setData({preview:{...value,...(value.current_period?{currentPeriodLabel:s.at(value.current_period.time_from,value.current_period.time_zone)+' 至 '+s.at(value.current_period.time_to,value.current_period.time_zone)+'（不含末界）'}:{}),...(value.comparison?{comparisonLabel:s.at(value.comparison.time_from,value.comparison.time_zone)+' 至 '+s.at(value.comparison.time_to,value.comparison.time_zone)+'（不含末界）'}:{})}})}}catch(error){if(active()){if([401,403].includes(error.status)){this.fail(error,scope,sequence);return}this.setData({previewError:f.displayError(error)})}}finally{if(active())this.setData({previewLoading:false})}
  },
  async generate(){if(this.data.mode!=='POND'||!this.editable()||!this.data.access.can_generate||!f.permissions()['reports.generate'])return;const scope=f.session.snapshot(),sequence=this.sequence;this.setData({checkingNetwork:true,error:''});try{if(await s.knownOffline(wx)){if(this.current(scope,sequence))this.setData({notice:'当前离线，表单已保留；联网后再提交'});return}if(!this.current(scope,sequence))return;const body=s.generate(this.data.unit,this.data.dateFrom,this.data.dateTo,f.uuid(),this.comparisonChoice());this.command={body};this.ordinaryCreatedCommandId=body.client_command_id;f.session.save(commandKey,this.command);this.setData({pending:true});return this.retry()}catch(error){if(this.current(scope,sequence))this.setData({error:f.displayError(error)})}finally{if(this.current(scope,sequence))this.setData({checkingNetwork:false})}},
  continueSave(){return this.retry(true)},
  async retry(continueOriginal=false){const explicit=continueOriginal===true,command=this.command,scope=f.session.snapshot(),sequence=this.sequence;if(!command||this.hidden||this.loadedGeneration!==scope.generation||this.data.saving||!this.data.access.can_generate||!f.permissions()['reports.generate']||this.data.commandBlocked)return
   const active=()=>{const now=f.session.snapshot();return this.current(scope,sequence)&&now.userId===scope.userId&&now.organizationId===scope.organizationId&&now.token===scope.token},held=()=>{const durable=f.session.load(commandKey,null);if(durable&&JSON.stringify(durable.body)!==JSON.stringify(command.body))throw Error('本机已有另一笔待办，已保留全部原请求，请重新读取')}
   this.setData({saving:true,continuing:explicit,error:''});const checking=command.attempted===true;let submitted=false;try{let result=null
    if(explicit&&await s.knownOffline(wx)){if(active())this.setData({notice:'当前离线，原请求仍保留；联网后再继续'});return}if(!active())return
    if(checking||explicit){try{result=s.created(await api.receipt(command.body.client_command_id));if(!active())return}catch(error){if(!active())return;if(!explicit||error.status!==404||error.reason_code!=='RESOURCE_NOT_FOUND')throw error}}
    if(!result){if(explicit){const catalog=await api.options();if(!active())return;const target=catalog.unit_options.find(row=>row.unit_id===command.body.unit_id);if(!catalog.permissions.can_generate||!target||!target.can_generate)throw Error('原塘口当前没有生成权限，原请求仍保留，请核对权限后重新读取')}
     held();if(!active())return;command.attempted=true;f.session.save(commandKey,command);submitted=true;result=await api.generate(command.body)}if(!active())return;held()
    quota.invalidate();this.clearOrdinaryDraft();f.session.save(commandKey,null);this.command=null;this.setData({pending:false,notice:'生成请求已提交'})
    if(this.data.access.can_read)f.route('/pages/reports/detail/index'+f.query({id:result.report_id,job_id:result.job_id}));else this.setData({notice:'生成请求已提交，任务将在后台完成'})
   }catch(error){if(!active()&&!f.sessionExpired(error,scope))return;if([401,403].includes(error.status)){this.fail(error,scope,sequence);return}if(explicit&&submitted&&(error.status===422&&error.reason_code==='VALIDATION_FAILED'||error.status===409&&error.reason_code==='VERSION_CONFLICT')){try{held();const key='quality-report-rejected-command:'+command.body.client_command_id,previous=f.session.load(key,null);if(previous&&JSON.stringify(previous.command.body)!==JSON.stringify(command.body))throw Error('原失败记录不一致');if(!previous)f.session.save(key,{command:JSON.parse(JSON.stringify(command)),status:error.status,reason_code:error.reason_code,message:f.displayError(error),owner_user_id:scope.userId,owner_organization_id:scope.organizationId});f.session.save(commandKey,null);this.command=null;this.setData({pending:false,...(error.status===409?{ordinaryDraftConflict:true}:{}),error:f.displayError(error),notice:error.status===409?'当前资料或设置已有新版本，原失败记录与填写内容已保留；请重新读取并人工核对':'本次保存已明确拒绝，原失败记录与填写内容已保留；修改后可重新保存'})}catch(_){this.setData({error:'原拒绝结果暂未完整保存在本机，原请求仍保留，请稍后重试'})}return}if(!checking&&!explicit&&s.known(error)){try{f.session.save(commandKey,null);this.command=null;this.setData({pending:false})}catch(_){this.setData({error:'原请求状态尚未保存在本机，请继续核对原结果'});return}}this.setData({...(explicit&&error.status===404?{commandBlocked:true}:{}),error:explicit?'本次保存尚未完成：'+f.displayError(error)+'；原编号与内容仍保留':checking?'原结果尚未核对：'+f.displayError(error)+'；原请求仍保留':f.displayError(error)})}finally{if(active())this.setData({saving:false,continuing:false})}
  },
  open(e){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation||!this.data.access.can_read)return;const row=this.reports.rows.find(item=>item.report_id===e.currentTarget.dataset.id);if(row)f.route('/pages/reports/detail/index'+f.query({id:row.report_id}))},
  // AI 分析报告：公司开通后才出现第三个切换项；没开通或读不到时页面保持原样
  async readAi(scope=f.session.snapshot(),sequence=this.sequence){
   const request=this.aiRequest=(this.aiRequest||0)+1,active=()=>this.current(scope,sequence)&&request===this.aiRequest
   if(this.data.access.can_read!==true){this.aiData=null;this.setData({aiEnabled:false,aiTab:false,aiGroups:[],aiEmpty:false,aiError:''});return}
   let raw=null;this.setData({aiLoading:true})
   try{raw=await api.aiReports();if(!active())return;const view=ai.aiReportView(raw);this.aiData=view
    this.setData({aiEnabled:view.enabled,aiCanDownload:view.canDownload,aiGroups:this.aiRows(),aiEmpty:view.empty,aiError:'',aiTab:view.enabled&&(this.data.aiTab||this.aiTabWanted===true)})
   }catch(error){if(!active())return
    if(error&&error.status===401){this.fail(error,scope,sequence);return}
    // 没有权限或接口还没有：当作没开通，不提示
    if(error&&[403,404].includes(error.status)){this.aiData=null;this.setData({aiEnabled:false,aiTab:false,aiGroups:[],aiEmpty:false,aiError:''});return}
    this.aiData=null;if(raw&&raw.enabled===true||this.data.aiEnabled){this.setData({aiEnabled:true,aiGroups:[],aiEmpty:false,aiError:f.displayError(error)})}
   }finally{if(active())this.setData({aiLoading:false})}
  },
  aiMode(){if(!this.browsable()||!this.data.aiEnabled)return;this.aiTabWanted=true;this.setData({aiTab:true});this.rememberSelection();return this.readAi()},
  retryAi(){if(!this.browsable())return;return this.readAi()},
  // 每个基地先露最近三份，点“展开全部”看其余的（和保险公司的报告页一样）
  aiRows(){const open=this.aiOpened||(this.aiOpened=new Set());return (this.aiData?this.aiData.groups:[]).map(group=>({...group,rows:open.has(group.key)?group.rows:group.rows.slice(0,3),total:group.rows.length>3?group.rows.length:0,expanded:open.has(group.key)}))},
  aiMore(e){const key=e.currentTarget.dataset.key;if(!this.aiRows().some(group=>group.key===key))return;if(!this.aiOpened.delete(key))this.aiOpened.add(key);this.setData({aiGroups:this.aiRows()})},
  aiView(e){return this.readAiPdf(e.currentTarget.dataset.asset,'VIEW')},aiDownload(e){return this.readAiPdf(e.currentTarget.dataset.asset,'DOWNLOAD')},
  async readAiPdf(assetId,purpose){const view=this.aiData,scope=f.session.snapshot(),sequence=this.sequence
   if(this.hidden||this.data.aiOpening||this.loadedGeneration!==scope.generation||!['VIEW','DOWNLOAD'].includes(purpose)||!ai.findAsset(view,assetId)||purpose==='DOWNLOAD'&&!view.canDownload)return
   const active=()=>this.current(scope,sequence)&&this.aiData===view;this.setData({aiOpening:assetId,error:''})
   try{const file=await f.files.download(assetId,{purpose,scope,active});if(!active())return;await new Promise((resolve,reject)=>wx.openDocument({filePath:file,fileType:'pdf',showMenu:purpose==='DOWNLOAD',success:resolve,fail:()=>reject(Error('报告PDF暂时无法打开，请重新读取后重试'))}))}catch(error){if(active()){if(['MEDIA_ACCESS_INVALID','MEDIA_ACCESS_EXPIRED'].includes(error.reason_code)||![401,403].includes(error.status))this.setData({error:f.displayError(error)});else this.fail(error,scope,sequence)}}finally{if(active())this.setData({aiOpening:''})}
  },
  materials(){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation||!this.data.access.can_read_lab&&!this.data.access.can_edit_lab)return;f.route('/pages/reports/materials/index'+f.query(this.data.mode==='BATCH'?{batch_id:this.data.batchId}:{unit_id:this.data.unitId}))}
 }
})
// 登录、公司或权限变了：列表也一起清掉
const clear=page.clear;page.clear=function(message){this.makeList();clear.call(this,message)}
Page(page)
