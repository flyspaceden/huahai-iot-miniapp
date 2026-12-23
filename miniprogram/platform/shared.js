const f = require('../services/farm')
const { createList, listQuery, blank } = require('../services/list-view')
const clone = value => JSON.parse(JSON.stringify(value))
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value) ? value : ''
const text = value => value === null || value === undefined || value === '' ? '未提供' : String(value)
const labels = { ACTIVE:'正常',INACTIVE:'停用',SUSPENDED:'暂停',LEFT:'已离开',PENDING:'待处理',APPROVED:'已批准',REJECTED:'已拒绝',APPLIED:'已生效',PENDING_REVIEW:'待审批',ENABLED:'已启用',DISABLED:'已禁用',DRAFT:'草稿',PLATFORM_SUPER_ADMIN:'平台超级管理员',ORG_ADMIN:'机构管理员',STATION_OPERATOR:'基地操作员',INSPECTOR:'检测人员',VIEWER:'只读人员',AUDITOR:'审计人员',REVIEWER:'审核人员',CONTROL_OPERATOR:'设备控制员',AI_ANALYST:'分析人员',COMPANY_ADMIN:'公司超级管理员',MANAGER:'场长',TECHNICIAN:'技术员',FARMER:'养殖员',WAREHOUSE:'仓管员',EQUIPMENT:'设备员',OBSERVER:'只看',PHOTO_MANAGER:'照片管理',SCOPED:'指定资源',ALL_COMPANY:'全公司范围',BACKEND_AND_SCREEN:'后台和大屏',SCREEN_ONLY:'仅大屏',HEALTHY:'正常',OK:'正常',DEGRADED:'降级',UNAVAILABLE:'不可用',UNVERIFIED:'未核验',READY:'就绪',SYNCED:'已同步',STORED:'设备已存储',APPLIED_CONFIG:'设备已应用',PENDING_CONFIGURATION:'待配置',REQUIRES_ADMISSION:'待重新接入',WAITING_DEVICE:'等待设备',RECONFIRMED:'已重新确认',PAUSED:'已暂停',WARNING:'预警',CRITICAL:'紧急',UNKNOWN:'无法判断',MEASURED:'实测',FORECAST:'预测',TEST_ONLY:'测试资料',DEVICE:'现场设备',ADMIN_MANAGED:'后台登记',SUCCESS:'成功',DENIED:'拒绝',FAILED:'失败',CLEAR:'未列出矛盾',NEEDS_REVIEW:'待核对' }
const label = value => labels[value] || (/[\u3400-\u9fff]/.test(String(value || '')) ? String(value) : '待核对')
const roles = value => (Array.isArray(value) ? value : []).map(label).join('、') || '未分配'
function err(error) { const code = String(error && (error.reason_code || error.reasonCode) || ''); const messages = {VERSION_CONFLICT:'资料已有新版，请重新读取后核对。',MFA_REQUIRED:'请先在后台完成多因素认证，再返回办理。',MFA_STEP_UP_REQUIRED:'此操作需要后台多因素核验。',SCOPE_FORBIDDEN:'服务端未允许当前账号访问此范围。',ROLE_FORBIDDEN:'服务端未允许当前角色执行此操作。',AUTH_REQUIRED:'请重新登录平台管理员账号。',CAPABILITY_UNAVAILABLE:'此能力当前未接入。'}; return messages[code] || (f.displayError ? f.displayError(error) : '读取失败，请重试。') }
function query(values) { const parts=Object.keys(values).filter(k=>values[k]!==''&&values[k]!==undefined&&values[k]!==null).map(k=>encodeURIComponent(k)+'='+encodeURIComponent(values[k]));return parts.length?'?'+parts.join('&'):'' }
function snapshot() { return f.session.publicSnapshot() }
function key() { const s=snapshot();return JSON.stringify([s.authMode,s.userId,s.adminUserId,s.organizationId,s.generation]) }
function actor() { const s=snapshot();return s.userId&&s.authMode==='IAM_COOKIE' ? [s.authMode,s.userId,s.adminUserId].join(':') : '' }
// 离开再回来（看完详情返回）留着原来的内容和位置，只在后台重读；换了账号或公司，旧的一眼都不留。
// 办理途中离开过的整页重来，说明办成了没有：填好的表单留着会让人再点一次，办成两份。
// setup 建页面里的长列表：打开页面和清空时各建一次。
function define(initial, loader, setup) {
 const defaults={authorized:false,loading:false,error:'',notice:'',session:{},busy:false,unknown:false,pendingLabel:'',pendingCommandId:'',...initial}
 const reset=(page,more)=>{page.setData({...clone(defaults),...more});if(setup)setup.call(page)}
 const unwatch=page=>{if(page.unsubscribePlatform){page.unsubscribePlatform();page.unsubscribePlatform=null}}
 return {data:clone(defaults),onLoad(options={}){this.params={org:id(options.org),target:id(options.target),kind:options.kind==='SENSOR'?'SENSOR':'GATEWAY',identity:options.identity==='IAM'?'IAM':'WX'};if(setup)setup.call(this)},onShow(){this.hidden=false;return this.reload()},onHide(){unwatch(this);this.hidden=true;this.sequence=(this.sequence||0)+1},onUnload(){this.onHide()},async reload(){
  unwatch(this);const ticket=this.sequence=(this.sequence||0)+1;let opened;this.opening=new Promise(resolve=>{opened=resolve})
  const outcome=this.outcome&&this.outcome.scope===key()?this.outcome.said:null
  if(this.kept===key()&&!this.failed&&!this.working&&!outcome)this.setData({error:'',notice:'',busy:false});else{this.kept='';reset(this,{loading:true})}
  this.failed=false
  try { if(!await f.requirePlatform(this)){if(!this.hidden&&ticket===this.sequence){this.kept='';reset(this,{error:this.data.error})}return}if(this.hidden||ticket!==this.sequence)return;const scope=key();const active=()=>!this.hidden&&ticket===this.sequence&&key()===scope;const guard=()=>{if(!active())throw Error('账号或公司已切换')};const ctx={active,set:patch=>{if(active())this.setData(patch)},admin:(path,options)=>{guard();return f.adminAuth.requestAdmin(path,options)},adminPage:(path,options)=>{guard();return f.adminAuth.requestAdminPage(path,options)},farm:(org,path,options)=>{guard();return f.adminAuth.requestFarmCompany(org,path,options)}};this.ctx=ctx;this.kept=scope;if(f.session.subscribe)this.unsubscribePlatform=f.session.subscribe(()=>{if(key()!==scope){this.sequence=(this.sequence||0)+1;this.kept='';reset(this)}});ctx.set({authorized:true,session:snapshot()});restore(this,ctx);if(outcome)ctx.set(outcome);this.outcome=null;opened();await loader.call(this,ctx) }
  catch(error){if(!this.hidden&&ticket===this.sequence){this.failed=true;this.setData({error:err(error)})}}
  finally{opened();if(!this.hidden&&ticket===this.sequence)this.setData({loading:false})}
 },go(event){if(!this.data.authorized)return;const url=event.currentTarget.dataset.url;if(typeof url==='string'&&url.startsWith('/platform/'))f.route(url)},input(event){if(this.data.busy||this.data.unknown)return;const field=event.currentTarget.dataset.field;if(Object.prototype.hasOwnProperty.call(this.data,field)&&typeof this.data[field]==='string')this.setData({[field]:event.detail.value})}}
}
// 刚回到页面、还在核对身份时就往下滑：等核对完再取，不报“没有加载出来”
async function context(page){await page.opening;return page.ctx}
// 后台时间 → 中国时间：今天 14:05 / 12月20日 14:05 / 2025年12月20日 14:05
function chinaTime(value,now=Date.now()){const at=typeof value==='string'?Date.parse(value):NaN;if(!Number.isFinite(at))return '时间未知';const text=ms=>new Date(ms+8*3600000).toISOString(),day=text(at),today=text(now),clock=day.slice(11,16);if(day.slice(0,10)===today.slice(0,10))return '今天 '+clock;return (day.slice(0,4)===today.slice(0,4)?'':day.slice(0,4)+'年')+Number(day.slice(5,7))+'月'+Number(day.slice(8,10))+'日 '+clock}
// 一页里两个长列表时的切换：借工具条的分段来画
const segment=(key,value,options)=>({visible:false,tabs:[{key,value,all:'',options}],groups:[],chips:[],sorts:[]})
function pageResult(value) { if(!value||!Array.isArray(value.items)||typeof value.has_more!=='boolean'||value.has_more&&!value.next_cursor)throw Error('分页返回不完整，请重新读取');return value }
function company(row){if(!row||!id(row.organization_id)||typeof row.name!=='string'||!Number.isInteger(row.version))throw Error('公司资料不完整，请重新读取');return {organization_id:row.organization_id,name:row.name,status:row.status,statusText:label(row.status),credit_subject_ref:row.credit_subject_ref||'',version:row.version,sourceText:label(row.source_type),truthText:row.truth_label||label(row.data_truth)}}
// 全部公司：在服务端搜索、排序，往下滑接着取。“全部公司管理”和“设备接入”选公司用同一份。
function companyList(page,field){return createList(page,field,{name:'公司',unit:'家',id:'organization_id',search:'公司名称',cursorOnly:true,scope:key,errorText:err,
 filters:[{key:'status',label:'状态',options:[{value:'ACTIVE',label:'正常'},{value:'INACTIVE',label:'停用'}]}],
 sorts:[{key:'name',label:'按名称'},{key:'-created_at',label:'新开通的在前'}],
 load:async query=>{const result=pageResult(await (await context(page)).admin('/organizations?management_summary=true&'+listQuery(query)));return {...result,items:result.items.map(company)}}})}
