const {locate}=require('../../services/current-location')
const {displayError}=require('../../services/labels')
const f = require('../../services/farm')
const {isScreenViewer}=require('../../services/permissions')
const { parseScanned } = require('../../services/qr-login')
const { platformUser } = require('../../services/admin-auth')
const P = require('../../services/people')
const alerts = require('../../services/alerts')
const { timeView } = require('../history/display')
const {overviewView,overviewUnits,isForbidden}=require('../../services/overview')
const {allItems}=require('../../services/pagination')
const {weatherView}=require('../../services/weather')
const recordActions = ['stock', 'supplement', 'transfer', 'harvest', 'mortality', 'feed', 'close_cycle', 'observation']
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const validFollows=result=>result&&Number.isSafeInteger(result.version)&&result.version>=0&&Array.isArray(result.unit_ids)&&result.unit_ids.every(id=>typeof id==='string'&&id.trim())&&new Set(result.unit_ids).size===result.unit_ids.length
const sameIds=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id))
// 工作台预警入口：红点 = 有无人处理的预警；最多列 3 条，点开进详情。
function alertSummary(value){
  const counts=value.counts||{},active=counts.active||0,handling=counts.handling||0
  const tone=value.error?'unknown':value.state!=='AVAILABLE'?'loading':active?(value.items.some(item=>item.severity==='CRITICAL')?'critical':'warning'):'clear'
  const countText=value.error?'':value.state!=='AVAILABLE'?'正在读取预警…':(active?active+' 条无人处理':'暂无无人处理的预警')+(handling?' · '+handling+' 条处理中':'')
  return {state:value.state,items:value.items||[],counts,tone,dot:value.state==='AVAILABLE'&&active>0,countText,error:value.error?displayError(value.error):'',soundError:value.soundError||''}
}
Page({
  data: { approvalCount:0,screenOnly:false,roleKnown:false,currentLocation:null,locationBusy:false,locationError:'',alertCenter:null,alertRetrying:false,overviewIssuesOpen:false,weatherReadable:false,weatherStations:[],weatherStationId:'',weatherStationIndex:0,weather:null,weatherLoading:false,weatherError:'',overview:null,overviewError:'',overviewLoading:false,overviewMore:false,scopeMode:'COMPANY',followOpen:false,followUnits:[],followDraft:[],followVersion:0,followLoading:false,followError:'',followPending:false, session: {}, unit: null, events: [], pending: 0, error: '', loading: false, recordsReadable: false, canRecord: false },
  onShow() { this.hidden = false; this.overviewReady=false;this.alertContext=f.session.snapshot();this.setData({followOpen:false,followLoading:false}); if(f.alerts)this.alertUnsubscribe=f.alerts.subscribe(value=>{if(this.hidden)return;if(!same(this.alertContext)||value.errorStatus===401||value.errorStatus===403){this.deny(new Error(value.error||'登录或公司已切换，请重新读取'));this.setData({alertCenter:null});return}if(this.alertReadDenied)return;this.setData({alertCenter:alertSummary(value)});return this.syncOverviewAlerts(value)}); f.tab(this, 0); this.loadApprovals(); return this.reload() },
  onHide() { this.hidden = true; this.locationSequence=(this.locationSequence||0)+1;this.setData({locationBusy:false});if(this.unsubscribeQueue){this.unsubscribeQueue();this.unsubscribeQueue=null}this.overviewReady=false;this.overviewRefreshPending=false; if(this.alertUnsubscribe){this.alertUnsubscribe();this.alertUnsubscribe=null} this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.unloaded = true; this.onHide() },
  async locateCurrent() {
    if(this.data.locationBusy)return
    const scope=f.session.snapshot(),sequence=this.locationSequence=(this.locationSequence||0)+1
    const active=()=>!this.hidden&&same(scope)&&sequence===this.locationSequence
    this.setData({locationBusy:true,locationError:'',currentLocation:null})
    try {const value=await locate(wx,f.api,active,point=>{if(active())this.setData({currentLocation:point})});if(active()&&value)this.setData({currentLocation:value})}
    catch(error){if(sequence===this.locationSequence&&!this.hidden&&f.sessionExpired(error,scope)){this.locationSequence++;this.setData({currentLocation:null,locationBusy:false,locationError:'登录已失效，请重新登录'});return}if(active())this.setData({locationError:displayError(error)})}
    finally{if(active())this.setData({locationBusy:false})}
  },
  refreshPending(scope) {
    if(this.hidden || !same(scope))return
    try { const pending=scope.userId&&scope.organizationId?f.queue.list().filter(item=>item.state!=='SYNCED').length:0; if(!this.hidden&&same(scope))this.setData({pending}) } catch(_) { /* 只读计数失败时保留原数，不影响队列或原页面提示。 */ }
  },
  async reload() {
    if(this.unsubscribeQueue){this.unsubscribeQueue();this.unsubscribeQueue=null}
    this.overviewReady=false;this.overviewRefreshPending=false;this.overviewRefreshSize=0
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    this.alertContext=f.session.snapshot()
    const scope = f.session.snapshot(), unit = f.selectedUnit(), cachedPermissions = f.permissions()
    const active = () => !this.hidden && sequence === this.sequence && same(scope) && (f.selectedUnit() || {}).unit_id === (unit || {}).unit_id
    const remembered=f.session.load('overview-scope','COMPANY'),scopeMode=['COMPANY','RESPONSIBLE','FOLLOWING'].includes(remembered)?remembered:'COMPANY'
    this.setData({weatherReadable:false,weatherStations:[],weatherStationId:'',weather:null,weatherLoading:false,weatherError:'',scopeMode,overview:null,overviewError:'',overviewLoading:true,overviewMore:false,overviewIssuesOpen:false})
    this.setData({ unit, workspace: null, events: [], error: '', loading: true, recordsReadable: false, canRecord: recordActions.some(action => cachedPermissions['production.' + action]), screenOnly: isScreenViewer(f.session.load('bootstrap', {})), roleKnown: !!((f.session.load('bootstrap', {}) || {}).member) })
    if(!this.hidden)this.unsubscribeQueue=f.queue.subscribe(()=>this.refreshPending(scope))
    this.refreshPending(scope)
    try {
      const boot = await f.api.get('/bootstrap')
      if (!active()) return
      f.session.save('bootstrap', boot)
      this.setData({ screenOnly: isScreenViewer(boot), roleKnown: true })
      if (isScreenViewer(boot)) { this.setData({ bootstrap: boot, permissions: {}, loading: false, overviewLoading: false }); return }
      const permissions = f.permissionState(boot)
      this.alertReadDenied=!permissions['iot.alerts.read']
      if(this.alertReadDenied)this.setData({alertCenter:null})
      this.setData({ bootstrap: boot, permissions, recordsReadable: !!permissions['production.read'], canRecord: recordActions.some(action => permissions['production.' + action]) })
      if(this.alertUnsubscribe&&f.alerts)f.alerts.start()
      f.tab(this, 0)
      this.restoreFollows()
      if(permissions['iot.weather.read'])this.loadWeatherStations(sequence,scope)
      this.overviewReady=true
      const overviewTask=this.loadOverview(sequence,scope)
      if (unit && permissions['production.read']) {
        const [workspace, result] = await Promise.all([f.api.get('/units/' + unit.unit_id + '/workspace'), f.api.get('/production/events' + f.query({ unit_id: unit.unit_id }))])
        if (!active()) return
        const events = f.items(result).slice(0, 8).map(item => ({ ...item, ...timeView(item.occurred_at, item, boot) }))
        this.setData({ workspace, events })
      }
      await overviewTask
    } catch (error) {
      if(isForbidden(error)&&!this.hidden&&sequence===this.sequence&&same(scope)){this.deny(error);return}
      if (!active()) return
      if (error.reason_code === 'SCOPE_FORBIDDEN' || error.reason_code === 'RESOURCE_NOT_FOUND') { f.setUnit(null); this.setData({ unit: null, loading: false }) }
      this.setData({overviewLoading:false,roleKnown:true});f.error(this, error)
    } finally { if (active()) this.setData({ loading: false }) }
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
  markOverviewAlerts(state,label) {
    const value=this.data.overview;if(!value)return
    const mark=alerts=>alerts&&alerts.state!=='FORBIDDEN'?{...alerts,state,total:null,items:[],label}:alerts
    this.setData({overview:{...value,modules:{...value.modules,alerts:mark(value.modules.alerts)},units:{...value.units,items:value.units.items.map(row=>row.alerts&&row.alerts.state!=='FORBIDDEN'?{...row,alerts:mark(row.alerts),alertsText:label}:row)}}})
  },
  syncOverviewAlerts(value) {
    if(this.overviewReady&&!this.data.permissions['iot.alerts.read'])return
    if(value.state==='ERROR'){
      const failure=value.state+':'+value.errorStatus+':'+value.error
      if(failure===this.overviewAlertFailure)return
      this.overviewAlertFailure=failure;this.overviewAlertSignature='';this.alertOverviewRevision=(this.alertOverviewRevision||0)+1;this.overviewRefreshPending=false
      this.markOverviewAlerts('ERROR','预警状态待核实');return
    }
    // 只有预警计数或前几条变了才刷新塘口概览里的预警角标，不随每次轮询重读概览。
    if(value.state!=='AVAILABLE'||!value.signature||value.signature===this.overviewAlertSignature)return
    this.overviewAlertFailure='';this.overviewAlertSignature=value.signature;this.alertOverviewRevision=(this.alertOverviewRevision||0)+1
    if(!this.overviewReady||this.hidden||!same(this.alertContext)||!this.data.permissions['iot.alerts.read'])return
    this.overviewRefreshPending=true
    this.overviewRefreshSize=Math.max(this.overviewRefreshSize||0,(this.data.overview&&this.data.overview.units.items.length)||0,(this.overviewRequest&&this.overviewRequest.target)||0)
    this.markOverviewAlerts('LOADING','正在更新预警…')
    return this.refreshOverviewAlerts()
  },
  refreshOverviewAlerts() {
    if(!this.overviewRefreshPending||!this.overviewReady||this.hidden||!same(this.alertContext)||!this.data.permissions['iot.alerts.read'])return
    return this.loadOverview(this.sequence,f.session.snapshot(),'',true)
  },
  loadOverview(sequence=this.sequence,scope=f.session.snapshot(),cursor='',refresh=false) {
    const mode=this.data.scopeMode,existing=this.overviewRequest
    if(existing&&existing.sequence===sequence&&existing.mode===mode&&same(existing.scope)){
      if(cursor){this.overviewRefreshPending=true;this.overviewRefreshSize=Math.max(this.overviewRefreshSize||0,existing.target,((this.data.overview&&this.data.overview.units.items.length)||0)+20);this.setData({overviewMore:true})}
      return existing.promise
    }
    const request=this.overviewSequence=(this.overviewSequence||0)+1,revision=this.alertOverviewRevision||0
    const target=Math.max(refresh?this.overviewRefreshSize||0:0,(this.data.overview&&this.data.overview.units.items.length)||0)+(cursor?20:0)
    const task={sequence,scope,mode,target,promise:null};this.overviewRequest=task;this.overviewRefreshPending=false;this.overviewRefreshSize=0
    const active=()=>!this.hidden&&sequence===this.sequence&&request===this.overviewSequence&&same(scope)&&mode===this.data.scopeMode
    task.promise=(async()=>{
      if(cursor)this.setData({overviewMore:true});else this.setData({overviewLoading:true,overviewError:'',...(refresh?{}:{overview:null})})
      try {
        const limit=refresh?Math.max(20,Math.min(100,target)):20,seen=new Set(),rows=[];let next=cursor,value
        do {
          const result=overviewView(await f.api.get('/overview'+f.query({scope:mode,limit,cursor:next})))
          if(!active()||revision!==(this.alertOverviewRevision||0))return
          rows.push(...result.units.items.filter(row=>!rows.some(old=>old.unit_id===row.unit_id)))
          value={...result,units:{...result.units,items:rows}}
          if(!refresh||rows.length>=target||!result.units.has_more)break
          next=result.units.next_cursor
          if(!next||seen.has(next)||seen.size>=500)throw new Error('塘口分页读取不完整，请重试')
          seen.add(next)
        }while(true)
        if(cursor&&this.data.overview)value.units.items=this.data.overview.units.items.concat(value.units.items.filter(row=>!this.data.overview.units.items.some(old=>old.unit_id===row.unit_id)))
        this.setData({overview:value})
        if(this.overviewAlertFailure)this.markOverviewAlerts('ERROR','预警状态待核实')
      }catch(error){if(active()){if(isForbidden(error)){this.deny(error);return}if(refresh)this.markOverviewAlerts('ERROR','预警状态待核实');this.setData({overviewError:displayError(error)})}}
      finally{
        if(this.overviewRequest===task)this.overviewRequest=null
        if(active()){
          this.setData({overviewLoading:false,overviewMore:false})
          if(this.overviewRefreshPending)return this.refreshOverviewAlerts()
        }
      }
    })()
    return task.promise
  },
  weatherExpired(error,sequence,request,scope) {
    const current=f.session.snapshot()
    if(error.status!==401||sequence!==this.sequence||request!==this.weatherSequence||current.generation!==scope.generation+1||current.userId||current.organizationId||current.token)return false
    this.deny(error);return true
  },
  async loadWeatherStations(sequence=this.sequence,scope=f.session.snapshot()) {
    const request=this.weatherSequence=(this.weatherSequence||0)+1,active=()=>!this.hidden&&sequence===this.sequence&&request===this.weatherSequence&&same(scope)
    this.setData({weatherReadable:true,weatherLoading:true,weatherError:'',weather:null})
    try {
      const stations=await allItems(f.api,'/weather/stations')
      if(!active())return
      if(stations.some(station=>!station.station_id||!station.name))throw new Error('基地目录读取不完整，请重试')
      const remembered=f.session.load('weather-base',''),selected=stations.find(station=>station.station_id===remembered)||(stations.length===1?stations[0]:null)
      this.setData({weatherStations:stations,weatherStationId:selected?selected.station_id:'',weatherStationIndex:selected?stations.indexOf(selected):0,weatherLoading:false})
      if(selected)return this.readWeather(sequence,scope)
    }catch(error){if(this.weatherExpired(error,sequence,request,scope))return;if(active()){if(isForbidden(error)){this.deny(error);return}this.setData({weatherError:displayError(error),weatherLoading:false})}}
  },
  weatherBase(e) {
    const station=this.data.weatherStations[Number(e.detail.value)]
    if(!station)return
    f.session.save('weather-base',station.station_id);this.setData({weatherStationId:station.station_id,weatherStationIndex:Number(e.detail.value),weather:null})
    return this.readWeather()
  },
  async readWeather(sequence=this.sequence,scope=f.session.snapshot()) {
    const stationId=this.data.weatherStationId;if(!stationId)return this.loadWeatherStations(sequence,scope)
    const request=this.weatherSequence=(this.weatherSequence||0)+1,active=()=>!this.hidden&&sequence===this.sequence&&request===this.weatherSequence&&same(scope)&&stationId===this.data.weatherStationId
    this.setData({weatherLoading:true,weatherError:'',weather:null})
    try {const value=weatherView(await f.api.get('/stations/'+encodeURIComponent(stationId)+'/weather'));if(!active())return;if(value.station_id!==stationId)throw new Error('天气基地不匹配，请重新读取');this.setData({weather:value})}
    catch(error){if(this.weatherExpired(error,sequence,request,scope))return;if(active()){if(isForbidden(error)){this.deny(error);return}this.setData({weatherError:displayError(error)})}}
    finally{if(active())this.setData({weatherLoading:false})}
  },
  retryOverview(){return this.loadOverview()},
  toggleOverviewIssues(){this.setData({overviewIssuesOpen:!this.data.overviewIssuesOpen})},
  scope(e){const value=e.currentTarget.dataset.scope;if(!['COMPANY','RESPONSIBLE','FOLLOWING'].includes(value)||value===this.data.scopeMode)return;f.session.save('overview-scope',value);this.setData({scopeMode:value,followOpen:false});return this.reload()},
  more(){if(this.data.overviewMore||!this.data.overview||!this.data.overview.units.has_more)return;return this.loadOverview(this.sequence,f.session.snapshot(),this.data.overview.units.next_cursor)},
  deny(error){this.locationSequence=(this.locationSequence||0)+1;this.setData({currentLocation:null,locationBusy:false,locationError:''});this.alertReadDenied=true;if(f.alerts&&typeof f.alerts.stop==='function')f.alerts.stop();this.setData({alertCenter:null});this.overviewReady=false;this.overviewRefreshPending=false;this.setData({weatherReadable:false,weatherStations:[],weatherStationId:'',weather:null,weatherError:'',weatherLoading:false});this.sequence=(this.sequence||0)+1;this.overviewSequence=(this.overviewSequence||0)+1;this.setData({overview:null,overviewLoading:false,overviewMore:false,workspace:null,events:[],unit:null,bootstrap:null,permissions:{},recordsReadable:false,canRecord:false,followOpen:false,followUnits:[],followLoading:false,loading:false,error:displayError(error)})},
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
      const ids=result.unit_ids;this.setData({followVersion:result.version,followDraft:ids,followUnits:units.map(unit=>({unit_id:unit.unit_id,name:unit.name,checked:ids.includes(unit.unit_id)}))})
    }catch(error){if(same(scope)&&!this.hidden){if(isForbidden(error)){this.deny(error);return}this.setData({followError:displayError(error),followUnits:[]})}}finally{if(same(scope)&&!this.hidden)this.setData({followLoading:false})}
  },
  follows(e){if(!this.data.followPending&&!this.data.followLoading)this.setData({followDraft:e.detail.value})},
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
  monitor(e){const detail=e.detail||{};alerts.openMonitor(f,detail)},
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
