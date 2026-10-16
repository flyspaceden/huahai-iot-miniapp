const assert = require('node:assert/strict')
const { allItems } = require('../miniprogram/services/pagination')

;(async () => {
  const calls = []
  const result = await allItems({ get: async path => {
    calls.push(path)
    return calls.length === 1 ? { items: [1], has_more: true, next_cursor: 'next & page' } : { items: [2], has_more: false }
  } }, '/units?station_id=one')
  assert.deepEqual(result, [1, 2])
  assert.equal(calls[1], '/units?station_id=one&cursor=next%20%26%20page')
  assert.deepEqual(await allItems({ get: async () => [1, 2] }, '/units'), [1, 2])
  let count = 0, cached = ['old']
  await assert.rejects(allItems({ get: async () => { count++; return { items: ['new'], has_more: true, next_cursor: 'same' } } }, '/units').then(rows => { cached = rows }), /分页异常/)
  assert.equal(count, 2)
  assert.deepEqual(cached, ['old'])
  await assert.rejects(allItems({ get: async () => ({ items: [], has_more: true }) }, '/units'), /分页异常/)
  await assert.rejects(allItems({ get: async () => ({ error: 'unavailable' }) }, '/units'), /格式异常/)
  let endless = 0
  await assert.rejects(allItems({ get: async () => ({ items: [], has_more: true, next_cursor: String(++endless) }) }, '/units'), /记录较多/)
  assert(endless < 1000)
  console.log('PASS: complete pagination, repeated/missing cursor, malformed results and bounded failure preserve cache')
})().catch(error => { console.error(error); process.exitCode = 1 })