const toTop=()=>{if(wx.pageScrollTo)wx.pageScrollTo({scrollTop:0,duration:0})}
const chooser={chooseCompany(event){if(this.data.busy||this.data.unknown)return;const org=id(event.currentTarget.dataset.org);if(!this.companies.rows.some(row=>row.organization_id===org))return;this.params.org=org;toTop();return this.reload()},changeCompany(){if(this.data.busy||this.data.unknown)return;this.params.org='';this.setData({org:'',company:null});toTop();return this.reload()}}
async function selectedCompany(page,ctx){if(!page.params.org){ctx.set({org:'',company:null,loading:false});if(page.companies)await page.companies.refresh();return false}const result=company(await ctx.admin('/organizations/'+encodeURIComponent(page.params.org)));ctx.set({company:result,org:result.organization_id});return ctx.active()}
function storageKey(){const namespace=f.config&&f.config.storageNamespace||'default';return 'huahai-platform-pending:'+namespace+':'+actor()}
function readPending(){if(!actor())return null;const value=wx.getStorageSync(storageKey());return value&&value.actor===actor()?value:null}
function restore(page,ctx){const pending=readPending();ctx.set({unknown:!!pending,pendingLabel:pending?pending.label:'',pendingCommandId:pending?pending.commandId:''})}
function setPending(value){if(value)wx.setStorageSync(value.storageKey,value)}
function clearPending(value){const current=wx.getStorageSync(value.storageKey);if(current&&current.commandId===value.commandId)wx.removeStorageSync(value.storageKey)}
function uncertain(error){const code=String(error&&(error.reason_code||error.reasonCode)||'');const status=Number(error&&error.status||0);return !status||status>=500||[408,429].includes(status)||/NETWORK|TIMEOUT|RESPONSE_INVALID|UNKNOWN/.test(code)}
async function confirm(content){const result=await new Promise(resolve=>wx.showModal({title:'核对操作',content,confirmText:'确认办理',cancelText:'返回',success:resolve,fail:()=>resolve({confirm:false})}));return !!result.confirm}
async function mutate(page,spec,validate){
 const ctx=page.ctx;if(!ctx||!ctx.active()||page.data.busy||page.mutationConfirming)return null
 if(readPending()){page.ctx.set({error:'有一项原操作尚待核对，请先核对原操作。',unknown:true});return null}
 page.mutationConfirming=true;let accepted=false;try{accepted=spec.channel==='admin'&&spec.kind==='company'&&spec.method==='PATCH'||await confirm(spec.label)}finally{page.mutationConfirming=false}if(!accepted||!ctx.active())return null;if(page.data.busy||readPending()){ctx.set({error:'原操作尚待核对，请先完成原操作。',unknown:!!readPending()});return null}
 const pending={actor:actor(),...clone(spec),commandId:f.uuid(),storageKey:storageKey()};if(pending.channel==='farm'||pending.kind==='permissions')pending.data.client_command_id=pending.commandId
 // 先保存原请求；网络未知时保留原目标、版本和UUID，禁止生成第二次写入。
 try{setPending(pending)}catch(_){page.ctx.set({error:'原操作未能保存在本机，请检查存储后重试；本次未发送。'});return null}return execute(page,pending,validate)
}
function sameGrants(left,right){const normalize=value=>Array.isArray(value)?JSON.stringify(value.map(row=>[row.permission_code,row.allowed]).sort((a,b)=>a[0].localeCompare(b[0]))):'';return !!normalize(left)&&normalize(left)===normalize(right)}
function sameScopes(left,right){const normalize=value=>JSON.stringify(value.map(row=>Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b)))));return normalize(left)===normalize(right)}
function sameIdSet(left,right){return Array.isArray(left)&&Array.isArray(right)&&left.every(value=>typeof value==='string')&&right.every(value=>typeof value==='string')&&JSON.stringify([...new Set(left)].sort())===JSON.stringify([...new Set(right)].sort())}
function validReceipt(row,pending){if(!row||typeof row!=='object')return false;const before=pending.data.expected_version;switch(pending.kind){case 'open':return !!id(row.organization_id)&&row.name===pending.data.name&&!!row.super_admin&&!!id(row.super_admin.user_id);case 'company':return !!id(row.organization_id)&&Number.isInteger(row.version)&&row.version===(pending.target?pending.data.version+1:1)&&(!pending.target||row.organization_id===pending.target)&&row.name===pending.data.name&&row.credit_subject_ref===pending.data.credit_subject_ref;case 'permissions':return row.version===before+1&&sameGrants(row.grants,pending.data.grants)&&Array.isArray(row.effective_permissions)&&(pending.channel==='admin'?row.user_id===pending.target&&row.organization_id===pending.org&&row.surface_mode===pending.data.surface_mode:row.membership_id===pending.target);case 'member':return row.membership_id===pending.target&&row.version===before+1&&row.role_code===pending.data.role_code&&row.scope_mode===pending.data.scope_mode;case 'scopes':return row.membership_id===pending.target&&row.version===before+1&&Array.isArray(row.applied_scopes)&&sameScopes(row.applied_scopes,pending.data.scopes);case 'join':return row.request_id===pending.target&&row.version===before+1&&row.status===pending.data.decision;case 'iamRole':return !!id(row.request_id)&&row.object_id===pending.target&&row.action==='iam.role.assign'&&row.base_version===pending.data.base_version&&row.payload&&row.payload.role_code===pending.data.role_code&&sameIdSet(row.payload.organization_ids,pending.data.organization_ids)&&sameIdSet(row.payload.station_ids,pending.data.station_ids)&&['DRAFT','APPLIED','PENDING_REVIEW','APPROVED'].includes(row.status);default:return false}}

