const {displayError}=require('./labels')
const ZONE_NAMES = { 'Asia/Shanghai': '', 'Asia/Chongqing': '', 'Asia/Chungking': '', 'Asia/Harbin': '', 'PRC': '', 'Asia/Hong_Kong': '香港时间', 'Asia/Taipei': '台北时间', 'America/New_York': '纽约时间', 'America/Los_Angeles': '洛杉矶时间', 'Europe/London': '伦敦时间', 'Australia/Sydney': '悉尼时间', UTC: '协调世界时', 'Etc/UTC': '协调世界时' }

function zoneLabel(zone) {
  if (typeof zone !== 'string' || !zone.trim()) return '时区未识别'
  if (Object.prototype.hasOwnProperty.call(ZONE_NAMES, zone)) return ZONE_NAMES[zone]
  try {
    const part = new Intl.DateTimeFormat('zh-CN', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(new Date(0)).find(item => item.type === 'timeZoneName')
    return part && /[\u3400-\u9fff]/.test(part.value) && !/[A-Za-z]/.test(part.value) ? part.value : '时区未识别'
  } catch (_) { return '时区未识别' }
}
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key)
const pad = (value, length = 2) => String(value).padStart(length, '0')
function invalid(code, message) { const error = new Error(message); error.reason_code = code; return error }
function utc(parts) {
  const date = new Date(0)
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day)
  date.setUTCHours(parts.hour || 0, parts.minute || 0, parts.second || 0, 0)
  return date.getTime()
}
function validDay(year, month, day) {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(utc({ year, month, day }))
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day
}
function parse(value) {
  const raw = String(value || '').trim()
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i.exec(raw)
  if (!match) throw invalid('TIME_VALUE_INVALID', '完整时间要包含日期、时间和时区，例如 2026-10-16T08:30:00+08:00。')
  const parts = { year: +match[1], month: +match[2], day: +match[3], hour: +match[4], minute: +match[5], second: +(match[6] || 0) }
  const fraction = match[7] || '', offset = match[8]
  if (!validDay(parts.year, parts.month, parts.day) || parts.hour > 23 || parts.minute > 59 || parts.second > 59) throw invalid('TIME_VALUE_INVALID', '日期或时间不正确，请核对真实发生时间。')
  let offsetMinutes = 0
  if (offset.toUpperCase() !== 'Z') {
    const hours = +offset.slice(1, 3), minutes = +offset.slice(4, 6)
    if (hours > 23 || minutes > 59) throw invalid('TIME_VALUE_INVALID', '完整时间中的时区不正确。')
    offsetMinutes = (hours * 60 + minutes) * (offset[0] === '-' ? -1 : 1)
  }
  const milliseconds = fraction ? +fraction.slice(1, 4).padEnd(3, '0') : 0
  const instant = utc(parts) - offsetMinutes * 60000 + milliseconds
  if (!Number.isFinite(instant) || new Date(instant).getUTCFullYear() < 1 || new Date(instant).getUTCFullYear() > 9999) throw invalid('TIME_VALUE_INVALID', '发生时间超出可记录范围，请核对。')
  return { raw, instant, fraction, milliseconds }
}
function context(requestedZone, options = {}) {
  const station = typeof requestedZone === 'string' && requestedZone.trim() !== ''
  const intl = own(options, 'intl') ? options.intl : typeof Intl === 'undefined' ? null : Intl
  if (!intl || typeof intl.DateTimeFormat !== 'function') throw invalid('TIME_ZONE_UNAVAILABLE', '这台手机暂时不能核对时区。原时间已保留，请用下方完整时间填写。')
  let zone = station ? requestedZone.trim() : options.deviceTimeZone
  try {
    if (!zone) zone = new intl.DateTimeFormat().resolvedOptions().timeZone
    if (!zone) throw new Error('missing timezone')
    const formatter = new intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', hour12: false })
    if (typeof formatter.formatToParts !== 'function') throw new Error('missing parts')
    formatter.formatToParts(new Date(0))
    return { formatter, zone, basis: station ? 'STATION' : 'PHONE' }
  } catch (_) { throw invalid('TIME_ZONE_UNAVAILABLE', station ? '基地时区暂时无法核对。原时间已保留，请用下方完整时间填写。' : '手机时区暂时无法核对。原时间已保留，请用下方完整时间填写。') }
}
function wall(instant, formatter) {
  const parts = {}, formatted = formatter.formatToParts(new Date(instant))
  if (formatted.some(part => part.type === 'dayPeriod')) throw invalid('TIME_ZONE_UNAVAILABLE', '手机不能正确换算这个时区，请填写带时区的完整时间。')
  for (const part of formatted) if (['year', 'month', 'day', 'hour', 'minute', 'second'].includes(part.type)) parts[part.type] = Number(part.value)
  if (parts.hour === 24) parts.hour = 0
  if (!['year', 'month', 'day', 'hour', 'minute', 'second'].every(key => Number.isInteger(parts[key])) || !validDay(parts.year, parts.month, parts.day) || parts.hour > 23 || parts.minute > 59 || parts.second > 59) throw invalid('TIME_ZONE_UNAVAILABLE', '手机未能正确显示这个时区。原时间已保留，请填写带时区的完整时间。')
  return parts
}
const dateText = parts => pad(parts.year, 4) + '-' + pad(parts.month) + '-' + pad(parts.day)
const timeText = parts => pad(parts.hour) + ':' + pad(parts.minute)
function inspect(value, requestedZone, options) {
  const basis = typeof requestedZone === 'string' && requestedZone.trim() ? 'STATION' : 'PHONE'
  const result = { value: String(value || ''), date: '', time: '', clockText: '', display: '', displayLabel: '', canPick: false, basis, zone: requestedZone || '', zoneLabel: basis === 'PHONE' ? '手机时间' : zoneLabel(requestedZone), warning: '' }
  try {
    const parsed = parse(value), ctx = context(requestedZone, options), parts = wall(parsed.instant, ctx.formatter)
    const time = timeText(parts), clockText = time + ':' + pad(parts.second)
    const date = dateText(parts), dateTime = date + ' ' + clockText
    const name = zoneLabel(ctx.zone)
    const label = ctx.basis === 'PHONE' ? (name ? '手机时间（' + name + '）' : '手机时间') : name
    return { ...result, date, time, clockText, display: dateTime + parsed.fraction,
      displayLabel: [dateTime, label].filter(Boolean).join(' '), canPick: true, zone: ctx.zone, zoneLabel: label }
  } catch (error) { return { ...result, warning: displayError(error) } }
}
function resolve(parts, parsed, formatter) {
  const local = utc(parts), offsets = new Set()
  const offsetAt = instant => utc(wall(instant, formatter)) - Math.floor(instant / 1000) * 1000
  // 只采用设备时区引擎实际给出的相邻偏移，再逐个回读验证，不按固定夏令时或固定+08推断。
  offsets.add(offsetAt(parsed.instant))
  for (let hours = -72; hours <= 72; hours += 3) offsets.add(offsetAt(local + hours * 3600000))
  const candidates = []
  for (const offset of offsets) {
    const instant = local - offset + parsed.milliseconds
    const actual = wall(instant, formatter)
    if (Object.keys(parts).every(key => actual[key] === parts[key]) && !candidates.includes(instant)) candidates.push(instant)
  }
  if (!candidates.length) throw invalid('TIME_LOCAL_GAP', '当地时钟调整时跳过了这段时间。请改选真实时间，或在完整时间中填写明确时区。')
  if (candidates.length !== 1) throw invalid('TIME_LOCAL_AMBIGUOUS', '当地时钟调整使这段时间出现了两次，不能替你判断。请在完整时间中填写明确时区。')
  const result = new Date(candidates[0]).toISOString()
  return result.replace(/\.\d{3}Z$/, parsed.fraction + 'Z')
}
function replaceDate(value, date, requestedZone, options) {
  const parsed = parse(value), ctx = context(requestedZone, options), parts = wall(parsed.instant, ctx.formatter)
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date))
  if (!match || !validDay(+match[1], +match[2], +match[3])) throw invalid('TIME_DATE_INVALID', '请选择正确的发生日期。')
  if (date === dateText(parts)) return parsed.raw
  return resolve({ ...parts, year: +match[1], month: +match[2], day: +match[3] }, parsed, ctx.formatter)
}
function replaceTime(value, time, requestedZone, options) {
  const parsed = parse(value), ctx = context(requestedZone, options), parts = wall(parsed.instant, ctx.formatter)
  const match = /^(\d{2}):(\d{2})$/.exec(String(time))
  if (!match || +match[1] > 23 || +match[2] > 59) throw invalid('TIME_CLOCK_INVALID', '请选择正确的小时和分钟。')
  if (time === timeText(parts)) return parsed.raw
  return resolve({ ...parts, hour: +match[1], minute: +match[2] }, parsed, ctx.formatter)
}
function replaceDateTime(value, date, time, requestedZone, options) {
  const parsed = parse(value), ctx = context(requestedZone, options), parts = wall(parsed.instant, ctx.formatter)
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date)), hour = /^(\d{2}):(\d{2})$/.exec(String(time))
  if (!day || !validDay(+day[1], +day[2], +day[3])) throw invalid('TIME_DATE_INVALID', '请选择正确的发生日期。')
  if (!hour || +hour[1] > 23 || +hour[2] > 59) throw invalid('TIME_CLOCK_INVALID', '请选择正确的小时和分钟。')
  if (date === dateText(parts) && time === timeText(parts)) return parsed.raw
  return resolve({ ...parts, year: +day[1], month: +day[2], day: +day[3], hour: +hour[1], minute: +hour[2] }, parsed, ctx.formatter)
}
function advanced(value) { return parse(value).raw }
function actual(value) {
  const parsed = parse(value)
  if (parsed.instant > Date.now()) throw invalid('ACTUAL_TIME_IN_FUTURE', '实际发生时间不能晚于当前时间，请核对后再提交')
  return parsed.raw
}
module.exports = { zoneLabel, inspect, replaceDate, replaceTime, replaceDateTime, advanced, actual }
