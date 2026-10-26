const {displayError}=require('../../services/labels')
const f=require('../../services/farm')
const {createRulePage}=require('../../services/rule-page')
const {createRuleCenter}=require('../../services/rule-center')
const s=require('../../services/rule-imports'),api=createRuleCenter(f.api),commandKey=id=>'rule-import-detail-command:v1:'+id
Page(createRulePage(f,{
 ordinaryDraft:{pendingKey(){return commandKey(this.importId)},
  key(){return 'ordinary-form:import-detail:'+this.importId},prepare(fields){this.pageNo=fields.pageNo;this.segmentOffset=fields.segmentOffset},
  base(){return {id:this.importId,version:this.data.document?this.data.document.version:0}},versionText:v=>'资料第'+v.version+'版',
  capture(){return this.data.document?{pageNo:this.pageNo||1,segmentOffset:this.segmentOffset||0,reason:this.data.reason,selected:Object.values(this.selected&&this.selected.values||{}).map(row=>({segment_id:row.segment_id,page_no:row.page_no||null}))}:null},
  allowed(){return s.canEdit(f)&&this.data.access.can_edit===true&&!!this.data.document},
  restore(fields){this.selected={generation:f.session.snapshot().generation,values:Object.fromEntries(fields.selected.map(row=>[row.segment_id,row]))};this.setData({reason:fields.reason,selectedCount:fields.selected.length});if(this.pageSegments)this.showSegments()},
  async rebase(fields,active){if(!fields.selected.length)return fields;if(fields.selected.some(row=>!Number.isInteger(row.page_no)||row.page_no<1||row.page_no>this.data.document.page_count))throw Error('原选段的分页依据已变化，请清空选段后重新选择');const ids=new Set(fields.selected.map(row=>row.segment_id));for(const pageNo of new Set(fields.selected.map(row=>row.page_no))){const value=await api.importPage(this.importId,pageNo);if(!active())return fields;if(value.import_id!==this.importId||value.page_no!==pageNo||!Array.isArray(value.segments))throw Error('原文分页未完整读取');for(const row of value.segments)ids.delete(row.segment_id)}if(ids.size)throw Error('部分原文片段已变化，请清空选段后重新选择');return fields},
  watch:['page','segmentBatch','select','clearSelection','input'],commits:['create','task']
 },

 data:{document:null,access:{},pageNo:1,pageIndex:0,pages:[],segments:[],segmentOffset:0,segmentHasMore:false,selectedCount:0,candidates:[],reason:'',pending:false,opening:false},
 onLoad(options){this.importId=options.id||'';this.pageNo=1},
 load:async function(scope,sequence){
  s.requireRead(f);if(!this.importId)throw Error('请选择资料')
  const row=s.document(await api.import(this.importId));if(!this.current(scope,sequence))return
  if(row.import_id!==this.importId||!row.permissions||!Array.isArray(row.candidates))throw Error('资料详情未完整读取')
  if(!this.selected||this.selected.generation!==scope.generation)this.selected={generation:scope.generation,values:{}}
  this.command=f.session.load(commandKey(this.importId),null)
  if(this.command&&this.command.kind==='candidate')this.selected={generation:scope.generation,values:Object.fromEntries(this.command.body.segment_ids.map(segment_id=>[segment_id,{segment_id}]))}
  const pageNo=Math.min(this.pageNo||1,Math.max(1,row.page_count||1));this.pageNo=pageNo;this.setData({document:row,access:row.permissions,candidates:row.candidates.map(item=>({...item,stateText:s.names[item.state]||'状态待核对'})),pages:Array.from({length:row.page_count||0},(_,i)=>'第'+(i+1)+'页'),pageNo,pageIndex:pageNo-1,selectedCount:Object.keys(this.selected.values).length,pending:!!this.command,reason:this.command&&this.command.body.reason||'',notice:this.command?'上次操作结果待确认，请继续原请求。':''})
  if(row.state==='READY'&&row.page_count){const page=await api.importPage(this.importId,pageNo);if(!this.current(scope,sequence))return;if(page.import_id!==this.importId||page.page_no!==pageNo||!Array.isArray(page.segments))throw Error('本页原文未完整读取');this.pageSegments=page.segments;this.segmentOffset=Math.min(this.segmentOffset||0,Math.max(0,Math.floor((page.segments.length-1)/20)*20));this.showSegments()}
 },
 methods:{
  editable(){return !this.hidden&&this.loadedGeneration===f.session.snapshot().generation&&!this.data.loading&&!this.data.saving&&!this.data.pending&&s.canEdit(f)&&this.data.access.can_edit===true},
  page(e){if(this.hidden||this.data.loading||this.data.saving||this.loadedGeneration!==f.session.snapshot().generation)return;const index=Number(e.detail.value);if(!Number.isInteger(index)||!this.data.pages[index])return;this.pageNo=index+1;this.segmentOffset=0;return this.reload()},
  showSegments(){const offset=this.segmentOffset||0;this.setData({segments:this.pageSegments.slice(offset,offset+20).map(item=>({...item,checked:!!this.selected.values[item.segment_id]})),segmentOffset:offset,segmentHasMore:offset+20<this.pageSegments.length})},
  segmentBatch(e){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation||this.data.loading||this.data.saving||!s.canRead(f))return;const direction=e.currentTarget.dataset.back==='1'?-20:20,next=(this.segmentOffset||0)+direction;if(next<0||next>=this.pageSegments.length)return;this.segmentOffset=next;this.showSegments()},
  select(e){if(!this.editable())return;const ids=e.detail.value;if(!Array.isArray(ids)||ids.some(id=>!this.data.segments.some(row=>row.segment_id===id)))return;const values={...this.selected.values};for(const row of this.data.segments){if(ids.includes(row.segment_id))values[row.segment_id]={...row,page_no:this.pageNo};else delete values[row.segment_id]}if(Object.keys(values).length>16){this.setData({error:'每条候选最多选择16段原文'});return}this.selected.values=values;this.setData({segments:this.data.segments.map(row=>({...row,checked:!!values[row.segment_id]})),selectedCount:Object.keys(values).length})},
  clearSelection(){if(!this.editable())return;this.selected.values={};this.setData({segments:this.data.segments.map(row=>({...row,checked:false})),selectedCount:0})},
  input(e){if(this.editable())this.setData({reason:e.detail.value})},
  async create(){if(!this.editable()||this.data.document.state!=='READY')return;const ids=Object.keys(this.selected.values);if(!ids.length){this.setData({error:'请先选择原文片段'});return}this.command={kind:'candidate',body:{client_command_id:f.uuid(),segment_ids:ids}};f.session.save(commandKey(this.importId),this.command);this.setData({pending:true});return this.retry()},
  async task(e){if(!this.editable())return;const kind=e.currentTarget.dataset.kind;if(!['extract','cancel'].includes(kind)||!this.data.document[kind==='extract'?'can_retry':'can_cancel'])return;if(!this.data.reason.trim()){this.setData({error:'请填写操作原因'});return}this.command={kind,body:{client_command_id:f.uuid(),expected_version:this.data.document.version,reason:this.data.reason.trim()}};f.session.save(commandKey(this.importId),this.command);this.setData({pending:true});return this.retry()},
  async retry(){const scope=f.session.snapshot(),sequence=this.sequence,command=this.command;if(!command||this.hidden||this.loadedGeneration!==scope.generation||this.data.saving||!s.canEdit(f)||!this.data.access.can_edit)return;this.setData({saving:true,error:''})
   try{const value=await (command.kind==='candidate'?api.createCandidate(this.importId,command.body):command.kind==='extract'?api.extractImport(this.importId,command.body):api.cancelImport(this.importId,command.body));if(!this.current(scope,sequence))return
    if(command.kind==='candidate'){const row=s.candidate(value);if(row.import_id!==this.importId||row.version!==1||row.state!=='NEEDS_REVIEW')throw Error('候选回执待确认，请继续原请求');this.clearOrdinaryDraft();f.session.save(commandKey(this.importId),null);this.command=null;this.selected.values={};this.setData({pending:false,selectedCount:0});f.route('/pages/alertImportCandidate/index'+f.query({id:row.candidate_id}))}
    else{const row=s.document(value);if(row.import_id!==this.importId||row.version!==command.body.expected_version+1)throw Error('任务回执待确认，请继续原请求');this.clearOrdinaryDraft();f.session.save(commandKey(this.importId),null);this.command=null;await this.reload()}
   }catch(error){if(!this.current(scope,sequence)&&!f.sessionExpired(error,scope))return;if([401,403].includes(error.status)){this.fail(error,scope,sequence);return}if(s.known(error)){f.session.save(commandKey(this.importId),null);this.command=null;this.setData({pending:false})}this.setData({error:displayError(error)})}finally{if(this.current(scope,sequence))this.setData({saving:false})}
  },
  open(e){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation||!s.canRead(f))return;const row=this.data.candidates.find(item=>item.candidate_id===e.currentTarget.dataset.id);if(row)f.route('/pages/alertImportCandidate/index'+f.query({id:row.candidate_id}))},
  async original(){const scope=f.session.snapshot(),sequence=this.sequence;if(this.hidden||this.loadedGeneration!==scope.generation||!s.canRead(f)||!this.data.document||this.data.opening)return;this.setData({opening:true,error:''});try{const value=await f.api.post('/media/'+encodeURIComponent(this.data.document.asset_id)+'/access-url',{purpose:'VIEW'});if(!this.current(scope,sequence))return;if(typeof value.url!=='string')throw Error('原件链接未完整读取');const file=await new Promise((resolve,reject)=>wx.downloadFile({url:f.mediaUrl(value.url),success:r=>r.statusCode===200?resolve(r.tempFilePath):reject(Object.assign(Error('原件访问已失效，请重新读取'),{status:r.statusCode})),fail:reject}));if(!this.current(scope,sequence))return;await new Promise((resolve,reject)=>wx.openDocument({filePath:file,fileType:'pdf',showMenu:true,success:resolve,fail:reject}))}catch(error){this.fail(error,scope,sequence)}finally{if(this.current(scope,sequence))this.setData({opening:false})}}
 }
}))
