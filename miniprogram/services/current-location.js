// 工作台“当前位置 + 天气”卡：手机定位后并行查地址和天气，各自失败各自降级；不留位置历史。
const REFRESH_GAP_MS = 10000

function locationError(code, message) { return Object.assign(new Error(message), { locationCode: code }) }

// 只取手机坐标；未授权 / 未同意隐私 / 手机定位关闭分别带 locationCode，页面据此显示对应状态。
async function locate(platform, active) {
  if (!platform || typeof platform.getLocation !== 'function') throw locationError('FAILED', '当前微信环境不支持定位')
  if (typeof platform.requirePrivacyAuthorize === 'function') {
    await new Promise((resolve, reject) => platform.requirePrivacyAuthorize({ success: resolve, fail: () => reject(locationError('DENIED', '尚未同意位置用途')) }))
  }
  if (!active()) return null
  const point = await new Promise((resolve, reject) => platform.getLocation({ type: 'gcj02', isHighAccuracy: true, highAccuracyExpireTime: 4000, success: resolve, fail: error => reject(/auth|deny|permission/i.test((error && error.errMsg) || '') ? locationError('DENIED', '未获得定位权限') : locationError('FAILED', '定位暂不可用')) }))
  if (!active()) return null
  if (!point || ![point.latitude, point.longitude].every(value => typeof value === 'number' && Number.isFinite(value)) || Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180) throw locationError('FAILED', '定位结果不完整')
  return { latitude: point.latitude, longitude: point.longitude }
}

// 已授权才自动定位；没问过或拒绝过都等用户点“开启定位”，不在打开工作台时弹授权框。
function locationAuthorized(platform) {
  return new Promise(resolve => {
    if (!platform || typeof platform.getSetting !== 'function') { resolve(false); return }
    platform.getSetting({ success: res => resolve(!!(res && res.authSetting && res.authSetting['scope.userLocation'] === true)), fail: () => resolve(false) })
  })
}

const text = value => typeof value === 'string' ? value.trim() : ''
// 地址优先“市+区+街道”（如“深圳市南山区西丽街道”），缺了再用整串地址；读不到返回空串。
function addressText(value) {
  if (!value || value.state !== 'AVAILABLE') return ''
  const parts = value.address && typeof value.address === 'object' ? ['city', 'district', 'street'].map(key => text(value.address[key])).filter(Boolean) : []
  const joined = parts.filter((part, index) => parts.indexOf(part) === index).join('') || text(value.address_text)
  return joined.length <= 400 ? joined : ''
}

// 天气只认当前位置、腾讯来源、有限温度和非空天气文字；其余一律当“天气暂不可用”。
function weatherText(value) {
  if (!value || value.state !== 'AVAILABLE' || value.location_basis !== 'CURRENT_LOCATION' || !value.provider || value.provider.code !== 'TENCENT_LOCATION') return null
  const current = value.current || {}, temperature = current.temperature_c, condition = text(current.condition_text)
  if (typeof temperature !== 'number' || !Number.isFinite(temperature) || !condition || condition.length > 100) return null
  return { temperatureText: String(Number(temperature.toFixed(1))) + '℃', conditionText: condition }
}

async function readCard(api, point) {
  const body = { latitude: point.latitude, longitude: point.longitude }
  // 不依赖 Promise.allSettled（旧基础库），两个请求并行、各自兜底。
  const settle = task => task.then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason }))
  const [address, weather] = await Promise.all([settle(api.post('/location/address', body)), settle(api.post('/location/weather', body))])
  return {
    address: address.status === 'fulfilled' ? addressText(address.value) : '',
    weather: weather.status === 'fulfilled' ? weatherText(weather.value) : null,
    errors: [address, weather].filter(item => item.status === 'rejected').map(item => item.reason)
  }
}

// 卡片视图：phase = IDLE（没定位过）/ LOCATING / DENIED（未授权）/ FAILED（手机定位不可用）/ READY。
function locationCard(state = {}) {
  const phase = ['LOCATING', 'DENIED', 'FAILED', 'READY'].includes(state.phase) ? state.phase : 'IDLE'
  const point = phase === 'READY' && state.point ? state.point : null
  const weather = point ? state.weather || null : null
  return {
    phase,
    busy: phase === 'LOCATING',
    ready: !!point,
    placeText: point ? text(state.address) : phase === 'LOCATING' ? '正在定位…' : phase === 'DENIED' ? '未开启定位' : phase === 'FAILED' ? '定位暂不可用' : '开启定位后显示位置和天气',
    coordinateText: point ? point.latitude.toFixed(4) + ', ' + point.longitude.toFixed(4) : '',
    addressNote: point && !text(state.address) ? '地址暂不可用' : '',
    temperatureText: weather ? weather.temperatureText : '',
    conditionText: weather ? weather.conditionText : '',
    weatherNote: point && !weather ? '天气暂不可用' : '',
    actionText: phase === 'DENIED' || phase === 'IDLE' ? '开启定位' : phase === 'FAILED' ? '重新定位' : ''
  }
}

module.exports = { REFRESH_GAP_MS, locate, locationAuthorized, readCard, addressText, weatherText, locationCard }
