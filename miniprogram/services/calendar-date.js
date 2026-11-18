const pad = (value, width = 2) => String(value).padStart(width, '0')
const years = Array.from({ length: 9999 }, (_, index) => pad(index + 1, 4) + '年')
const months = Array.from({ length: 12 }, (_, index) => pad(index + 1) + '月')
const days = Array.from({ length: 31 }, (_, index) => pad(index + 1) + '日')
function monthDays(year, month) {
  const date = new Date(0)
  date.setUTCFullYear(year, month, 0)
  return date.getUTCDate()
}
function pickerPatch(date) {
  const [year, month, day] = date ? date.split('-').map(Number) : [1, 1, 1]
  return { dateIndexes: [year - 1, month - 1, day - 1], 'dateRange[2]': days.slice(0, monthDays(year, month)) }
}
function checkedDate(indexes) {
  if (!Array.isArray(indexes) || indexes.length !== 3 || !indexes.every(Number.isInteger) || indexes[0] < 0 || indexes[0] >= years.length || indexes[1] < 0 || indexes[1] >= months.length || indexes[2] < 0 || indexes[2] >= monthDays(indexes[0] + 1, indexes[1] + 1)) throw new Error('请选择正确的发生日期。')
  return pad(indexes[0] + 1, 4) + '-' + pad(indexes[1] + 1) + '-' + pad(indexes[2] + 1)
}
module.exports = { years, months, days, monthDays, pickerPatch, checkedDate }
