const text = value => typeof value === 'string' && value.length > 0 && value.length <= 128
const nullable = value => value === null || text(value)
const identity = row => row && ['gateway_id', 'channel_id'].every(key => text(row[key])) && nullable(row.point_id) &&
  Number.isInteger(row.metric_code) && row.metric_code >= 10000 && row.metric_code <= 99999 &&
  nullable(row.physical_asset_id) && (row.asset_id === null || typeof row.asset_id === 'string' && row.asset_id.length <= 128) &&
  (row.unit === null || typeof row.unit === 'string' && row.unit.length <= 64)
const key = row => JSON.stringify([row.gateway_id, row.channel_id, row.point_id, row.metric_code,
  row.physical_asset_id, row.asset_id, row.unit])

function unitContext(value, unit) {
  if (!value || value.unit_id !== unit.unit_id || !text(value.station_id) || value.read_only !== true ||
      unit.station_id != null && value.station_id !== unit.station_id) {
    throw new Error('监测塘口或基地不匹配，请重新读取')
  }
  return { ...unit, station_id: value.station_id }
}

function catalog(value, unit, channel) {
  if (!value || value.unit_id !== unit.unit_id || value.station_id !== unit.station_id ||
      value.read_only !== true || value.complete !== true || !Array.isArray(value.items) || value.items.length > 1000 ||
      value.items.some(row => !identity(row) || row.read_only !== true || typeof row.name !== 'string' ||
        !Number.isFinite(Date.parse(row.first_observed_at)) || !Number.isFinite(Date.parse(row.last_observed_at))) ||
      new Set(value.items.map(key)).size !== value.items.length) throw new Error('历史来源未完整读取，请重新读取')
  return channel ? value.items.filter(row => row.gateway_id === channel.gateway_id && row.channel_id === channel.channel_id) : value.items
}

function query(row) {
  return { gateway_id: row.gateway_id, channel_id: row.channel_id, source: JSON.stringify({
    gateway_id: row.gateway_id, channel_id: row.channel_id, point_id: row.point_id,
    metric_code: row.metric_code, physical_asset_id: row.physical_asset_id, asset_id: row.asset_id, unit: row.unit,
  }) }
}

function readings(value, unit, source) {
  if (!value || value.unit_id !== unit.unit_id || value.station_id !== unit.station_id || value.read_only !== true ||
      value.sampling !== 'LAST_OBSERVATION_PER_BUCKET' || value.truncated === true || !Array.isArray(value.items) ||
      value.items.length > 48 || value.items.some(row => !identity(row) || key(row) !== key(source))) {
    throw new Error('趋势来源不匹配，已停止显示，请重新读取')
  }
  return value.items
}

module.exports = { key, unitContext, catalog, query, readings }
