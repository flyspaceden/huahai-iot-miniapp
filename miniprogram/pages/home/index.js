const {REFRESH_GAP_MS,locate,locationAuthorized,readCard,locationCard}=require('../../services/current-location')
const {displayError}=require('../../services/labels')
const f = require('../../services/farm')
const {isScreenViewer}=require('../../services/permissions')
const { parseScanned } = require('../../services/qr-login')
const { platformUser } = require('../../services/admin-auth')
const P = require('../../services/people')
const alerts = require('../../services/alerts')
const fieldMonitor=require('../../services/field-monitor')
const { timeView } = require('../history/display')
const {overviewView,overviewUnits,isForbidden}=require('../../services/overview')
const {createList,listEvents,blank,compare}=require('../../services/list-view')
const recordActions = ['stock', 'supplement', 'transfer', 'harvest', 'mortality', 'feed', 'close_cycle', 'observation']
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const validFollows=result=>result&&Number.isSafeInteger(result.version)&&result.version>=0&&Array.isArray(result.unit_ids)&&result.unit_ids.every(id=>typeof id==='string'&&id.trim())&&new Set(result.unit_ids).size===result.unit_ids.length
const sameIds=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id))
// 导航栏标题：锦鲤公司的首页是“鱼池”，水产公司保持“工作台”
const setTitle=title=>{if(typeof wx!=='undefined'&&wx&&typeof wx.setNavigationBarTitle==='function')wx.setNavigationBarTitle({title})}
// 工作台预警入口：红点 = 有无人处理的预警；最多列 3 条，点开进详情。
function alertSummary(value){
  const counts=value.counts||{},active=counts.active||0,handling=counts.handling||0
  const tone=value.error?'unknown':value.state!=='AVAILABLE'?'loading':active?(value.items.some(item=>item.severity==='CRITICAL')?'critical':'warning'):'clear'
  const countText=value.error?'':value.state!=='AVAILABLE'?'正在读取预警…':(active?active+' 条无人处理':'暂无无人处理的预警')+(handling?' · '+handling+' 条处理中':'')
  return {state:value.state,items:value.items||[],counts,tone,dot:value.state==='AVAILABLE'&&active>0,countText,error:value.error?displayError(value.error):'',soundError:value.soundError||''}
}
const UNVERIFIED='预警状态待核实'
Page({
  ...listEvents,
  data: { isKoi:false,approvalCount:0,screenOnly:false,roleKnown:false,locationCard:locationCard({}),alertCenter:null,alertRetrying:false,overviewIssuesOpen:false,overview:null,units:blank(),scopeMode:'COMPANY',followOpen:false,picks:blank(),followDraft:[],followVersion:0,followLoading:false,followError:'',followPending:false, session: {}, unit: null, events: [], pending: 0, error: '', loading: false, recordsReadable: false, canRecord: false },
  onShow() { this.hidden = false; this.overviewReady=false;this.alertContext=f.session.snapshot();this.setData({followOpen:false,followLoading:false}); if(f.alerts)this.alertUnsubscribe=f.alerts.subscribe(value=>{if(this.hidden)return;if(!same(this.alertContext)||value.errorStatus===401||value.errorStatus===403){this.deny(new Error(value.error||'登录或公司已切换，请重新读取'));this.setData({alertCenter:null});return}if(this.alertReadDenied)return;this.setData({alertCenter:alertSummary(value)});return this.syncOverviewAlerts(value)}); f.tab(this, 0); this.loadApprovals(); return this.reload() },
  onHide() { this.hidden = true; this.locationSequence=(this.locationSequence||0)+1;if(this.data.locationCard.busy)this.setLocation(this.locationSettled||{phase:'IDLE'});if(this.unsubscribeQueue){this.unsubscribeQueue();this.unsubscribeQueue=null}this.overviewReady=false;if(this.units)this.units.stop(); if(this.alertUnsubscribe){this.alertUnsubscribe();this.alertUnsubscribe=null} this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.unloaded = true; this.onHide() },
  // 当前位置 + 天气合成一张卡：已授权时打开工作台自动查（10 分钟内有结果不重查），没授权等用户点“开启定位”。
  setLocation(state){this.locationState=state;if(state.phase!=='LOCATING')this.locationSettled=state;this.setData({locationCard:locationCard(state)})},
  async autoLocate(){
    if(this.hidden||this.data.locationCard.busy||(this.locationAt&&Date.now()-this.locationAt<600000))return
    const scope=f.session.snapshot()
    if(!(await locationAuthorized(wx))||this.hidden||!same(scope))return
    return this.refreshLocation()
  },
  enableLocation(){
    if(this.data.locationCard.phase==='DENIED'&&typeof wx.openSetting==='function'){wx.openSetting({success:res=>{if(res&&res.authSetting&&res.authSetting['scope.userLocation'])this.refreshLocation(true)}});return}
    return this.refreshLocation(true)
  },
  // 地址和天气并行查、各自降级；10 秒内重复点不重复请求（后端同样限频）。
  async refreshLocation(manual) {
    if(this.data.locationCard.busy)return
    if(this.locationRequestedAt&&Date.now()-this.locationRequestedAt<REFRESH_GAP_MS){if(manual&&typeof wx.showToast==='function')wx.showToast({title:'刚刚已刷新，请稍后再试',icon:'none'});return}
    const scope=f.session.snapshot(),sequence=this.locationSequence=(this.locationSequence||0)+1
    const active=()=>!this.hidden&&same(scope)&&sequence===this.locationSequence
    this.setLocation({phase:'LOCATING'})
    try {
      const point=await locate(wx,active)
      if(!point||!active())return
      this.locationRequestedAt=Date.now()
      const card=await readCard(f.api,point)
      if(!active()){if(sequence===this.locationSequence&&!this.hidden&&card.errors.some(error=>f.sessionExpired(error,scope))){this.locationSequence++;this.locationAt=0;this.setLocation({phase:'IDLE'})}return}
      this.locationAt=Date.now()
      this.setLocation({phase:'READY',point,address:card.address,weather:card.weather})
    } catch(error){if(active())this.setLocation({phase:error.locationCode==='DENIED'?'DENIED':'FAILED'})}
  },
  refreshPending(scope) {
    if(this.hidden || !same(scope))return
    try { const pending=scope.userId&&scope.organizationId?f.queue.list().filter(item=>item.state!=='SYNCED').length:0; if(!this.hidden&&same(scope))this.setData({pending}) } catch(_) { /* 只读计数失败时保留原数，不影响队列或原页面提示。 */ }
  },
  async reload() {
    if(this.unsubscribeQueue){this.unsubscribeQueue();this.unsubscribeQueue=null}
    this.overviewReady=false
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    this.alertContext=f.session.snapshot()
    const scope = f.session.snapshot(), unit = f.selectedUnit(), cachedPermissions = f.permissions()
    const active = () => !this.hidden && sequence === this.sequence && same(scope) && (f.selectedUnit() || {}).unit_id === (unit || {}).unit_id
    const remembered=f.session.load('overview-scope','COMPANY'),scopeMode=['COMPANY','RESPONSIBLE','FOLLOWING'].includes(remembered)?remembered:'COMPANY'
    // 从详情返回：眼前的内容先留着、停在原处，新的到了再换；换了公司、范围或作业塘才清掉
    const where = [scope.userId, scope.organizationId, scope.generation].join(':'), records = where + ':' + (unit || {}).unit_id, kept = this.shownRecords === records
    if (this.shownWhere !== where || scopeMode !== this.data.scopeMode) this.setData({ overview: null, overviewIssuesOpen: false })
    this.shownWhere = where; this.shownRecords = ''
    this.setData({ scopeMode, unit, error: '', ...(kept ? {} : { workspace: null, events: [], loading: true, recordsReadable: false }), canRecord: recordActions.some(action => cachedPermissions['production.' + action]), screenOnly: isScreenViewer(f.session.load('bootstrap', {})), roleKnown: !!((f.session.load('bootstrap', {}) || {}).member) })
    if(!this.hidden)this.unsubscribeQueue=f.queue.subscribe(()=>this.refreshPending(scope))
    this.refreshPending(scope)
    try {
      const boot = await f.api.get('/bootstrap')
      if (!active()) return
      f.session.save('bootstrap', boot)
      // 锦鲤公司：工作台换成鱼池首页，跳过概览、定位和天气；预警订阅照旧，用来给鱼池首页传预警数。
      if (f.isKoi()) return this.reloadKoi(boot, active)
      // 从锦鲤公司切回水产公司：标题改回“工作台”（水产公司一直是 index.json 里的“工作台”，不调用）
      if (this.data.isKoi) { this.setData({ isKoi: false }); setTitle('工作台') }
      this.setData({ screenOnly: isScreenViewer(boot), roleKnown: true })
      if (isScreenViewer(boot)) { this.setData({ bootstrap: boot, permissions: {}, loading: false }); return }
      const permissions = f.permissionState(boot)
      this.alertReadDenied=!permissions['iot.alerts.read']
      if(this.alertReadDenied)this.setData({alertCenter:null})
      this.setData({ bootstrap: boot, permissions, recordsReadable: !!permissions['production.read'], canRecord: recordActions.some(action => permissions['production.' + action]) })
      if(this.alertUnsubscribe&&f.alerts)f.alerts.start()
      f.tab(this, 0)
      this.restoreFollows()
      this.autoLocate()
      this.overviewReady=true
      this.stationOptions(boot)
      const overviewTask=this.loadUnits()
      if (unit && permissions['production.read']) {
        const [workspace, result] = await Promise.all([f.api.get('/units/' + unit.unit_id + '/workspace'), f.api.get('/production/events' + f.query({ unit_id: unit.unit_id }))])
        if (!active()) return
        const events = f.items(result).slice(0, 8).map(item => ({ ...item, ...timeView(item.occurred_at, item, boot) }))
        this.setData({ workspace, events })
      }
      this.shownRecords = records
      await overviewTask
    } catch (error) {
      if(isForbidden(error)&&!this.hidden&&sequence===this.sequence&&same(scope)){this.deny(error);return}
      if (!active()) return
      if (error.reason_code === 'SCOPE_FORBIDDEN' || error.reason_code === 'RESOURCE_NOT_FOUND') { f.setUnit(null); this.setData({ unit: null, loading: false }) }
      this.setData({ roleKnown: true, workspace: null, events: [] }); if (!this.data.overview) this.unitList().fail(displayError(error)); f.error(this, error)
    } finally { if (active()) this.setData({ loading: false }) }
  },
  // 等 wx:if 把 <koi-home> 渲染出来（setData 回调）再取组件，切公司后组件是新建的也能拿到。
  reloadKoi(boot, active) {
    const permissions = f.permissionState(boot)
    this.alertReadDenied = !permissions['iot.alerts.read']
    if (this.units) this.units.stop()
    this.shownWhere = this.shownRecords = ''
    this.setData({ bootstrap: boot, permissions, roleKnown: true, screenOnly: false, overview: null, ...(this.alertReadDenied ? { alertCenter: null } : {}) })
    if (!this.alertReadDenied && this.alertUnsubscribe && f.alerts) f.alerts.start()
    f.tab(this, 0)
    setTitle('鱼池')
    return new Promise(resolve => this.setData({ isKoi: true }, () => {
      const koi = active() && typeof this.selectComponent === 'function' ? this.selectComponent('#koi') : null
      resolve(koi ? koi.reload() : undefined)
    }))
  },
  async retryAlerts() {
    if (this.hidden || this.data.alertRetrying || !this.data.permissions['iot.alerts.read'] || !f.alerts) return
    this.setData({alertRetrying:true})
    try {
      const reloadWorkspace = this.data.error && this.data.alertCenter && this.data.error === this.data.alertCenter.error
      await Promise.all([f.alerts.refresh(), reloadWorkspace ? this.reload() : undefined])
    } finally {
      if (!this.unloaded) this.setData({alertRetrying:false})
    }
  },
  // 预警读不到时，塘卡上旧的预警数不能当真
  doubt(alerts){return alerts&&alerts.state!=='FORBIDDEN'?{...alerts,state:'ERROR',total:null,items:[],label:UNVERIFIED}:alerts},
  doubted(row,sure){return (sure||this.overviewAlertFailure)&&row.alerts&&row.alerts.state!=='FORBIDDEN'?{...row,alerts:this.doubt(row.alerts),alertsText:UNVERIFIED}:row},
  doubtAlerts() {
    const change={},value=this.data.overview
    if(value)change['overview.modules.alerts']=this.doubt(value.modules.alerts)
    this.data.units.items.forEach((row,index)=>{change['units.items['+index+']']=this.doubted(row,true)})
    if(Object.keys(change).length)this.setData(change)
  },
  syncOverviewAlerts(value) {
    if(this.overviewReady&&!this.data.permissions['iot.alerts.read'])return
    if(value.state==='ERROR'){
      const failure=value.state+':'+value.errorStatus+':'+value.error
      if(failure===this.overviewAlertFailure)return
      this.overviewAlertFailure=failure;this.overviewAlertSignature='';this.doubtAlerts();return
    }
    // 只有预警计数或前几条变了才重读塘口概览，不随每次轮询重读；已经往下看了几口就重读几口，不弹回开头。
    if(value.state!=='AVAILABLE'||!value.signature||value.signature===this.overviewAlertSignature)return
    this.overviewAlertFailure='';this.overviewAlertSignature=value.signature
    if(!this.overviewReady||this.hidden||!same(this.alertContext)||!this.data.permissions['iot.alerts.read'])return
    return this.loadUnits()
  },
  unitList() {
    if(!this.units)this.units=createList(this,'units',{name:'塘口/地块',unit:'个',id:'unit_id',search:'塘名、编号',
      scope:()=>[f.session.snapshot().generation,this.data.scopeMode,this.denied||0].join(':'),errorText:displayError,
      filters:[{key:'station_id',label:'基地'}],load:query=>this.readUnits(query),view:row=>this.doubted(row),
      // 重读没成：塘卡留着，预警数标成待核实；一张都没有时合计也不留旧数
      onError:()=>{if(!this.data.units.items.length){if(!this.data.units.bar.active)this.setData({overview:null})}else if(this.failedAt===0)this.doubtAlerts()}})
    return this.units
  },
  // 第一次从头读，之后按已经看到的数量重读；正在接着加载时等它接完再读，不把那一批丢掉
  loadUnits() {
    const list=this.unitList()
    if(this.data.units.foot.state==='reading'){this.unitsStale=true;return}
    this.unitsStale=false;return list.refresh()
  },
  async settle(task){await task;if(this.unitsStale&&!this.hidden)return this.loadUnits()},
  onReachBottom(){if(this.units&&this.overviewReady)return this.settle(this.units.more())},
  tapListFoot(e){return this.settle(listEvents.tapListFoot.call(this,e))},
  async readUnits({q,values,offset,limit}) {
    const mode=this.data.scopeMode,scope=f.session.snapshot(),task=this.unitsTask=(this.unitsTask||0)+1
    const live=()=>!this.hidden&&task===this.unitsTask&&same(scope)&&mode===this.data.scopeMode
    const page=(where,size,from)=>f.api.get('/overview'+f.query({scope:mode,...where,limit:size,offset:from})).then(overviewView)
    // 接口不认塘名：搜索时把这个范围读全再找
    if(q&&offset&&this.found)return {items:this.found.slice(offset,offset+limit),total:this.found.length}
    try{
      const first=await page(values,q?200:limit,q?0:offset);let result=first.units
      if(q){
        const rows=[...first.units.items]
        for(let next=first.units;next.has_more&&next.items.length&&live();){next=(await page(values,200,rows.length)).units;rows.push(...next.items)}
        const words=q.toLowerCase().split(/\s+/),found=rows.filter(row=>{const text=(row.name+'|'+(row.code||'')).toLowerCase();return words.every(word=>text.includes(word))})
        if(live())this.found=found
        result={items:found.slice(0,limit),total:found.length}
      }
      // 上面的合计说的是整个范围，不跟着基地筛选变
      if(!offset){
        const {units,...whole}=values.station_id?await page({},1,0):first
        if(live())this.setData({overview:this.overviewAlertFailure?{...whole,modules:{...whole.modules,alerts:this.doubt(whole.modules.alerts)}}:whole})
      }
      return result
    }catch(error){this.failedAt=offset;if(live()&&isForbidden(error))this.deny(error);throw error}
  },
  // 有两个以上基地才需要选基地
  stationOptions(boot){const rows=boot.stations||[];this.unitList().options('station_id',rows.length>1?rows.map(row=>({value:row.station_id,label:row.name})):[])},
  toggleOverviewIssues(){this.setData({overviewIssuesOpen:!this.data.overviewIssuesOpen})},
  scope(e){const value=e.currentTarget.dataset.scope;if(!['COMPANY','RESPONSIBLE','FOLLOWING'].includes(value)||value===this.data.scopeMode)return;f.session.save('overview-scope',value);this.setData({scopeMode:value,followOpen:false,overview:null,overviewIssuesOpen:false});return this.reload()},
  deny(error){this.locationSequence=(this.locationSequence||0)+1;this.locationAt=0;this.setLocation({phase:'IDLE'});this.alertReadDenied=true;if(f.alerts&&typeof f.alerts.stop==='function')f.alerts.stop();this.setData({alertCenter:null});this.overviewReady=false;this.overviewReady=false;this.unitsTask=(this.unitsTask||0)+1;this.shownWhere=this.shownRecords='';this.picks=null;this.sequence=(this.sequence||0)+1;this.denied=(this.denied||0)+1;this.unitList().fail(displayError(error));this.setData({overview:null,workspace:null,events:[],unit:null,bootstrap:null,permissions:{},recordsReadable:false,canRecord:false,followOpen:false,picks:blank(),followLoading:false,loading:false,error:displayError(error)})},
  restoreFollows(){
    const pending=f.session.load('follows-pending:v1',null),owner=f.session.snapshot()
    this.followSubmitted=pending&&pending.userId===owner.userId&&pending.organizationId===owner.organizationId?pending:null
    this.setData({followPending:!!this.followSubmitted})
    if(this.followSubmitted)this.setData({followOpen:true,followVersion:pending.expected_version,followDraft:pending.unit_ids,followError:'上次保存结果尚未确认，请重试原操作。'})
  },
  async editFollows(){
    if(this.data.followLoading)return;const scope=f.session.snapshot();this.restoreFollows();this.setData({followOpen:true,followLoading:true,followError:this.followSubmitted?'上次保存结果尚未确认，请重试原操作。':''})
    try{
      const result=this.followSubmitted?{version:this.followSubmitted.expected_version,unit_ids:this.followSubmitted.unit_ids}:await f.api.get('/me/follows')
      if(!same(scope)||this.hidden)return
      if(!validFollows(result)||(result.organization_id&&result.organization_id!==scope.organizationId)||(result.user_id&&result.user_id!==scope.userId))throw Error('关注列表读取失败，请重新读取。')
      const units=await overviewUnits(f)
      if(!same(scope)||this.hidden)return
      const ids=result.unit_ids;this.setData({followVersion:result.version,followDraft:ids});this.showPicks(units,ids)
    }catch(error){if(same(scope)&&!this.hidden){if(isForbidden(error)){this.deny(error);return}this.setData({followError:displayError(error)});this.showPicks([],[])}}finally{if(same(scope)&&!this.hidden)this.setData({followLoading:false})}
  },
  // 打开时已勾选的排在前；之后边勾边选，位置不再动
  showPicks(units,ids){
    this.picks=createList(this,'picks',{name:'塘口/地块',unit:'个',id:'unit_id',search:'塘名、编号',empty:'暂无可关注的位置',text:row=>[row.name,row.code],
      filters:[{key:'only',label:'已选',kind:'tabs',options:[{value:'1',label:'只看已选'}],of:row=>this.data.followDraft.includes(row.unit_id)?'1':''}],
      view:row=>({unit_id:row.unit_id,name:row.name,checked:this.data.followDraft.includes(row.unit_id)})})
    this.picks.set([...units].sort((a,b)=>ids.includes(b.unit_id)-ids.includes(a.unit_id)||compare(a.name,b.name)))
  },
  morePicks(){if(this.picks)this.picks.more()},
  // 勾选框只报眼前这些；没画出来、被搜索藏起来的已选照旧留着
  follows(e){
    if(this.data.followPending||this.data.followLoading)return
    const seen=this.data.picks.items.map(row=>row.unit_id)
    this.setData({followDraft:this.data.followDraft.filter(id=>!seen.includes(id)).concat(e.detail.value)})
    if(this.picks)this.picks.set(this.picks.rows)
  },
  cancelFollows(){if(!this.data.followLoading&&!this.data.followPending)this.setData({followOpen:false,followError:''})},
  async saveFollows(){
    if(this.data.followLoading||this.data.followError&&!this.data.followPending)return
    const scope=f.session.snapshot();this.setData({followLoading:true,followError:''})
    try{
      const submitted=this.followSubmitted||{userId:scope.userId,organizationId:scope.organizationId,client_command_id:f.uuid(),expected_version:this.data.followVersion,unit_ids:[...this.data.followDraft]}
      if(submitted.userId!==scope.userId||submitted.organizationId!==scope.organizationId)throw Error('账号或公司已切换，请重新读取。')
      f.session.save('follows-pending:v1',submitted);this.followSubmitted=submitted;this.setData({followPending:true})
      const {client_command_id,expected_version,unit_ids}=submitted,result=await f.api.request('/me/follows',{method:'PUT',data:{client_command_id,expected_version,unit_ids}})
      if(!same(scope))return
      if(!validFollows(result)||result.version!==expected_version+1||!sameIds(result.unit_ids,unit_ids)||(result.organization_id&&result.organization_id!==scope.organizationId)||(result.user_id&&result.user_id!==scope.userId))throw Error('保存结果尚未确认，请重试原操作。')
      f.session.save('follows-pending:v1',null);this.followSubmitted=null
      if(this.hidden)return
      this.setData({followOpen:false,followPending:false});await this.reload()
    }catch(error){if(same(scope)){
      if(error.status>=400&&error.status<500&&error.status!==408){f.session.save('follows-pending:v1',null);this.followSubmitted=null;if(!this.hidden)this.setData({followPending:false})}
      if(!this.hidden){if(isForbidden(error)){this.deny(error);return}this.setData({followError:displayError(error)})}
    }}finally{if(same(scope)&&!this.hidden)this.setData({followLoading:false})}
  },
  openUnit(e){const id=e.detail.unit_id;f.route('/pages/unit/index'+f.query({unit_id:id}))},
  monitor(e){const detail=e.detail||{};fieldMonitor.openReading(f,detail)},
  openAlerts(){f.route('/pages/alerts/index')},
  openAlert(e){const id=e.currentTarget.dataset.id;if(!id)return;f.route('/pages/alerts/detail/index'+f.query({alert_id:id,organization_id:f.session.snapshot().organizationId}))},
  unitPhotos(e){f.route('/pages/unitGallery/day/index'+f.query({unit_id:e.detail.unit_id}))},
  go(e) { f.route(e.currentTarget.dataset.url) },
  // 点顶部公司名换公司：平台超级管理员直接去全部公司列表，其他人回登录页选已加入的公司。
  // 场长 / 公司超级管理员：有人申请加入时在公司名下面提醒，点一下直达人员管理。读不到就不显示。
  async loadApprovals() {
    const scope = f.session.snapshot()
    if (!scope.organizationId || !f.session.companyReady(scope)) { this.setData({ approvalCount: 0 }); return }
    // 同一人同一公司 60 秒内不重复读（与底栏红点一致）。
    const key = scope.userId + ':' + scope.organizationId, now = Date.now()
    if (this.approvalKey === key && now - (this.approvalAt || 0) < 60000) return
    if (this.approvalKey !== key) this.setData({ approvalCount: 0 })
    this.approvalKey = key; this.approvalAt = now
    try {
      const authority = await P.api.authority(f)
      if (!this.hidden && f.session.matches(scope)) this.setData({ approvalCount: authority.kind !== 'NONE' ? Number(authority.pendingCount) || 0 : 0 })
    } catch (_) { if (!this.hidden && f.session.matches(scope)) this.setData({ approvalCount: 0 }) }
  },
  openApprovals() { f.route('/people/list/index') },
  switchCompany() { const s = f.session.snapshot(); f.route(s.authMode === 'IAM_COOKIE' && platformUser(s.adminUser) ? '/platform/companies/index' : '/pages/login/index') },
  scanLogin() {
    wx.scanCode({ scanType: ['qrCode', 'wxCode'], success: res => {
      const code = parseScanned(res)
      if (!code) { wx.showToast({ title: '这不是电脑后台登录二维码', icon: 'none' }); return }
      wx.navigateTo({ url: '/pages/qrLogin/index' + f.query({ code }) })
    } })
  },
  async capture() {
    if (!f.requireCompany(this) || this.capturing) return
    const scope = f.session.snapshot(); this.capturing = true
    try {
      await f.capturePhotos()
      if (!same(scope) || this.hidden) return
      this.setData({ pending: f.queue.list().filter(x => x.state !== 'SYNCED').length })
      f.route('/pages/gallery/index'); f.queue.synchronize().catch(() => {})
    } catch (error) {
      if (same(scope) && !this.hidden && !String(error.errMsg || '').includes('cancel')) {
        if(error.refresh_local_photos){try{this.setData({pending:f.queue.list().filter(x=>x.state!=='SYNCED').length})}catch(_){/* 索引暂不可读时保留原数量，继续显示原照片登记错误。 */}}
        f.error(this, error)
      }
    }
    finally { this.capturing = false }
  }
})
