const assert=require('node:assert/strict'),test=require('node:test')
const fs=require('node:fs'),path=require('node:path')
const {farm,page,deferred,offline,failure,pick}=require('./production-page-harness')
const {weatherView}=require('../miniprogram/services/weather')
const stations=[{station_id:'base-a',name:'甲基地'},{station_id:'base-b',name:'乙基地'}]
const result=id=>({station_id:id,station_name:id,state:'NOT_CONFIGURED',reason_code:'WEATHER_PROVIDER_NOT_CONFIGURED',location_basis:'BASE_LOCATION',provider:null,current:null,forecast:[]})
const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve()}

test('未接入、缺基地位置和演练位置明确区分，不接收假实时天气',()=>{
 assert.equal(weatherView(result('base-a')).statusText,'天气服务未接入')
 assert.equal(weatherView({...result('a'),reason_code:'BASE_LOCATION_MISSING'}).statusText,'基地位置尚未设置')
 assert.equal(weatherView({...result('a'),reason_code:'TEST_BASE_LOCATION'}).statusText,'演练基地，天气未接入')
 assert.throws(()=>weatherView({...result('a'),state:'AVAILABLE',current:{temperature:25}}),/暂不可用/)
 assert.throws(()=>weatherView({...result('a'),location_basis:'PHONE_GPS'}),/暂不可用/)
})

test('多基地总览不借当前作业塘选天气；基地目录完整分页，选天气不改作业对象',async()=>{
 const h=farm(url=>url==='/weather/stations'?{items:[stations[0]],has_more:true,next_cursor:'next'}:url==='/weather/stations?cursor=next'?{items:[stations[1]],has_more:false}:result('base-b')),p=page('home',h.f)
 h.f.setUnit({unit_id:'pond-a',station_id:'base-a'});await p.loadWeatherStations()
 assert.equal(p.data.weatherStationId,'');assert.equal(p.data.weather,null);assert.equal(p.data.weatherStations.length,2)
 assert(h.requests.every(request=>!request.path.endsWith('/weather')))
 await p.weatherBase(pick(1));assert.equal(p.data.weather.station_id,'base-b');assert.equal(h.f.selectedUnit().unit_id,'pond-a')
 assert.equal(h.f.session.load('weather-base'),'base-b');assert(h.requests.every(request=>request.method==='GET'))
})

test('单基地直显未接入，不制造温度或晴雨，失效记忆不改选其它多基地',async()=>{
 const h=farm(url=>url==='/weather/stations'?{items:[stations[0]],has_more:false}:result('base-a')),p=page('home',h.f)
 await p.loadWeatherStations();assert.equal(p.data.weatherStationId,'base-a');assert.equal(p.data.weather.statusText,'天气服务未接入');assert.equal(p.data.weather.current,null)
 h.f.session.save('weather-base','deleted-base');h.respond(()=>({items:stations,has_more:false}));await p.loadWeatherStations();assert.equal(p.data.weatherStationId,'');assert.equal(p.data.weather,null)
})

test('切天气基地、公司或离页时迟到天气不覆盖新数据',async()=>{
 const old=deferred(),h=farm(url=>url==='/stations/base-a/weather'?old.promise:result('base-b')),p=page('home',h.f)
 p.setData({weatherStations:stations});const reading=p.weatherBase(pick(0));await flush();await p.weatherBase(pick(1));old.resolve(result('base-a'));await reading
 assert.equal(p.data.weather.station_id,'base-b')
 const waiting=deferred();h.respond(()=>waiting.promise);const prior=p.readWeather();await flush();h.f.session.select({}, {organization_id:'company-b'});p.setData({weather:null,weatherStationId:''});waiting.resolve(result('base-b'));await prior;assert.equal(p.data.weather,null)
 const hidden=deferred();h.respond(()=>hidden.promise);p.setData({weatherStationId:'base-b'});const leaving=p.readWeather();await flush();p.onHide();hidden.resolve(result('base-b'));await leaving;assert.equal(p.data.weather,null)
 h.f.session.select({}, {organization_id:'company-a'});assert.equal(h.f.session.load('weather-base'),'base-b')
 h.f.session.select({}, {organization_id:'company-b'});assert.equal(h.f.session.load('weather-base',null),null)
})

test('天气失败清旧值不挡概览与拍照；无天气权限不发天气请求，403清旧资料',async()=>{
 const h=farm(()=>{throw offline()}),p=page('home',h.f);p.setData({weatherStationId:'base-a',weather:result('base-a'),overview:{keep:true}})
 await p.readWeather();assert.equal(p.data.weather,null);assert(p.data.weatherError);assert.equal(p.data.overview.keep,true)
 h.respond(url=>url==='/bootstrap'?{member:{permissions:['photos.submit']},units:[],stations:[]}:({modules:{},units:{items:[]}}));await p.onShow();await flush();assert.equal(p.data.weatherReadable,false);assert(h.requests.filter(request=>request.path.includes('weather')).length===1)
 h.respond(()=>{throw failure()});p.setData({weatherReadable:true,weatherStationId:'base-a',weather:result('base-a')});await p.readWeather();assert.equal(p.data.weatherReadable,false);assert.equal(p.data.weather,null)
})

