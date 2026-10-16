const config = require('../config')
const cloud = require('./cloud')

async function getWeatherByLocation({ latitude, longitude }) {
  const weatherConfig = config.weather || {}
  const key = weatherConfig.qqMapKey
  if (!key) {
    const err = new Error('请在 config.weather.qqMapKey 中配置腾讯位置服务 Key')
    err.code = 'WEATHER_KEY_MISSING'
    throw err
  }
  return cloud.getWeatherFromProxy({ latitude, longitude, key })
}

module.exports = {
  getWeatherByLocation
}
