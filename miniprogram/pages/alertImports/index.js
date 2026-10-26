const {displayError}=require('../../services/labels')
const f=require('../../services/farm')
const {createRulePage}=require('../../services/rule-page')
const {createRuleCenter}=require('../../services/rule-center')
const s=require('../../services/rule-imports'),api=createRuleCenter(f.api),commandKey='rule-import-upload-command:v1'
Page(createRulePage(f,{
 ordinaryDraft:{pendingKey(){return commandKey},
  nativeSelection:true,key(){return 'ordinary-form:import-upload'},base(){return {version:0}},versionText:()=> '本次上传',
  capture(){return this.data.file||this.data.title?{file:this.data.file,title:this.data.title}:null},
  allowed(fields){const scope=f.session.snapshot();return s.canEdit(f)&&this.data.access.can_edit===true&&(!fields.file||fields.file.owner_user_id===scope.userId&&fields.file.owner_organization_id===scope.organizationId)},
  restore(fields){this.setData({file:fields.file,title:fields.title})},watch:['input','choose'],commits:['save']
 },

 data:{imports:[],access:{},hasMore:false,cursor:'',nextCursor:null,file:null,title:'',selecting:false,pending:false},
 load:async function(scope,sequence){
  s.requireRead(f)
  const value=await api.imports(this.importCursor||'');if(!this.current(scope,sequence))return
  if(!Array.isArray(value.items)||!value.permissions||typeof value.has_more!=='boolean')throw Error('资料列表未完整读取，请重新读取')
  this.command=f.session.load(commandKey,null)
  this.setData({imports:value.items.map(s.document),access:value.permissions,hasMore:value.has_more,nextCursor:value.next_cursor,cursor:this.importCursor||'',pending:!!this.command,...(this.command?{file:this.command.file,title:this.command.title,notice:'上次上传或保存结果待确认，请继续原请求。'}:{})})
 },
 methods:{
  editable(){return !this.hidden&&this.loadedGeneration===f.session.snapshot().generation&&!this.data.loading&&!this.data.saving&&!this.data.selecting&&!this.data.pending&&s.canEdit(f)&&this.data.access.can_edit===true},
  input(e){if(this.editable())this.setData({title:e.detail.value})},
  async choose(){
   if(!this.editable())return
   const scope=f.session.snapshot(),sequence=this.sequence;this.setData({selecting:true,error:''})
   try{const result=await new Promise((resolve,reject)=>wx.chooseMessageFile({count:1,type:'file',extension:['pdf'],success:resolve,fail:reject}));if(!this.current(scope,sequence))return
    if(!result.tempFiles||result.tempFiles.length!==1)throw Error('请选择一份PDF')
    const file=result.tempFiles[0];if(!/\.pdf$/i.test(file.name)||!Number.isSafeInteger(file.size)||file.size<=0||file.size>20_000_000)throw Error('请选择20MB以内的PDF')
    const saved=await f.files.save(file.path,file.name,file.size,'application/pdf',scope);if(!this.current(scope,sequence))return
    this.setData({file:saved,title:file.name})
   }catch(error){if(this.current(scope,sequence)&&!String(error.errMsg||error.message||'').includes('cancel'))this.fail(error,scope,sequence)}finally{if(this.current(scope,sequence))this.setData({selecting:false})}
  },
  async save(){if(!this.editable())return;try{if(!this.data.file||!this.data.title.trim())throw Error('请选择PDF并填写资料名称');this.command={file:this.data.file,title:this.data.title.trim(),client_command_id:f.uuid(),asset_id:null};f.session.save(commandKey,this.command);this.setData({pending:true});return this.retry()}catch(error){this.setData({error:displayError(error)})}},
  async retry(){
   const scope=f.session.snapshot(),sequence=this.sequence,command=this.command
   if(!command||this.hidden||this.loadedGeneration!==scope.generation||this.data.saving||!s.canEdit(f)||!this.data.access.can_edit)return
   this.setData({saving:true,error:''})
   try{
    if(!command.asset_id){const result=await f.files.upload(command.file,'alert_rule_import');if(!this.current(scope,sequence))return;if(!result||typeof result.asset_id!=='string')throw Error('上传回执待确认，请继续原请求');command.asset_id=result.asset_id;f.session.save(commandKey,command)}
    const row=s.document(await api.createImport({client_command_id:command.client_command_id,asset_id:command.asset_id,title:command.title}));if(!this.current(scope,sequence))return
    if(row.asset_id!==command.asset_id||row.version!==1)throw Error('资料回执待确认，请继续原请求')
    this.clearOrdinaryDraft();f.session.save(commandKey,null);this.command=null;this.setData({pending:false,file:null,title:'',notice:'资料已保存，文字提取由本地任务处理。'});f.route('/pages/alertImportDetail/index'+f.query({id:row.import_id}))
   }catch(error){if(!this.current(scope,sequence)&&!f.sessionExpired(error,scope))return;if([401,403].includes(error.status)){this.fail(error,scope,sequence);return}if(s.known(error)){f.session.save(commandKey,null);this.command=null;this.setData({pending:false})}this.setData({error:displayError(error)})}finally{if(this.current(scope,sequence))this.setData({saving:false})}
  },
  open(e){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation||!s.canRead(f))return;const row=this.data.imports.find(item=>item.import_id===e.currentTarget.dataset.id);if(row)f.route('/pages/alertImportDetail/index'+f.query({id:row.import_id}))},
  more(){if(this.data.loading||!this.data.nextCursor||this.hidden)return;this.importCursor=this.data.nextCursor;return this.reload()},first(){if(this.data.loading||this.hidden)return;this.importCursor='';return this.reload()}
 }
}))