test('天气位于正式预警和汇总之后，显示不依赖概览请求成功',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/home/index.wxml'),'utf8'),weather=source.indexOf('class="base-weather"'),before=source.slice(0,weather)
 assert(before.includes('class="overview-stats"'));assert(before.includes('pond-alert-panel'))
 assert.equal((before.match(/<block(?:\s[^>]*)?>/g)||[]).length,(before.match(/<\/block>/g)||[]).length)
})

for(const phase of ['readWeather','loadWeatherStations'])test(phase+'当前401清首页天气和概览，原离线队列保留',async()=>{
 const h=farm(()=>{throw failure('AUTH_REQUIRED',401)}),p=page('home',h.f)
 h.f.queue.add({path:'/production/events',payload:{event_type:'OBSERVATION',note:'原离线记录'}})
 const savedQueue=JSON.stringify([...h.stored].filter(([key])=>key.endsWith('queue:v1')))
 p.setData({weatherReadable:true,weatherStations:stations,weatherStationId:'base-a',weather:result('base-a'),overview:{company_data:'原公司资料'},events:[{record_id:'old-record'}],loading:true})
 await p[phase]()
 assert.equal(h.f.session.snapshot().userId,'');assert.equal(p.data.weatherReadable,false);assert.equal(p.data.weatherLoading,false);assert.equal(p.data.weatherStations.length,0);assert.equal(p.data.weatherStationId,'');assert.equal(p.data.weather,null);assert.equal(p.data.overview,null);assert.equal(p.data.events.length,0);assert.equal(p.data.loading,false)
 assert.equal(JSON.stringify([...h.stored].filter(([key])=>key.endsWith('queue:v1'))),savedQueue)
})

test('旧天气目录或读数的晚401不能清新公司、重新登录或新一轮页面',async()=>{
 for(const phase of ['readWeather','loadWeatherStations'])for(const next of ['company','login','sequence']){
  const old=deferred(),h=farm(()=>old.promise),p=page('home',h.f)
  p.setData({weatherReadable:true,weatherStations:stations,weatherStationId:'base-a',overview:{old:true}})
  const reading=p[phase]();await flush()
  if(next==='company')h.f.session.select({}, {organization_id:'company-b'})
  else if(next==='login'){h.f.session.login({user:{user_id:'new-user'},access_token:'new-fixed-test-token'});h.f.session.select({}, {organization_id:'company-a'})}
  else {h.f.session.logout();p.sequence=(p.sequence||0)+1}
  p.setData({weatherReadable:true,weatherStations:[{station_id:'new-base',name:'新基地'}],weatherStationId:'new-base',weather:{station_id:'new-base'},weatherLoading:false,overview:{new_scope:true},events:[{record_id:'new-record'}]})
  old.reject(failure('AUTH_REQUIRED',401));await reading
  assert.equal(p.data.weatherStationId,'new-base');assert.equal(p.data.weatherStations[0].name,'新基地');assert.equal(p.data.weather.station_id,'new-base');assert.equal(p.data.overview.new_scope,true);assert.equal(p.data.events[0].record_id,'new-record');assert.equal(p.data.weatherLoading,false)
  if(next!=='sequence')assert(h.f.session.snapshot().userId)
 }
})

test('腾讯当前天气仅首页四项，保留零值及来源时间，不把错误态回退旧读数',async()=>{
 const actual={...result('base-a'),state:'AVAILABLE',provider:{code:'TENCENT_LOCATION',name:'腾讯位置服务'},received_at:'2026-10-17T04:00:00Z',current:{temperature_c:0,humidity_pct:0,condition_text:'晴',observed_at:'2026-10-17T11:55:00+08:00'}}
 const view=weatherView(actual);assert.equal(view.currentView.temperatureText,'0℃');assert.equal(view.currentView.humidityText,'0%');assert.equal(view.currentView.conditionText,'晴');assert.equal(view.currentView.updatedText,'2026-10-17 11:55 北京时间');assert.equal(view.currentView.sourceText,'腾讯位置服务')
 for(const invalid of [{...actual,provider:{code:'DEVICE'}},{...actual,current:{...actual.current,humidity_pct:101}},{...actual,current:{...actual.current,observed_at:'unknown'}}])assert.throws(()=>weatherView(invalid),/暂不可用/)
 const h=farm(()=>actual),p=page('home',h.f);p.setData({weatherStationId:'base-a'});await p.readWeather();assert.equal(p.data.weather.currentView.temperatureText,'0℃')
 h.respond(()=>({...result('base-a'),state:'ERROR',provider:{code:'TENCENT_LOCATION'},reason_code:'WEATHER_RATE_LIMITED'}));await p.readWeather();assert.equal(p.data.weather.current,null);assert.equal(p.data.weather.currentView,undefined);assert.equal(p.data.weather.statusText,'天气服务调用受限')
 const source=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/home/index.wxml'),'utf8');for(const field of ['temperatureText','humidityText','conditionText','updatedText','sourceText'])assert(source.includes('weather.currentView.'+field));assert(!source.includes('weather.forecast'))
})
