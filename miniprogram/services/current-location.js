async function locate(platform, api, active, onPosition) {
  if (typeof platform.getLocation !== 'function') throw new Error('当前微信环境不支持定位，请在手机上打开')
  if (typeof platform.requirePrivacyAuthorize === 'function') {
    await new Promise((resolve, reject) => platform.requirePrivacyAuthorize({ success: resolve, fail: () => reject(new Error('尚未同意位置用途，请授权后重试')) }))
  }
  if (!active()) return null
  const point = await new Promise((resolve, reject) => platform.getLocation({ type: 'gcj02', isHighAccuracy: true, highAccuracyExpireTime: 4000, success: resolve, fail: error => reject(new Error(/auth|deny|permission/i.test(error.errMsg || '') ? '未获得定位权限，请在微信右上角设置中允许位置访问' : '定位暂不可用，请开启手机定位后重试')) }))
  if (!active()) return null
  if (![point.latitude, point.longitude].every(value => typeof value === 'number' && Number.isFinite(value)) || Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180) throw new Error('定位结果不完整，请重新定位')
  const value = { latitude: point.latitude, longitude: point.longitude, latitudeText: point.latitude.toFixed(6), longitudeText: point.longitude.toFixed(6), coordinateSystem: 'GCJ02', addressText: '', accuracyText: typeof point.accuracy === 'number' && Number.isFinite(point.accuracy) && point.accuracy >= 0 ? Math.round(point.accuracy) + '米' : '' }
  onPosition(value)
  const address = await api.post('/location/address', { latitude: point.latitude, longitude: point.longitude })
  if (!active()) return null
  if (!address || address.state !== 'AVAILABLE' || typeof address.address_text !== 'string' || !address.address_text.trim() || address.address_text.length > 400) throw new Error('已获取经纬度，地址暂未解析，请稍后刷新')
  return { ...value, addressText: address.address_text }
}
module.exports = { locate }
