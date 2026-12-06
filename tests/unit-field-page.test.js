const assert=require('node:assert/strict'),test=require('node:test')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const {farm,page}=require('./production-page-harness')

const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve()}
const overview=units=>({scope:'COMPANY',scope_label:'授权范围',generated_at:'2026-12-05T07:00:00Z',coverage:{selected_unit_count:units.length},modules:{},units:{items:units,has_more:false}})
const soil={gateway_id:'00000000-0000-4000-8000-000000000001',channel_id:'soil-1',metric_code:41302,metric_label:'土壤湿度',value_text:'24.6',unit:'%',observed_at:'2026-12-05T06:55:00Z',state:'AVAILABLE'}
const ALL=['production.read','iot.telemetry.read','iot.alerts.read','iot.weather.read']

const NUTRIENTS={available:true,sampled_on:'2026-12-01',institution:'示例检测中心',document_id:'d1',asset_id:'a1',stale:false,basis:'全国第二次土壤普查养分分级',items:[{code:'N',element:'氮',name:'碱解氮',value_text:'85',unit:'mg/kg',grade:4,grade_label:'四级偏低',hint:'氮偏低，建议补充氮肥，具体用量请农技人员确定'},{code:'P',element:'磷',name:'有效磷',value_text:'22.5',unit:'mg/kg',grade:2,grade_label:'二级较丰富',hint:'磷含量充足'},{code:'K',element:'钾',name:'速效钾',value_text:null,unit:'mg/kg',grade:null,grade_label:null,hint:'这次化验没有这一项'}]}

async function openUnit(extra,{permissions=ALL,platform={}}={}){
 // 权限可以写成数组，也可以写成 {'lab.read':true} 这样的对象
 if(!Array.isArray(permissions))permissions=Object.keys(permissions).filter(code=>permissions[code])
 const unit={unit_id:'u1',name:'示例单元',station_id:'s1',group_id:'g1',...extra}
 const h=farm(url=>url==='/units/u1/soil-nutrients'?NUTRIENTS:url.startsWith('/overview?')?overview([{...unit,alerts:{state:'AVAILABLE',total:0,items:[]},telemetry:{state:'AVAILABLE',items:[soil]},production:{state:'AVAILABLE',active_cycle_count:0},photos:{state:'AVAILABLE',today_count:0}}]):url.startsWith('/stations/')?{configured:false,items:[]}:url.startsWith('/units/u1/iot/series')?{items:[{...soil,source_type:'DEVICE',quality:'GOOD',value:'24.1'},{...soil,source_type:'DEVICE',quality:'GOOD',value:'25.0'}]}:{items:[]})
 h.f.session.save('bootstrap',{member:{permissions},units:[unit]})
 const p=page('unit',h.f,platform);p.onLoad({unit_id:unit.unit_id});await p.reload();await flush()
 return {h,p,get requests(){return h.requests.map(r=>r.path)}}
}

test('地块详情加载土壤曲线、设备和气象站，塘口详情不加载', async () => {
  const field = await openUnit({ unit_type: 'FIELD', station_id: 's1' })
  assert.ok(field.requests.some(p => p.includes('/stations/s1/weather-observed')))
  assert.ok(field.requests.some(p => p.includes('/device-board?unit_id=')))
  assert.ok(!field.requests.some(p => p.includes('/water-analysis')))
  const pond = await openUnit({ unit_type: 'POND', station_id: 's1' })
  assert.ok(!pond.requests.some(p => p.includes('/weather-observed')))
})

test('地块点读数在卡片下展开曲线，不跳页；塘口点读数照旧跳本塘读数', async () => {
  const field = await openUnit({ unit_type: 'FIELD' })
  await field.p.monitor({detail:{unit_id:'u1',gateway_id:soil.gateway_id,channel_id:soil.channel_id,metric_code:41302}});await flush()
  assert.deepEqual(field.h.routes, [])
  const series = field.requests.find(p => p.startsWith('/units/u1/iot/series'))
  assert.match(series, /buckets=48/); assert.match(series, /channel_id=soil-1/)
  assert.deepEqual(field.p.data.fieldCurve.points, [24.1, 25])
  const pond = await openUnit({ unit_type: 'POND' })
  pond.p.monitor({detail:{unit_id:'u1',gateway_id:soil.gateway_id,channel_id:soil.channel_id}})
  assert.match(pond.h.routes[0], /^\/pages\/alerts\/pond\/index/)
})

