const clock = require('./record-time')
const messages = {
  BASE_LOCATION_MISSING: '基地位置尚未设置',
  TEST_BASE_LOCATION: '演练基地，天气未接入',
  WEATHER_PROVIDER_NOT_CONFIGURED: '天气服务未接入',
  COORDINATE_SYSTEM_UNCONFIRMED: '基地位置坐标系待确认',
  WEATHER_AUTH_UNAVAILABLE: '天气服务授权未就绪',
  WEATHER_RATE_LIMITED: '天气服务调用受限',
  WEATHER_TIMEOUT: '天气读取超时',
  WEATHER_NETWORK_ERROR: '天气网络暂不可用',
  WEATHER_PROVIDER_ERROR: '天气服务暂不可用',
  WEATHER_RESPONSE_INVALID: '天气资料暂不可用'
}
function weatherView(value) {
  if (!value || value.location_basis !== 'BASE_LOCATION') throw new Error('天气资料暂不可用，请重新读取')
  if (value.state === 'AVAILABLE') {
    const current=value.current||{},temperature=current.temperature_c,humidity=current.humidity_pct
    const time=clock.inspect(current.observed_at,'Asia/Shanghai')
    if(!value.provider||value.provider.code!=='TENCENT_LOCATION'||typeof temperature!=='number'||!Number.isFinite(temperature)||typeof humidity!=='number'||!Number.isFinite(humidity)||humidity<0||humidity>100||typeof current.condition_text!=='string'||!current.condition_text.trim()||!time.canPick)throw new Error('天气资料暂不可用，请重新读取')
    return {...value,statusText:'',currentView:{temperatureText:String(temperature)+'℃',humidityText:String(humidity)+'%',conditionText:current.condition_text,updatedText:time.date+' '+time.time+' 北京时间',sourceText:'腾讯位置服务'}}
  }
  if (!['NOT_CONFIGURED','NO_DATA','ERROR'].includes(value.state)) throw new Error('天气资料暂不可用，请重新读取')
  return { ...value, statusText: messages[value.reason_code] || '天气服务暂不可用' }
}
module.exports = { weatherView }
