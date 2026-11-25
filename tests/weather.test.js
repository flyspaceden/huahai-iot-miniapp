const assert=require('node:assert/strict'),test=require('node:test')
// 首页已改按手机当前位置查天气（见 location-card.test.js）；基地天气视图函数仍保留在 services/weather.js。
const {weatherView}=require('../miniprogram/services/weather')
const result=id=>({station_id:id,station_name:id,state:'NOT_CONFIGURED',reason_code:'WEATHER_PROVIDER_NOT_CONFIGURED',location_basis:'BASE_LOCATION',provider:null,current:null,forecast:[]})

test('未接入、缺基地位置和演练位置明确区分，不接收假实时天气',()=>{
 assert.equal(weatherView(result('base-a')).statusText,'天气服务未接入')
 assert.equal(weatherView({...result('a'),reason_code:'BASE_LOCATION_MISSING'}).statusText,'基地位置尚未设置')
 assert.equal(weatherView({...result('a'),reason_code:'TEST_BASE_LOCATION'}).statusText,'演练基地，天气未接入')
 assert.throws(()=>weatherView({...result('a'),state:'AVAILABLE',current:{temperature:25}}),/暂不可用/)
 assert.throws(()=>weatherView({...result('a'),location_basis:'PHONE_GPS'}),/暂不可用/)
})