function roleReceiptNotice(row){const ref='（'+row.request_id+'）';return row.status==='APPLIED'?'角色已生效'+ref+'。':row.status==='DRAFT'?'角色申请草稿已创建'+ref+'，尚未提交，请在原后台继续办理。':row.status==='APPROVED'?'角色申请已批准'+ref+'，尚未生效，请在原后台继续办理。':'角色申请已创建'+ref+'，尚待原后台审批。'}
// 办理和核对都包在这里：结果给眼前的页面；人不在这一页时记下来，回来就说，已经回来了就马上重来
async function work(page,ctx,run){const scope=key();let said={};page.working=true;try{return await run(patch=>{said=patch;ctx.set(patch)})}finally{page.working=false;ctx.set({busy:false});if(!ctx.active()&&key()===scope){page.outcome={scope,said};if(!page.hidden)page.reload()}}}
async function execute(page,pending,validate){const ctx=page.ctx;if(!ctx||!ctx.active()||pending.actor!==actor()||page.data.busy)return null;ctx.set({busy:true,error:'',notice:'',unknown:true,pendingLabel:pending.label,pendingCommandId:pending.commandId});return work(page,ctx,async tell=>{try{
 await f.refreshPlatform();if(!ctx.active())return null
 let result
 if(pending.channel==='farm')result=await ctx.farm(pending.org,pending.path,{method:pending.method,data:clone(pending.data)})
 else result=await ctx.admin(pending.path,{method:pending.method,data:clone(pending.data),idempotencyKey:pending.commandId,ifMatch:pending.ifMatch})
 if(!validReceipt(result,pending)||(validate&&!validate(result,pending)))throw Object.assign(Error('回执不完整，请核对原操作。'),{reason_code:'RESPONSE_INVALID'})
 clearPending(pending);tell({unknown:false,pendingLabel:'',pendingCommandId:'',notice:pending.kind==='iamRole'?roleReceiptNotice(result):ctx.active()?'服务端已返回办理结果。':pending.label+'，已办好。'});return ctx.active()?result:null
 }catch(error){if(!uncertain(error)&&!pending.wasUnknown)clearPending(pending);else{pending.wasUnknown=true;setPending(pending)}tell({error:err(error)+(pending.wasUnknown&&!uncertain(error)?' 原操作结果仍需后台核对。':''),unknown:!!readPending(),pendingLabel:readPending()?pending.label:'',pendingCommandId:readPending()?pending.commandId:''});return null}})}
