const clock = require('./record-time')
const UNKNOWN = 'UNKNOWN'
function photoView(photo) {
  const confirmed = photo.capture_date_basis === 'BASE_CAPTURE_TIME' && photo.capture_at && photo.time_zone && /^\d{4}-\d{2}-\d{2}$/.test(photo.capture_local_date || '')
  const day = confirmed ? photo.capture_local_date : UNKNOWN
  const view = confirmed ? clock.inspect(photo.capture_at, photo.time_zone) : null
  const cycleNotice = Array.isArray(photo.cycle_date_issue_codes) && photo.cycle_date_issue_codes.includes('CYCLE_VOIDED') ? '原关联轮次已作废' : photo.cycle_date_state === 'NEEDS_REVIEW' ? '所属轮次日期待核对' : ''
  return { ...photo, cycleNotice, captureDay: day, captureDayLabel: confirmed ? day : '未知拍摄日期', captureTimeLabel: view && view.canPick ? view.time : '', captureZoneLabel: view && view.zoneLabel || (confirmed ? photo.time_zone : ''), captureDateHint: confirmed ? '按归档时冻结的基地日期' : !photo.capture_at ? '未提供拍摄时间' : '所属基地或日期依据尚未确认' }
}
function groups(photos) {
  const result = []
  for (const photo of photos) {
    const day = photo.captureDay || photoView(photo).captureDay
    let group = result.find(item => item.day === day)
    if (!group) { group = { day, label: day === UNKNOWN ? '未知拍摄日期' : day, photos: [] }; result.push(group) }
    group.photos.push(photo)
  }
  return result.sort((a, b) => a.day === UNKNOWN ? 1 : b.day === UNKNOWN ? -1 : b.day.localeCompare(a.day))
}
function options(result) { return [{ date: '', name: '全部拍摄日期' }].concat(result.date_options || []) }
module.exports = { UNKNOWN, photoView, groups, options }
