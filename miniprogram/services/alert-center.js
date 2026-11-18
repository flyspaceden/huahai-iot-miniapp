const { modeOf } = require('./admin-auth')
const {displayError}=require('./labels')
const { permissionState } = require('./permissions')
const { time } = require('./overview')
const POLL_MS = 15000
function alertView(row) {
  const code=String(row.pond_code||'').trim(),pond=code ? (/塘$/.test(code)?code:code+'号塘') : row.pond_name||'塘口待核对'
  const isForecast=row.alert_type==='FORECAST'||row.source_type==='WEATHER_FORECAST',label=row.type_label||'预警类型待核对',typeText=row.metric_label&&!label.includes(row.metric_label)?row.metric_label+' · '+label:label
  return {...row,isForecast,timeCaption:isForecast?'预报发布':'采样',locationText:row.show_base_name===false?pond:(row.base_name||'基地待核对')+' · '+pond,typeText:(isForecast?'预测风险 · ':'')+typeText,severityText:({CRITICAL:'紧急',HIGH:'严重',WARNING:'预警',MEDIUM:'预警',LOW:'提示'})[row.severity]||'预警',statusText:['ACTIVE','OPEN'].includes(row.status)?'进行中':['RESOLVED','RECOVERED'].includes(row.status)?'已恢复':row.status==='RETIRED'?'规则已变更':'已结束',valueText:row.value===null||row.value===undefined?'':String(row.value)+(row.unit?' '+row.unit:''),timeText:time(row.observed_at||row.triggered_at),testText:row.test_only||row.source_type==='TEST_GENERATOR'?'演练数据':''}
}
function healthText(health) {
  if(!health)return '监测状态未知'
  if(health.evaluation_state==='NO_SCOPE'||health.authorized_unit_count===0)return '尚未分配监测塘口，请联系公司管理员'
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
function createAlertCenter(platform,session,api,schedule={set:setTimeout,clear:clearTimeout}) {
  let foreground=false,timer=null,sequence=0,audio=null,context='',seen=new Map(),muted=new Map(),listeners=new Set()
  let state={state:'IDLE',items:[],health:null,location_context:null,healthText:'',error:'',errorStatus:0,soundEnabled:false,soundError:'',has_more:false}
  const scopeKey=()=>{const s=session.snapshot();return [modeOf(s),s.userId,s.organizationId,s.generation].join(':')}
  const allowed=()=>{const s=session.snapshot();return !!s.userId&&!!s.organizationId&&(!session.companyReady||session.companyReady(s))&&permissionState(session.load('bootstrap',{}))['iot.alerts.read']===true}
  function emit(patch){state={...state,...patch};for(const listener of listeners){try{listener({...state})}catch(_){}}}
  function stopAudio(){const previous=audio;audio=null;if(previous){try{previous.stop();previous.destroy()}catch(_){}}}
  function stop(){foreground=false;sequence++;if(timer!==null)schedule.clear(timer);timer=null;stopAudio()}
  function reset(){stop();context='';seen=new Map();muted=new Map();emit({state:'IDLE',items:[],health:null,location_context:null,healthText:'',error:'',errorStatus:0,soundEnabled:false,soundError:'',has_more:false})}
  function cue(){
    stopAudio()
    if(typeof platform.createInnerAudioContext!=='function'){emit({soundError:'当前环境不支持声音，请检查微信声音设置'});return}
    try{const player=platform.createInnerAudioContext();audio=player;player.src='/assets/alert-tone.wav';player.obeyMuteSwitch=true
      if(player.onError)player.onError(()=>{if(audio!==player)return;stopAudio();emit({soundError:'声音播放失败，请检查音量后重试'})})
      if(player.onEnded)player.onEnded(()=>{if(audio===player)stopAudio()})
      player.play();if(platform.vibrateLong)platform.vibrateLong({fail:()=>{}})
    }catch(_){stopAudio();emit({soundError:'声音播放失败，请检查音量后重试'})}
  }
  function ring(items){
    let fresh=false
    for(const row of items){
      if(!['ACTIVE','OPEN'].includes(row.status)||row.test_only||row.source_type==='TEST_GENERATOR')continue
      const version=String(row.notification_generation||1)+':'+row.severity
      if(seen.get(row.alert_id)!==version){seen.set(row.alert_id,version);if(row.muted!==true)fresh=true}
    }
    while(seen.size>1000)seen.delete(seen.keys().next().value)
    if(fresh&&state.soundEnabled)cue()
  }
  async function refresh(){
    if(!foreground||!allowed()){reset();return}
    if(timer!==null)schedule.clear(timer);timer=null
    const key=scopeKey(),request=++sequence
    if(key!==context){context=key;seen=new Map();muted=new Map();stopAudio();emit({state:'LOADING',items:[],health:null,location_context:null,healthText:'',error:'',errorStatus:0,soundEnabled:session.load('alert-sound-enabled',false)===true,soundError:'',has_more:false})}
    try{
      const result=await api.get('/alert-center?status=ACTIVE')
      if(!foreground||request!==sequence||key!==scopeKey())return
      if(!result||!Array.isArray(result.items)||!result.health)throw new Error('预警中心返回不完整，请重试')
      const items=result.items.map(row=>alertView(muted.get(row.alert_id)===row.notification_generation?{...row,muted:true}:row));ring(items)
      emit({state:'AVAILABLE',items,health:result.health,location_context:result.location_context||null,healthText:healthText(result.health),error:'',errorStatus:0,has_more:result.has_more===true})
    }catch(error){
      if(!foreground||request!==sequence||key!==scopeKey())return
      stopAudio();if(error.status===403)stop();emit({state:error.status===404?'NOT_CONFIGURED':'ERROR',items:[],health:null,location_context:null,healthText:'',errorStatus:error.status||0,error:error.status===404?'预警中心尚未配置':displayError(error,'预警读取失败，不能判断现场是否正常'),soundEnabled:error.status===403?false:state.soundEnabled,has_more:false})
    }finally{if(foreground&&request===sequence&&key===scopeKey())timer=schedule.set(()=>{timer=null;refresh()},POLL_MS)}
  }
  function start(){if(!allowed()){reset();return}if(foreground&&context===scopeKey())return;stop();foreground=true;return refresh()}
  function toggleSound(){if(!allowed())throw new Error('暂无预警查看权限');const enabled=!state.soundEnabled;session.save('alert-sound-enabled',enabled);emit({soundEnabled:enabled,soundError:''});if(enabled)cue();else stopAudio()}
  const canSubscribeMessages = () => modeOf(session.snapshot()) === 'WECHAT_BEARER'
  async function subscribeMessages(commandId){
    if (!canSubscribeMessages()) throw Object.assign(new Error('管理员未绑定微信身份，可在页面查看预警并开启声音'), { reason_code: 'WECHAT_IDENTITY_REQUIRED' })
    if(!allowed())throw new Error('暂无预警查看权限')
    const key=scopeKey(),config=await api.get('/alert-notifications/config')
    if(key!==scopeKey())throw new Error('公司已切换，请重新开启通知')
    const ids=config&&config.template_ids
    if(!config||config.state!=='AVAILABLE')throw new Error(config&&config.reason||'微信预警通知尚未配置')
    if(config.mode!=='SUBSCRIBE'||!Array.isArray(ids)||!ids.length||ids.length>3||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!id.trim()))throw new Error('微信通知模板配置需要核对')
    if(typeof platform.requestSubscribeMessage!=='function')throw new Error('当前微信版本不支持消息授权，请升级微信')
    const result=await new Promise((resolve,reject)=>platform.requestSubscribeMessage({tmplIds:ids,success:resolve,fail:()=>reject(new Error('未完成微信通知授权，请重试'))}))
    if(key!==scopeKey())throw new Error('公司已切换，已丢弃旧授权结果')
    const template_results={};for(const id of ids){if(!['accept','reject','ban'].includes(result[id]))throw new Error('微信未返回完整的模板授权结果');template_results[id]=result[id]}
    const saved=await api.post('/alert-notifications/subscriptions',{template_results,client_command_id:commandId})
    if(key!==scopeKey())throw new Error('公司已切换，请重新读取通知状态')
    if(!saved||saved.saved!==true||saved.source!=='CLIENT_REPORTED'||!saved.template_results||Array.isArray(saved.template_results)||Object.keys(saved.template_results).length!==ids.length||ids.some(id=>saved.template_results[id]!==template_results[id]))throw new Error('通知授权保存结果未确认，请重新开启一次通知')
    return Object.values(template_results).some(value=>value==='accept')?'已记录一次通知授权，实际发送由微信校验':'本次未开启微信通知'
  }
  async function mute(row,commandId){
    if(!allowed())throw new Error('暂无预警查看权限')
    if(!row||!row.alert_id||!Number.isSafeInteger(row.notification_generation)||row.notification_generation<1)throw new Error('预警版本不完整，请重新读取')
    const key=scopeKey();stopAudio()
    const result=await api.post('/alert-center/'+encodeURIComponent(row.alert_id)+'/mute',{client_command_id:commandId,notification_generation:row.notification_generation})
    if(key!==scopeKey())throw new Error('公司已切换，已丢弃旧提醒设置')
    if(!result||result.alert_id!==row.alert_id||result.notification_generation!==row.notification_generation||result.muted!==true)throw new Error('停止提醒结果未确认，请重新读取')
    muted.set(row.alert_id,row.notification_generation)
    emit({items:state.items.map(item=>item.alert_id===row.alert_id&&item.notification_generation===row.notification_generation?{...item,muted:true}:item)})
    return result
  }
  if(session.subscribe)session.subscribe(reset)
  return {start,stop,refresh,reset,stopAudio,toggleSound,canSubscribeMessages,subscribeMessages,mute,snapshot:()=>({...state}),subscribe(listener){listeners.add(listener);listener({...state});return()=>listeners.delete(listener)}}
}
module.exports={createAlertCenter,alertView,healthText,POLL_MS}