async function retry(page,validate){const pending=readPending();if(!pending){if(page.ctx)page.ctx.set({unknown:false,pendingLabel:'',pendingCommandId:''});return}pending.wasUnknown=true;try{setPending(pending)}catch(_){if(page.ctx)page.ctx.set({error:'原操作核对状态未能保存在本机，本次未发送。'});return null}if(pending.channel==='admin'&&pending.method==='PATCH'){
 const ctx=page.ctx;if(!ctx||!ctx.active()||page.data.busy)return null;ctx.set({busy:true,error:''});return work(page,ctx,async tell=>{try{await f.refreshPlatform();if(!ctx.active())return null;const now=await ctx.admin(pending.path);const matches=Object.keys(pending.data).filter(k=>k!=='version').every(k=>now[k]===pending.data[k]);if(matches&&now.version===pending.data.version+1){clearPending(pending);tell({unknown:false,pendingLabel:'',pendingCommandId:'',notice:'当前资料已与原提交一致，已完成现状核对。'})}else tell({error:'当前资料与原提交不一致。请在后台核对原操作记录，页面不会重复写入。'})}catch(e){tell({error:err(e)})}return null})}
 return execute(page,pending,validate)
}
module.exports={f,id,text,label,roles,err,query,define,context,chinaTime,segment,toTop,key,createList,listQuery,blank,pageResult,company,companyList,chooser,selectedCompany,mutate,retry,readPending,snapshot,confirm,roleReceiptNotice}
