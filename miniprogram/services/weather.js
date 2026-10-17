const messages = {
  BASE_LOCATION_MISSING: '基地位置尚未设置',
  TEST_BASE_LOCATION: '演练基地，天气未接入',
  WEATHER_PROVIDER_NOT_CONFIGURED: '天气服务未接入'
}
function weatherView(value) {
  if (!value || value.state !== 'NOT_CONFIGURED' || value.location_basis !== 'BASE_LOCATION') throw new Error('天气资料暂不可用，请重新读取')
  return { ...value, statusText: messages[value.reason_code] || '天气服务暂不可用' }
}
module.exports = { weatherView }
