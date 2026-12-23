const clock = require('./record-time')
const states = { FORBIDDEN:'暂无查看权限', NOT_CONFIGURED:'未接入', NO_DATA:'暂无数据', STALE:'未更新', ERROR:'读取失败' }
// 指标名兜底：塘口水质四项 + 地块土壤四项（后端没给 metric_label 时用）
const metrics = {41206:'溶氧',41201:'水温',41202:'pH',41207:'氨氮',41301:'土壤温度',41302:'土壤湿度',41303:'土壤电导率',41304:'土壤pH'}
function stateText(value) { return states[value] || '状态待核对' }
// 手机 JS 引擎没有可用 Intl 时 inspect 给不出 displayLabel：按北京时间（+08:00，无夏令时）自己换算，绝不把原始 ISO 串显示给用户
function beijing(value) { const ms=typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(value)?Date.parse(value):NaN; if(!isFinite(ms))return ''; const d=new Date(ms+8*3600000),p=n=>String(n).padStart(2,'0'); return d.getUTCFullYear()+'-'+p(d.getUTCMonth()+1)+'-'+p(d.getUTCDate())+' '+p(d.getUTCHours())+':'+p(d.getUTCMinutes())+':'+p(d.getUTCSeconds()) }
function time(value) { const result=clock.inspect(value,'Asia/Shanghai'); return result.displayLabel || beijing(value) || value || '采样时间未知' }
// 数字去掉末尾多余的 0；大数加千分位
function amount(value,grouped) {
 const text=String(value);if(!/^-?\d+(\.\d+)?$/.test(text))return text
 const [whole,part='']=text.split('.'),rest=part.replace(/0+$/,'')
 return (grouped?whole.replace(/\B(?=(\d{3})+$)/g,','):whole)+(rest?'.'+rest:'')
}
const filled=value=>value!==null&&value!==undefined&&value!==''&&typeof value!=='boolean'
const HOUR=3600000
// 今天的只写几点几分，往年的只写日期
function shortTime(text,today) { return text.slice(0,10)===today?text.slice(11,16):text.slice(0,4)===today.slice(0,4)?text.slice(5,16):text.slice(0,10) }
/** 列表里的一张塘卡：读数一排；几项都没有就只在塘名下面写一句；时间和提示几项都一样时只写一次，哪一项两小时没更新就标出来。 */
function cardView(row,readings) {
 const field=row.unit_type==='FIELD',production=row.production||{},telemetry=row.telemetry||{},now=Date.now(),today=beijing(new Date(now).toISOString()).slice(0,10)
 const seen=readings.filter(item=>filled(item.value_text)),times=seen.map(item=>Date.parse(item.observed_at)),newest=Math.max(...times.filter(ms=>ms>0)),old=ms=>now-ms>2*HOUR,oneTime=seen.length>0&&times.every(ms=>newest-ms<=HOUR/2)
 const extra=item=>[item.stateText,item.qualityText,item.calibrationText,item.sourceText].filter(Boolean).join(' '),oneNote=seen.length>0&&seen.every(item=>extra(item)===extra(seen[0]))
 const repeated=new Set(readings.map(item=>item.label)).size<readings.length
 const same=telemetry.state==='FORBIDDEN'||!telemetry.state||seen.length?'':!readings.length?telemetry.state:readings.every(item=>item.state===readings[0].state)?readings[0].state:'',quiet=!same?'':same==='NOT_CONFIGURED'?'未接探头':(field?'土壤':'水质')+stateText(same)
 const cells=quiet||telemetry.state==='FORBIDDEN'?[]:readings.map(item=>({key:item.key,gateway_id:item.gateway_id,channel_id:item.channel_id,metric_code:item.metric_code,label:field?item.label.replace(/^土壤/,''):item.label,unit:/[^—–-]/.test(item.unit||'')?item.unit:'',valueText:item.valueText,off:item.state!=='AVAILABLE',old:filled(item.value_text)&&!oneTime&&old(Date.parse(item.observed_at)),
  note:[repeated&&item.point_name,filled(item.value_text)&&!oneTime&&shortTime(item.timeText,today),filled(item.value_text)&&!oneNote&&extra(item)].filter(Boolean).join(' ')}))
 const last=oneTime?seen[times.indexOf(newest)].timeText:''
 const feeding=production.state==='AVAILABLE'?[!(production.active_cycle_count>0)&&!field&&'暂无进行中的轮次',filled(production.today_feed_kg)?'今日已记投喂 '+amount(production.today_feed_kg,true)+' 公斤':production.active_cycle_count>0&&'今日暂无投喂登记'].filter(Boolean).join(' · '):production.state&&production.state!=='FORBIDDEN'?'生产 '+stateText(production.state):''
 return {meta:[filled(row.code)&&'编号 '+row.code,filled(row.area_value)&&filled(row.area_unit)&&amount(row.area_value)+' '+row.area_unit,quiet].filter(Boolean).join(' · '),cells,feeding,
  line:[last&&shortTime(last,today)+' 更新',oneNote&&extra(seen[0])].filter(Boolean).join(' · '),old:!!last&&old(newest)}
}
function unitView(row) {
 const telemetry=row.telemetry||{},production=row.production||{},alerts=row.alerts||{},photos=row.photos||{}
 const view={...row, alertsText:alerts.state==='AVAILABLE' ? alerts.total>0 ? alerts.total+'条进行中预警' : '暂无进行中预警' : stateText(alerts.state),telemetryText:stateText(telemetry.state),productionText:production.state==='AVAILABLE' ? production.active_cycle_count>0 ? '进行中' : '暂无进行中的轮次' : stateText(production.state),feedText:production.state==='AVAILABLE' ? production.today_feed_kg===null || production.today_feed_kg===undefined ? '今日暂无投喂登记' : '今日已记投喂 '+production.today_feed_kg+' 公斤' : '',photoText:photos.state==='AVAILABLE' ? '今日照片 '+photos.today_count+' 张' : stateText(photos.state),readings:(telemetry.items||[]).map((item,index)=>({...item,key:[item.gateway_id,item.channel_id,item.metric_code,index].join(':'),gatewayText:item.gateway_name||String(item.gateway_id||'').slice(-8),channelText:String(item.channel_id||'').length>16?'通道 '+String(item.channel_id).slice(-8):item.channel_id,label:item.metric_label||metrics[item.metric_code]||'监测指标',valueText:item.value_text===null||item.value_text===undefined ? stateText(item.state) : String(item.value_text),stateText:item.state==='AVAILABLE'?'':stateText(item.state),timeText:time(item.observed_at),qualityText:({SUSPECT:'数据待复核',BAD:'采集异常',MISSING:'缺测',UNKNOWN:'质量未知'})[item.quality]||'',calibrationText:({UNVERIFIED:'标定待核验',EXPIRED:'标定已过期',UNKNOWN:'标定状态未知'})[item.calibration_state]||'',sourceText:({TEST_GENERATOR:'演练数据',MANUAL:'人工登记'})[item.source_type]||''}))}
 // 没有预警就不写；读不到要说出来
 return {...view,alertsHint:alerts.state&&!['AVAILABLE','FORBIDDEN'].includes(alerts.state)?'预警'+stateText(alerts.state):'',card:cardView(row,view.readings)}
}
function overviewView(value) {
 const modules=value.modules||{},alerts=modules.alerts||{}
 // 分批取时监测只说这一批的塘：没取全就不下“暂无数据”的结论
 const partial=(modules.telemetry||{}).aggregation_basis==='PAGE_UNITS'&&((value.units||{}).items||[]).length<(value.coverage||{}).selected_unit_count
 const issues=Object.entries(modules).filter(([name,module])=>module&&['ERROR','STALE','NOT_CONFIGURED','NO_DATA'].includes(module.state)&&!(partial&&name==='telemetry'&&module.state==='NO_DATA')).map(([name,module])=>({name:({alerts:'预警',telemetry:'监测',production:'生产',photos:'照片',review:'复核',inventory:'饲料库存'})[name]||'功能模块',text:stateText(module.state)}))
 return {...value,scope_label:value.scope==='COMPANY'&&(value.coverage||{}).company_wide!==true?'授权范围总览':value.scope_label,issues,feedText:amount((modules.production||{}).today_feed_kg,true),stockText:amount((modules.inventory||{}).quantity_kg,true),units:{...(value.units||{}),items:((value.units||{}).items||[]).map(unitView)},modules:{...modules,alerts:{...alerts,label:alerts.state==='AVAILABLE' ? alerts.total>0 ? alerts.total+'条进行中预警' : '本范围暂无进行中预警' : stateText(alerts.state),items:(alerts.items||[]).map(item=>({...item,timeText:time(item.triggered_at),severityText:({CRITICAL:'紧急',HIGH:'高',MEDIUM:'中',LOW:'低',WARNING:'预警'})[item.severity]||'预警',sourceText:item.source_type==='TEST_GENERATOR'?'演练数据':''}))}},generatedText:time(value.generated_at)}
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
