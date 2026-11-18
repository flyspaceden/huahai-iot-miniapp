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
  if (!value || !['BASE_LOCATION','REGIONAL_REFERENCE'].includes(value.location_basis)) throw new Error('天气资料暂不可用，请重新读取')
  const locationTitle=value.location_basis==='REGIONAL_REFERENCE'?'区域天气':'基地天气'
  if (value.state === 'AVAILABLE') {
    const current=value.current||{},temperature=current.temperature_c,humidity=current.humidity_pct
    let observedAt
    try{observedAt=clock.advanced(current.observed_at)}catch(_){throw new Error('天气资料暂不可用，请重新读取')}
    const time=clock.inspect(observedAt,'Asia/Shanghai')
    // 更新时间只读；手机缺Intl时保留已校验时区，不套用编辑控件的canPick。
    const updatedText=time.canPick?time.displayLabel:observedAt.replace(/t/i,' ').replace(/(Z|[+-]\d{2}:\d{2})$/i,offset=>offset.toUpperCase()==='Z'?' UTC':' '+offset)
    if(!value.provider||value.provider.code!=='TENCENT_LOCATION'||typeof temperature!=='number'||!Number.isFinite(temperature)||typeof humidity!=='number'||!Number.isFinite(humidity)||humidity<0||humidity>100||typeof current.condition_text!=='string'||!current.condition_text.trim())throw new Error('天气资料暂不可用，请重新读取')
    return {...value,locationTitle,statusText:'',currentView:{temperatureText:String(temperature)+'℃',humidityText:String(humidity)+'%',conditionText:current.condition_text,updatedText,sourceText:'腾讯位置服务'}}
  }
  if (!['NOT_CONFIGURED','NO_DATA','ERROR'].includes(value.state)) throw new Error('天气资料暂不可用，请重新读取')
  return { ...value, locationTitle, statusText: messages[value.reason_code] || '天气服务暂不可用' }
}
module.exports = { weatherView }
