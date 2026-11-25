const assert=require('node:assert/strict'),test=require('node:test')
const fs=require('node:fs'),path=require('node:path')
const {farm,page,failure}=require('./production-page-harness')
const {locationCard,addressText,weatherText}=require('../miniprogram/services/current-location')
const flush=async()=>{for(let i=0;i<40;i++)await Promise.resolve()}
const point={latitude:22.58812,longitude:113.99991}
const address={state:'AVAILABLE',address:{province:'广东省',city:'深圳市',district:'南山区',street:'西丽街道'},address_text:'广东省深圳市南山区西丽街道'}
const weather={state:'AVAILABLE',location_basis:'CURRENT_LOCATION',provider:{code:'TENCENT_LOCATION',name:'腾讯位置服务'},current:{temperature_c:19,humidity_pct:60,condition_text:'多云',observed_at:'2026-11-25T11:55:00+08:00'}}
const phone=(extra={})=>({getSetting:o=>o.success({authSetting:{'scope.userLocation':true}}),getLocation:o=>o.success(point),showToast:()=>{},...extra})

test('卡片四种状态：正常 / 未授权 / 地址不可用 / 天气不可用',()=>{
 const ready=locationCard({phase:'READY',point,address:addressText(address),weather:weatherText(weather)})
 assert.equal(ready.placeText,'深圳市南山区西丽街道');assert.equal(ready.coordinateText,'22.5881, 113.9999');assert.equal(ready.temperatureText,'19℃');assert.equal(ready.conditionText,'多云');assert.equal(ready.addressNote,'');assert.equal(ready.weatherNote,'');assert.equal(ready.actionText,'')
 const denied=locationCard({phase:'DENIED'});assert.equal(denied.actionText,'开启定位');assert.equal(denied.coordinateText,'');assert.equal(denied.temperatureText,'')
 const noAddress=locationCard({phase:'READY',point,address:addressText({state:'ERROR',reason_code:'LOCATION_PROVIDER_UNAVAILABLE'}),weather:weatherText(weather)})
 assert.equal(noAddress.placeText,'');assert.equal(noAddress.addressNote,'地址暂不可用');assert.equal(noAddress.coordinateText,'22.5881, 113.9999');assert.equal(noAddress.temperatureText,'19℃')
 const noWeather=locationCard({phase:'READY',point,address:addressText(address),weather:weatherText({...weather,location_basis:'BASE_LOCATION'})})
 assert.equal(noWeather.weatherNote,'天气暂不可用');assert.equal(noWeather.temperatureText,'');assert.equal(noWeather.placeText,'深圳市南山区西丽街道')
 assert.equal(locationCard({phase:'LOCATING'}).busy,true)
})

test('首页不再请求基地天气；已授权时并行查地址和天气，10 秒内重复刷新不再请求',async()=>{
 const h=farm(url=>url==='/bootstrap'?{member:{permissions:['iot.weather.read','photos.submit']},units:[],stations:[]}:url==='/location/address'?address:url==='/location/weather'?weather:{modules:{},units:{items:[]}}),p=page('home',h.f,phone())
 await p.onShow();await flush()
 assert(!h.requests.some(request=>/weather\/stations|\/stations\/.*\/weather/.test(request.path)))
 const located=h.requests.filter(request=>request.path.startsWith('/location/'))
 assert.deepEqual(located.map(request=>request.method+' '+request.path).sort(),['POST /location/address','POST /location/weather'])
 assert.deepEqual(located[0].body,point)
 assert.equal(p.data.locationCard.phase,'READY');assert.equal(p.data.locationCard.placeText,'深圳市南山区西丽街道');assert.equal(p.data.locationCard.temperatureText,'19℃')
 await p.refreshLocation({});await flush()
 assert.equal(h.requests.filter(request=>request.path.startsWith('/location/')).length,2)
 const source=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/home/index.js'),'utf8')+fs.readFileSync(path.join(__dirname,'../miniprogram/pages/home/index.wxml'),'utf8')
 assert(!source.includes('weather/stations')&&!source.includes('large-selector')&&!source.includes('地址暂未解析'))
})

test('地址失败只降级地址、天气照常；未授权显示开启定位且不发请求',async()=>{
 const h=farm(url=>{if(url==='/location/address')throw failure('LOCATION_RATE_LIMITED',429);return weather}),p=page('home',h.f,phone())
 await p.refreshLocation();await flush()
 assert.equal(p.data.locationCard.addressNote,'地址暂不可用');assert.equal(p.data.locationCard.temperatureText,'19℃')
 const denied=farm(),q=page('home',denied.f,phone({getLocation:o=>o.fail({errMsg:'getLocation:fail auth deny'})}))
 await q.refreshLocation();await flush()
 assert.equal(q.data.locationCard.phase,'DENIED');assert.equal(q.data.locationCard.actionText,'开启定位');assert.equal(denied.requests.length,0)
})
