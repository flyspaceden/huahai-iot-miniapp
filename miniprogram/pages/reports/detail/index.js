const f=require('../../../services/farm'),s=require('../../../services/reports'),v=require('../../../services/report-view')
const {createRulePage}=require('../../../services/rule-page'),api=s.createReports(f.api)
const definition=createRulePage(f,{
 data:{report:null,version:null,access:{},view:null,versions:[],versionIndex:-1,versionLoading:false,versionError:'',versionMore:false,versionCursor:null,selectedVersion:0,job:null,jobError:'',downloading:false,channels:[],channelLimit:20,channelIndex:-1,days:[],dayLimit:15,dayIndex:0,evidence:[],evidenceLimit:30,opened:{},viewLimits:{}},
 onLoad(options){this.id=options.id;this.selectedVersion=/^[1-9]\d*$/.test(options.version||'')?Number(options.version):0;this.routeJob=s.identifier(options.job_id)?options.job_id:null},
 load:async function(scope,sequence){
  this.rawVersion=null;if(!s.identifier(this.id))throw Error('缺少报告标识，请从养殖报告重新进入')
  const value=await api.detail(this.id,this.selectedVersion);if(!this.current(scope,sequence))return
  if(!value.permissions.can_read)throw Object.assign(Error('暂无这份报告的查看权限'),{status:403})
  this.rawVersion=value.version;const view=value.version?v.body(value.version):null;this.setData({report:value.report,access:value.permissions,selectedVersion:this.selectedVersion,view,opened:view?view.defaultSections:{},channels:value.version&&view.defaultSections.monitoring?v.channels(value.version,this.data.channelLimit):[],version:value.version?{version:value.version.version,title:value.version.title}:null})
  await this.readVersions(scope,sequence)
  if(!this.current(scope,sequence))return
  const jobId=value.report.current_job_id||value.report.last_job_id||this.routeJob
  if(jobId&&!this.selectedVersion){this.jobId=jobId;this.pollCount=0;await this.readJob(scope,sequence)}
 },methods:{
  async readVersions(scope=f.session.snapshot(),sequence=this.sequence,cursor=''){
   const request=this.versionRequest=(this.versionRequest||0)+1,active=()=>this.current(scope,sequence)&&request===this.versionRequest
   if(!cursor){this.versionCursors=new Set();this.setData({versions:[],versionMore:false,versionCursor:null})}this.setData({versionLoading:true,versionError:''})
   try{if(cursor&&this.versionCursors.has(cursor))throw Error('版本分页没有继续，请重新读取');const value=await api.versions(this.id,cursor);if(!active())return;if(cursor)this.versionCursors.add(cursor)
    const rows=value.items.map(row=>({version:row.version,label:'第'+row.version+'版 · '+row.date_from+' 至 '+row.date_to+' · '+s.at(row.created_at,row.time_zone)})),versions=cursor?this.data.versions.concat(rows.filter(row=>!this.data.versions.some(old=>old.version===row.version))):rows
    this.setData({versions,versionIndex:versions.findIndex(row=>row.version===(this.rawVersion||{}).version),versionMore:value.has_more,versionCursor:value.next_cursor})
   }catch(error){if(active()){if([401,403].includes(error.status)){this.fail(error,scope,sequence);return}this.setData({versionError:f.displayError(error)})}}finally{if(active())this.setData({versionLoading:false})}
  },
  moreVersions(){if(!this.data.versionLoading&&this.data.versionMore)return this.readVersions(f.session.snapshot(),this.sequence,this.data.versionCursor)},
  selectVersion(e){if(this.hidden||this.data.loading||this.data.downloading)return;const row=this.data.versions[Number(e.detail.value)];if(row){this.stopPoll();this.selectedVersion=row.version;return this.reload()}},
  latest(){if(this.hidden||this.data.loading||this.data.downloading)return;this.stopPoll();this.selectedVersion=0;return this.reload()},
  async readJob(scope=f.session.snapshot(),sequence=this.sequence){
   if(!this.jobId)return;const id=this.jobId,active=()=>this.current(scope,sequence)&&id===this.jobId
   try{const value=await api.job(id,this.id);if(!active())return;this.setData({job:value,jobError:''});if(value.status==='SUCCEEDED'&&this.appliedJob!==id+':'+value.version&&(!this.rawVersion||!this.selectedVersion&&this.rawVersion.version!==value.version)){this.appliedJob=id+':'+value.version;this.stopPoll();return this.reload()}
    if(['PENDING','RUNNING'].includes(value.status)&&++this.pollCount<=60){this.stopPoll();this.pollTimer=s.later(()=>{this.pollTimer=null;if(active())this.readJob(scope,sequence)},3000)}
   }catch(error){if(active()){if([401,403].includes(error.status)){this.fail(error,scope,sequence);return}this.setData({jobError:f.displayError(error)})}}
  },
  refresh(){if(this.hidden||this.data.loading||this.data.downloading)return;this.stopPoll();return this.reload()},stopPoll(){if(this.pollTimer){s.cancel(this.pollTimer);this.pollTimer=null}},
  toggle(e){if(this.hidden||!this.rawVersion)return;const key=e.currentTarget.dataset.key;if(!['production','monitoring','water','alerts','lab','narrative','evidence','versions','hashes','photos'].includes(key))return;const opened={...this.data.opened,[key]:!this.data.opened[key]};this.setData({opened});if(opened.monitoring)this.setData({channels:v.channels(this.rawVersion,this.data.channelLimit)});if(opened.evidence)this.setData({evidence:v.evidence(this.rawVersion,this.data.evidenceLimit)})},
  moreSummary(e){if(this.hidden||!this.rawVersion)return;const key=e.currentTarget.dataset.key;if(!['lab','issues','water','narrative','alerts','aggregate','limitations'].includes(key))return;const viewLimits={...this.data.viewLimits,[key]:(this.data.viewLimits[key]||(key==='narrative'?10:20))+20};this.setData({viewLimits,view:v.body(this.rawVersion,viewLimits)})},
  moreClauses(e){if(this.hidden||!this.rawVersion)return;const index=Number(e.currentTarget.dataset.index);if(!Number.isInteger(index)||!this.rawVersion.summary.lab.results[index])return;const clauses={...(this.data.viewLimits.clauses||{})};clauses[index]=(clauses[index]||20)+20;const viewLimits={...this.data.viewLimits,clauses};this.setData({viewLimits,view:v.body(this.rawVersion,viewLimits)})},
  moreChannels(){if(this.hidden||!this.rawVersion)return;const limit=this.data.channelLimit+20;this.setData({channelLimit:limit,channels:v.channels(this.rawVersion,limit)})},
  channel(e){if(this.hidden||!this.rawVersion)return;const index=Number(e.currentTarget.dataset.index);if(!Number.isInteger(index)||!this.rawVersion.summary.monitoring.channels[index])return;this.setData({channelIndex:this.data.channelIndex===index?-1:index,dayLimit:15,dayIndex:0,days:v.days(this.rawVersion,index,15)})},
  selectDay(e){if(this.hidden||!this.rawVersion)return;const index=Number(e.detail.value);if(Number.isInteger(index)&&this.data.days[index])this.setData({dayIndex:index})},
  moreDays(){if(this.hidden||!this.rawVersion||this.data.channelIndex<0)return;const limit=this.data.dayLimit+15;this.setData({dayLimit:limit,days:v.days(this.rawVersion,this.data.channelIndex,limit)})},
  moreEvidence(){if(this.hidden||!this.rawVersion)return;const limit=this.data.evidenceLimit+30;this.setData({evidenceLimit:limit,evidence:v.evidence(this.rawVersion,limit)})},
  source(e){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation||!this.rawVersion)return;const row=this.rawVersion.evidence.find(item=>item.id===e.currentTarget.dataset.id),route=s.evidenceRoute(row);if(route)f.route(route)},
  materials(){if(this.hidden||!this.data.report||!this.data.access.can_read_lab&&!this.data.access.can_edit_lab)return;f.route('/pages/reports/materials/index'+f.query(this.data.report.report_type==='BATCH'?{batch_id:this.data.report.batch_id}:{unit_id:this.data.report.unit_id}))},
  openPdf(){return this.readPdf('VIEW')},download(){return this.readPdf('DOWNLOAD')},
  async readPdf(purpose){const raw=this.rawVersion,scope=f.session.snapshot(),sequence=this.sequence;if(this.hidden||!raw||this.data.downloading||!['VIEW','DOWNLOAD'].includes(purpose)||(purpose==='DOWNLOAD'?!this.data.access.can_download:!this.data.access.can_read)||this.loadedGeneration!==scope.generation)return
   const active=()=>this.current(scope,sequence)&&this.rawVersion===raw;this.setData({downloading:true,error:''})
   try{const file=await f.files.download(raw.asset_id,{purpose,scope,active});if(!active())return;await new Promise((resolve,reject)=>wx.openDocument({filePath:file,fileType:'pdf',showMenu:purpose==='DOWNLOAD',success:resolve,fail:()=>reject(Error('报告PDF暂时无法打开，请重新读取后重试'))}))}catch(error){if(active()){if(['MEDIA_ACCESS_INVALID','MEDIA_ACCESS_EXPIRED'].includes(error.reason_code))this.setData({error:f.displayError(error)});else this.fail(error,scope,sequence)}}finally{if(active())this.setData({downloading:false})}
  }
 }
})
const hide=definition.onHide,clear=definition.clear
definition.onHide=function(){this.stopPoll();hide.call(this)}
definition.clear=function(message){this.stopPoll();this.rawVersion=null;clear.call(this,message)}
Page(definition)
