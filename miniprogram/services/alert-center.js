const { modeOf } = require('./admin-auth')
const {displayError}=require('./labels')
const { permissionState } = require('./permissions')
const { time } = require('./overview')
const { uuid } = require('./queue')
const { rowView } = require('./alerts')
const POLL_MS = 15000
const GRANT_ENOUGH = 20, GRANT_INTERVAL_MS = 2 * 60 * 1000
function alertView(row) {
  const code=String(row.pond_code||'').trim(),pond=code ? (/塘$/.test(code)?code:code+'号塘') : row.pond_name||'塘口待核对'
  const isForecast=row.alert_type==='FORECAST'||row.source_type==='WEATHER_FORECAST',label=row.type_label||'预警类型待核对',typeText=row.metric_label&&!label.includes(row.metric_label)?row.metric_label+' · '+label:label
  return {...row,isForecast,timeCaption:isForecast?'预报发布':'采样',locationText:row.show_base_name===false?pond:(row.base_name||'基地待核对')+' · '+pond,typeText:(isForecast?'预测风险 · ':'')+typeText,severityText:({CRITICAL:'紧急',HIGH:'严重',WARNING:'预警',MEDIUM:'预警',LOW:'提示'})[row.severity]||'预警',statusText:['ACTIVE','OPEN'].includes(row.status)?'进行中':['RESOLVED','RECOVERED'].includes(row.status)?'已恢复':row.status==='RETIRED'?'规则已变更':'已结束',valueText:row.value===null||row.value===undefined?'':String(row.value)+(row.unit?' '+row.unit:''),timeText:time(row.observed_at||row.triggered_at),testText:row.test_only||row.source_type==='TEST_GENERATOR'?'演练数据':''}
}
function healthText(health) {
  if(!health)return '监测状态未知'
  if(health.evaluation_state==='NO_SCOPE'||health.authorized_unit_count===0)return '尚未分配监测塘口，请联系场长或公司超级管理员'
  const facts=[]
  if(health.evaluation_state==='NOT_STARTED')facts.push(Number.isInteger(health.started_rule_count)&&health.started_rule_count>0?'部分预警尚未启动':'持续监测尚未启动')
  else if(health.evaluation_state==='STALE')facts.push('持续监测已中断')
  else if(health.evaluation_state!=='RUNNING')facts.push('持续监测状态未知')
  if(Number.isInteger(health.unknown_rule_count)&&health.unknown_rule_count>0)facts.push(health.unknown_rule_count+'项预警依据不足')
  if(health.units_without_sensors>0)facts.push(health.units_without_sensors+'个塘未接入探头')
  if(health.stale_units>0)facts.push(health.stale_units+'个塘数据未更新')
  if(Number.isInteger(health.unconfigured_units)&&health.unconfigured_units>=0){if(health.unconfigured_units>0)facts.push(health.unconfigured_units+'个塘基础预警未配置')}else facts.push('基础预警配置覆盖尚未核实')
  if(Number.isInteger(health.unknown_sensor_units)&&health.unknown_sensor_units>=0){if(health.unknown_sensor_units>0)facts.push(health.unknown_sensor_units+'个塘监测尚未核实')}else facts.push('探头接入范围尚未核实')
  if(Number.isInteger(health.standard_incomplete_units)&&health.standard_incomplete_units>0)facts.push('鱼种标准未齐 '+health.standard_incomplete_units+'塘')
  if(Number.isInteger(health.standard_conflict_units)&&health.standard_conflict_units>0)facts.push('混养标准冲突 '+health.standard_conflict_units+'塘')
  return facts.join('；')
}
// 工作台预警入口：前台时每 15 秒读一次全部“进行中（无人处理）”预警和计数；红点与首页只用前 3 条，声音看全部。
const SOUND_PAGE = 200, SOUND_PAGES = 5, SHOWN = 3
// 跟着 next_cursor 读完进行中预警（每页 200 条，最多 5 页）；只有第一页的计数可信，后续页去重拼接。
async function readActive(api){
  const first=await api.get('/alerts?status=active&limit='+SOUND_PAGE)
  if(!first||!Array.isArray(first.items)||!first.counts)throw new Error('预警读取不完整，请重试')
  const rows=first.items.slice(),seen=new Set(rows.map(row=>row.alert_id))
  let cursor=first.next_cursor
  for(let page=1;page<SOUND_PAGES&&cursor;page++){
    const next=await api.get('/alerts?status=active&limit='+SOUND_PAGE+'&cursor='+encodeURIComponent(cursor))
    if(!next||!Array.isArray(next.items))break
    for(const row of next.items)if(!seen.has(row.alert_id)){seen.add(row.alert_id);rows.push(row)}
    if(!next.next_cursor||next.next_cursor===cursor)break
    cursor=next.next_cursor
  }
  return {rows,counts:first.counts}
}
function createAlertCenter(platform,session,api,schedule={set:setTimeout,clear:clearTimeout},now=()=>Date.now()) {
  let foreground=false,timer=null,sequence=0,audio=null,context='',seen=new Map(),listeners=new Set()
  let grantConfig=null,grantLoading=null,granting=false,channels=null,lastPromptAt=null
  const EMPTY_COUNTS={active:0,handling:0,recovered_today:0}
  let state={state:'IDLE',items:[],counts:EMPTY_COUNTS,signature:'',error:'',errorStatus:0,soundEnabled:false,soundError:''}
  const scopeKey=()=>{const s=session.snapshot();return [modeOf(s),s.userId,s.organizationId,s.generation].join(':')}
  const allowed=()=>{const s=session.snapshot();return !!s.userId&&!!s.organizationId&&(!session.companyReady||session.companyReady(s))&&permissionState(session.load('bootstrap',{}))['iot.alerts.read']===true}
  function emit(patch){state={...state,...patch};for(const listener of listeners){try{listener({...state})}catch(_){}}}
  function stopAudio(){const previous=audio;audio=null;if(previous){try{previous.stop();previous.destroy()}catch(_){}}}
  function stop(){foreground=false;sequence++;if(timer!==null)schedule.clear(timer);timer=null;stopAudio()}
  function reset(){stop();context='';seen=new Map();grantConfig=null;grantLoading=null;channels=null;lastPromptAt=null;emit({state:'IDLE',items:[],counts:EMPTY_COUNTS,signature:'',error:'',errorStatus:0,soundEnabled:false,soundError:''})}
  function cue(){
    stopAudio()
    if(typeof platform.createInnerAudioContext!=='function'){emit({soundError:'当前环境不支持声音，请检查微信声音设置'});return}
    try{const player=platform.createInnerAudioContext();audio=player;player.src='/assets/alert-tone.wav';player.obeyMuteSwitch=true
      if(player.onError)player.onError(()=>{if(audio!==player)return;stopAudio();emit({soundError:'声音播放失败，请检查音量后重试'})})
      if(player.onEnded)player.onEnded(()=>{if(audio===player)stopAudio()})
      player.play();if(platform.vibrateLong)platform.vibrateLong({fail:()=>{}})
    }catch(_){stopAudio();emit({soundError:'声音播放失败，请检查音量后重试'})}
  }
  // 新出现的、或升级为严重的无人处理预警才响一次；已有人处理的不在这份列表里，不会再响。
  function ring(items){
    let fresh=false
    for(const row of items){const version=row.severity;if(seen.get(row.alert_id)!==version){seen.set(row.alert_id,version);fresh=true}}
    while(seen.size>1000)seen.delete(seen.keys().next().value)
    if(fresh&&state.soundEnabled)cue()
  }
  async function refresh(){
    if(!foreground||!allowed()){reset();return}
    if(timer!==null)schedule.clear(timer);timer=null
    const key=scopeKey(),request=++sequence
    if(key!==context){context=key;seen=new Map();grantConfig=null;grantLoading=null;channels=null;lastPromptAt=null;stopAudio();emit({state:'LOADING',items:[],counts:EMPTY_COUNTS,signature:'',error:'',errorStatus:0,soundEnabled:session.load('alert-sound-enabled',false)===true,soundError:''});prepareGrant().catch(()=>{})}
    try{
      const result=await readActive(api)
      if(!foreground||request!==sequence||key!==scopeKey())return
      const all=result.rows.map(row=>rowView(row)),items=all.slice(0,SHOWN),counts={...EMPTY_COUNTS,...result.counts};ring(all)
      emit({state:'AVAILABLE',items,counts,signature:[counts.active,counts.handling,counts.recovered_today,...items.map(row=>row.alert_id+':'+row.revision)].join('|'),error:'',errorStatus:0})
    }catch(error){
      if(!foreground||request!==sequence||key!==scopeKey())return
      stopAudio();if(error.status===403)stop();emit({state:'ERROR',items:[],counts:EMPTY_COUNTS,errorStatus:error.status||0,error:displayError(error,'预警读取失败，不能判断现场是否正常'),soundEnabled:error.status===403?false:state.soundEnabled})
    }finally{if(foreground&&request===sequence&&key===scopeKey())timer=schedule.set(()=>{timer=null;refresh()},POLL_MS)}
  }
  function start(){if(!allowed()){reset();return}if(foreground&&context===scopeKey())return;stop();foreground=true;return refresh()}
  function toggleSound(){if(!allowed())throw new Error('暂无预警查看权限');const enabled=!state.soundEnabled;session.save('alert-sound-enabled',enabled);emit({soundEnabled:enabled,soundError:''});if(enabled)cue();else stopAudio()}
  const canSubscribeMessages = () => modeOf(session.snapshot()) === 'WECHAT_BEARER'
  // 本人剩余提醒次数缓存（本次登录内有效）：“我的”页和预警页每次打开都会刷新。
  function noteChannels(value){const remaining=value&&value.miniapp&&Number.isSafeInteger(value.miniapp.remaining)?value.miniapp.remaining:null;channels={key:scopeKey(),remaining};return remaining}
  function knownRemaining(){return channels&&channels.key===scopeKey()?channels.remaining:null}
  // 预先读好订阅模板编号和剩余次数：微信要求在点击当下同步调起授权，不能先等网络。
  function prepareGrant(){
    if(!canSubscribeMessages()||!allowed())return Promise.resolve(null)
    const key=scopeKey()
    if(channels===null||channels.key!==key)api.get('/me/alert-channels').then(value=>{if(key===scopeKey())noteChannels(value)}).catch(()=>{})
    if(grantConfig&&grantConfig.key===key)return Promise.resolve(grantConfig)
    if(grantLoading&&grantLoading.key===key)return grantLoading.promise
    const promise=api.get('/alert-notifications/config').then(config=>{
      const ids=config&&config.state==='AVAILABLE'&&config.mode==='SUBSCRIBE'&&Array.isArray(config.template_ids)?config.template_ids.filter(id=>typeof id==='string'&&id.trim()).slice(0,3):[]
      if(key!==scopeKey())return null
      grantConfig={key,ids};return grantConfig
    }).catch(()=>null).finally(()=>{if(grantLoading&&grantLoading.promise===promise)grantLoading=null})
    grantLoading={key,promise};return promise
  }
  // 顺带攒次数的节流：还剩 ≥20 条不弹；两次弹窗至少隔 2 分钟。用户在“多攒几次”上主动点击时 force 跳过节流。
  function throttled(){const remaining=knownRemaining();if(remaining!==null&&remaining>=GRANT_ENOUGH)return true;return lastPromptAt!==null&&now()-lastPromptAt<GRANT_INTERVAL_MS}
  // 按钮点击时顺带攒一次提醒次数：同步调起微信授权，结果在后台登记；失败、拒绝、未配置一律静默，绝不抛出。
  function collectGrant(options={}){
    try{
      if(granting||!canSubscribeMessages()||!allowed())return Promise.resolve(null)
      const key=scopeKey(),config=grantConfig&&grantConfig.key===key?grantConfig:null
      if(!config){prepareGrant().catch(()=>{});return Promise.resolve(null)}
      if(!config.ids.length||typeof platform.requestSubscribeMessage!=='function')return Promise.resolve(null)
      if(!(options&&options.force)&&throttled())return Promise.resolve(null)
      granting=true;lastPromptAt=now()
      const asked=new Promise(resolve=>{try{platform.requestSubscribeMessage({tmplIds:config.ids,success:resolve,fail:()=>resolve(null)})}catch(_){resolve(null)}})
      return asked.then(result=>{
        if(!result||key!==scopeKey())return null
        const template_results={}
        for(const id of config.ids)if(['accept','reject','ban','filter'].includes(result[id]))template_results[id]=result[id]
        if(!Object.keys(template_results).length)return null
        return api.post('/alert-notifications/subscriptions',{template_results,client_command_id:uuid()}).then(()=>{
          const accepted=Object.values(template_results).includes('accept')
          if(accepted&&knownRemaining()!==null&&key===scopeKey())channels={key,remaining:channels.remaining+1}
          return accepted?'ACCEPTED':'DECLINED'
        })
      }).catch(()=>null).finally(()=>{granting=false})
    }catch(_){granting=false;return Promise.resolve(null)}
  }
  if(session.subscribe)session.subscribe(reset)
  return {start,stop,refresh,reset,stopAudio,toggleSound,canSubscribeMessages,prepareGrant,collectGrant,noteChannels,snapshot:()=>({...state}),subscribe(listener){listeners.add(listener);listener({...state});return()=>listeners.delete(listener)}}
}
module.exports={createAlertCenter,alertView,healthText,POLL_MS,GRANT_ENOUGH,GRANT_INTERVAL_MS,SOUND_PAGE}
