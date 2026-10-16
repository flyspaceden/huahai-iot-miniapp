const assert = require('node:assert/strict')
const { buildEvent } = require('../miniprogram/services/production')
const { previewBody } = require('../miniprogram/services/formulas')
const context = { unit: {unit_id:'unit'}, recordId:'record' }
const form = { event_type:'OBSERVATION', measurement_basis:'REPORTED', note:'只改备注' }
for (const value of ['2026-10-16T08:30:12.123456+08:00', '2026-10-16T00:30:12.000Z']) {
  assert.equal(buildEvent({...form,occurred_at:value},context,'command').occurred_at,value)
  assert.equal(previewBody({version:1},{...form,occurred_at:value},context.unit).occurred_at,value)
}
for (const value of ['2026-10-16T08:30:00', '2026-02-30T08:30:00+08:00', '2026-10-16T24:30:00Z']) {
  assert.throws(()=>buildEvent({...form,occurred_at:value},context,'command'),error=>error.reason_code==='TIME_VALUE_INVALID')
}
console.log('PASS: production retains exact offset and fractional time; invalid or unzoned time rejected')
