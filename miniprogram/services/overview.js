const clock = require('./record-time')
const states = { FORBIDDEN:'暂无查看权限', NOT_CONFIGURED:'未接入', NO_DATA:'暂无数据', STALE:'未更新', ERROR:'读取失败' }
// 指标名兜底：塘口水质四项 + 地块土壤四项（后端没给 metric_label 时用）
const metrics = {41206:'溶氧',41201:'水温',41202:'pH',41207:'氨氮',41301:'土壤温度',41302:'土壤湿度',41303:'土壤电导率',41304:'土壤pH'}
function stateText(value) { return states[value] || '状态待核对' }
// 手机 JS 引擎没有可用 Intl 时 inspect 给不出 displayLabel：按北京时间（+08:00，无夏令时）自己换算，绝不把原始 ISO 串显示给用户
function beijing(value) { const ms=typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(value)?Date.parse(value):NaN; if(!isFinite(ms))return ''; const d=new Date(ms+8*3600000),p=n=>String(n).padStart(2,'0'); return d.getUTCFullYear()+'-'+p(d.getUTCMonth()+1)+'-'+p(d.getUTCDate())+' '+p(d.getUTCHours())+':'+p(d.getUTCMinutes())+':'+p(d.getUTCSeconds()) }
function time(value) { const result=clock.inspect(value,'Asia/Shanghai'); return result.displayLabel || beijing(value) || value || '采样时间未知' }
function unitView(row) {
 const telemetry=row.telemetry||{},production=row.production||{},alerts=row.alerts||{},photos=row.photos||{}
 return {...row, alertsText:alerts.state==='AVAILABLE' ? alerts.total>0 ? alerts.total+'条进行中预警' : '暂无进行中预警' : stateText(alerts.state),telemetryText:stateText(telemetry.state),productionText:production.state==='AVAILABLE' ? production.active_cycle_count>0 ? '进行中' : '暂无进行中的轮次' : stateText(production.state),feedText:production.state==='AVAILABLE' ? production.today_feed_kg===null || production.today_feed_kg===undefined ? '今日暂无投喂登记' : '今日已记投喂 '+production.today_feed_kg+' 公斤' : '',photoText:photos.state==='AVAILABLE' ? '今日照片 '+photos.today_count+' 张' : stateText(photos.state),readings:(telemetry.items||[]).map((item,index)=>({...item,key:[item.gateway_id,item.channel_id,item.metric_code,index].join(':'),gatewayText:item.gateway_name||String(item.gateway_id||'').slice(-8),channelText:String(item.channel_id||'').length>16?'通道 '+String(item.channel_id).slice(-8):item.channel_id,label:item.metric_label||metrics[item.metric_code]||'监测指标',valueText:item.value_text===null||item.value_text===undefined ? stateText(item.state) : String(item.value_text),stateText:item.state==='AVAILABLE'?'':stateText(item.state),timeText:time(item.observed_at),qualityText:({SUSPECT:'数据待复核',BAD:'采集异常',MISSING:'缺测',UNKNOWN:'质量未知'})[item.quality]||'',calibrationText:({UNVERIFIED:'标定待核验',EXPIRED:'标定已过期',UNKNOWN:'标定状态未知'})[item.calibration_state]||'',sourceText:({TEST_GENERATOR:'演练数据',MANUAL:'人工登记'})[item.source_type]||''}))}
}
function overviewView(value) {
 const modules=value.modules||{},alerts=modules.alerts||{}
 // 分批取时监测只说这一批的塘：没取全就不下“暂无数据”的结论
 const partial=(modules.telemetry||{}).aggregation_basis==='PAGE_UNITS'&&((value.units||{}).items||[]).length<(value.coverage||{}).selected_unit_count
 const issues=Object.entries(modules).filter(([name,module])=>module&&['ERROR','STALE','NOT_CONFIGURED','NO_DATA'].includes(module.state)&&!(partial&&name==='telemetry'&&module.state==='NO_DATA')).map(([name,module])=>({name:({alerts:'预警',telemetry:'监测',production:'生产',photos:'照片',review:'复核',inventory:'饲料库存'})[name]||'功能模块',text:stateText(module.state)}))
 return {...value,scope_label:value.scope==='COMPANY'&&(value.coverage||{}).company_wide!==true?'授权范围总览':value.scope_label,issues,units:{...(value.units||{}),items:((value.units||{}).items||[]).map(unitView)},modules:{...modules,alerts:{...alerts,label:alerts.state==='AVAILABLE' ? alerts.total>0 ? alerts.total+'条进行中预警' : '本范围暂无进行中预警' : stateText(alerts.state),items:(alerts.items||[]).map(item=>({...item,timeText:time(item.triggered_at),severityText:({CRITICAL:'紧急',HIGH:'高',MEDIUM:'中',LOW:'低',WARNING:'预警'})[item.severity]||'预警',sourceText:item.source_type==='TEST_GENERATOR'?'演练数据':''}))}},generatedText:time(value.generated_at)}
}
function readUnit(f,id) {
 if (!id) return f.selectedUnit()
 const boot=f.session.load('bootstrap',{}),directory=f.session.load('directory',{}),unit=[...(boot.units||[]),...(directory.units||[])].find(row=>row.unit_id===id)
 if (!unit) return {unit_id:id,name:'生产单元'}
 const station=[...(boot.stations||[]),...(directory.stations||[])].find(row=>row.station_id===unit.station_id),group=[...(boot.groups||[]),...(directory.groups||[])].find(row=>row.group_id===unit.group_id)
 return {...unit,path:[station&&station.name,group&&group.name,unit.name].filter(Boolean).join(' / ')}
}
// 全部塘口的概况，按塘名一批批读：先要眼前这一屏，后面的接着补。onRows 每读到一批就交一次已有的，返回 false 就不往下读了
async function overviewUnits(f,onRows){
 const rows=new Map()
 for(let offset=0;;){
  const result=await f.api.get('/overview'+f.query({scope:'COMPANY',sort:'name',limit:offset?50:20,offset})),page=result&&result.units
  if(!page||!Array.isArray(page.items))throw new Error('列表返回格式异常，请重试')
  const before=rows.size
  page.items.forEach(row=>rows.set(row.unit_id,row));offset+=page.items.length
  // 说后面还有，却一口新塘都没给：不一直问下去
  if(page.has_more&&rows.size===before)throw new Error('列表分页异常，请重试')
  const all=[...rows.values()]
  if(!page.has_more||!page.items.length||onRows&&onRows(all)===false)return all
 }
}
function isForbidden(error){return error&&error.status===403}
module.exports={stateText,time,unitView,overviewView,readUnit,overviewUnits,isForbidden}
