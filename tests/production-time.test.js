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
;(async () => {
  const { farm, page } = require('./production-page-harness')
  const fs = require('node:fs'), path = require('node:path'), previousTZ = process.env.TZ
  try {
    process.env.TZ = 'America/New_York'
    const raw = '2026-10-16T07:03:20.445000+00:00'
    assert.equal(new Date(raw).toLocaleString('zh-CN', { hour12: false }), '2026/10/16 03:03:20')
    const a = { unit_id: 'pond-a', station_id: 'station-a', name: '上海塘' }, b = { unit_id: 'pond-b', station_id: 'station-b', name: '纽约塘' }
    const rows = [{ record_id: 'known', unit_id: a.unit_id, primary_cycle_id: 'cycle-a', occurred_at: raw }, { record_id: 'unknown', unit_id: 'missing-unit', primary_cycle_id: 'missing-cycle', occurred_at: raw }, { record_id: 'cycle-only', primary_cycle_id: 'unresolved-cycle', occurred_at: raw }, { record_id: 'no-time', unit_id: a.unit_id }]
    const h = farm(), boot = { ...h.f.session.load('bootstrap'), units: [a, b], business_timezones: { 'station-a': 'Asia/Shanghai', 'station-b': 'America/New_York' } }, original = structuredClone(rows)
    h.f.setUnit(b)
    h.respond(url => url === '/bootstrap' ? boot : url.includes('/workspace') ? { unit: b } : { items: rows })
    const p = page('home', h.f)
    await p.reload()
    assert.equal(p.data.events[0].time_text, '2026-10-16 15:03')
    assert.equal(p.data.events[0].time_basis, '基地时间 · 北京时间')
    for (const index of [1, 2]) {
      assert.equal(p.data.events[index].time_text, raw, 'unknown record base must not borrow the selected pond timezone')
      assert.match(p.data.events[index].time_basis, /原始时间/)
    }
    assert.equal(p.data.events[3].time_text, '')
    assert.deepEqual(rows, original)
    assert.equal(p.data.events[0].occurred_at, raw)
    assert.equal(h.f.queue.list().length, 0)
    assert(h.requests.every(request => request.method === 'GET'))
    const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/home/index.wxml'), 'utf8')
    assert(wxml.includes('item.time_text') && wxml.includes('item.time_basis'))
    assert(!wxml.includes('手机时间 {{item.timeLabel}}'))
  } finally {
    if (previousTZ === undefined) delete process.env.TZ
    else process.env.TZ = previousTZ
  }
  console.log('PASS: home uses each record base timezone, preserves unknown raw time and exact source value, never borrows the selected pond timezone or writes a command')
})().catch(error => { console.error(error); process.exitCode = 1 })