test('没有气象权限不读气象站，没有监测权限不读设备', async () => {
  const field = await openUnit({ unit_type: 'FIELD' }, { permissions: ['production.read'] })
  assert.ok(!field.requests.some(p => p.includes('/weather-observed')))
  assert.ok(!field.requests.some(p => p.includes('/device-board')))
  assert.equal(field.p.data.fieldObserved, null)
  assert.equal(field.p.data.fieldDevices, null)
})

test('地块读数没有通道时点了不做事，不进塘口提醒页', async () => {
  const field = await openUnit({ unit_type: 'FIELD' })
  field.p.monitor({detail:{unit_id:'u1',gateway_id:'',channel_id:''}});await flush()
  assert.deepEqual(field.h.routes, []); assert.equal(field.p.data.fieldCurve, null)
})

test('首页和生产列表卡片：地块读数进地块详情，塘口读数照旧进本塘读数页', () => {
  for (const route of ['home', 'daily/context']) {
    const h=farm(),p=page(route,h.f);h.permissions(['iot.telemetry.read'])
    p.monitor({detail:{unit_id:'u1',unit_type:'FIELD',gateway_id:soil.gateway_id,channel_id:soil.channel_id,metric_code:41302}})
    p.monitor({detail:{unit_id:'u2',unit_type:'POND',gateway_id:soil.gateway_id,channel_id:'ch-1'}})
    assert.deepEqual(h.routes, ['/pages/unit/index?unit_id=u1','/pages/alerts/pond/index?unit_id=u2&gateway_id='+soil.gateway_id+'&channel_id=ch-1'], route)
  }
})

test('读数卡片：点读数带上单元类型；地块不显示预警角标', () => {
  const dir=path.join(__dirname,'../miniprogram/components/unit-summary');let def
  vm.runInNewContext(fs.readFileSync(path.join(dir,'index.js'),'utf8'),{Component:x=>def=x})
  const events=[],self={properties:{unit:{unit_id:'u1',unit_type:'FIELD'}},triggerEvent:(name,detail)=>events.push(detail)}
  def.methods.monitor.call(self,{currentTarget:{dataset:{gateway:'g',channel:'c',metric:41302}}})
  assert.equal(events[0].unit_type,'FIELD'); assert.equal(events[0].metric_code,41302)
  const source=fs.readFileSync(path.join(dir,'index.wxml'),'utf8'),cond=source.match(/<button wx:if="\{\{([^}]*)\}\}" class="summary-button alert/)[1]
  const shows=unit=>new Function('unit','return Boolean('+cond+')')(unit)
  assert.equal(shows({unit_type:'FIELD',alerts:{state:'AVAILABLE',total:1}}), false)
  assert.equal(shows({unit_type:'POND',alerts:{state:'AVAILABLE',total:1}}), true)
})

test('地块详情有检测资料权限才读化验值，塘口详情不读', async () => {
  const field = await openUnit({ unit_type: 'FIELD' }, { permissions: { 'lab.read': true } })
  assert.ok(field.requests.some(p => p.endsWith('/soil-nutrients')))
  assert.equal(field.p.data.fieldNutrients.cells[0].gradeLabel, '四级偏低')
  const noLab = await openUnit({ unit_type: 'FIELD' }, { permissions: {} })
  assert.ok(!noLab.requests.some(p => p.endsWith('/soil-nutrients')))
  assert.equal(noLab.p.data.fieldNutrients, null)
  const pond = await openUnit({ unit_type: 'POND' }, { permissions: { 'lab.read': true } })
  assert.ok(!pond.requests.some(p => p.endsWith('/soil-nutrients')))
})

test('地块化验值：查看化验单走看原件流程且不带转发菜单', async () => {
  const opened=[]
  const field = await openUnit({ unit_type: 'FIELD' }, { permissions: ['lab.edit'], platform: { getFileSystemManager: () => ({ readFile: o => o.success({ data: Uint8Array.from(Buffer.from('%PDF', 'latin1')).buffer }) }), openDocument: o => { opened.push(o); o.success() } } })
  const asked=[];field.h.f.files.download=async(assetId,options)=>{asked.push([assetId,options.purpose]);return '/tmp/wxfile-lab'}
  await field.p.openLab({detail:{assetId:'a1'}})
  assert.deepEqual(asked, [['a1','VIEW']])
  assert.equal(opened[0].showMenu, false); assert.equal(opened[0].fileType, 'pdf'); assert.equal(opened[0].filePath, '/tmp/wxfile-lab')
})
