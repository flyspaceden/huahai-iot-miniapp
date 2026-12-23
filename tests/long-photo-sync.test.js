// 照片墙和同步记录的长列表：分批、只改一格、不重下；三个标签、深链、没传完的不会被藏掉。
const test = require('node:test'), assert = require('node:assert/strict')
const { farm, page } = require('./production-page-harness')
const settle = () => new Promise(resolve => setTimeout(resolve, 15))
const plain = value => JSON.parse(JSON.stringify(value))
const record = (setData, keys) => values => { keys.push(...Object.keys(values)); setData(values) }

test('照片：每批 30 张接着加载，同一天只有一个标题；缩略图只改自己那一格，返回时不重下', async () => {
  const at = i => '2026-12-' + String(20 - Math.floor(i / 25)).padStart(2, '0')
  const photos = Array.from({ length: 70 }, (_, i) => ({ photo_id: 'p' + i, asset_id: 'a' + i, unit_id: 'pond', unit_name: '1 号塘', assignment_state: 'UNIT_CYCLE', capture_at: at(i) + 'T02:00:00Z', capture_local_date: at(i), time_zone: 'Asia/Shanghai', capture_date_basis: 'BASE_CAPTURE_TIME' }))
  const h = farm(url => { const q = new URL('https://x' + url).searchParams, from = Number(q.get('offset')); return { items: photos.slice(from, from + Number(q.get('limit'))), total: 70 } })
  h.permissions(['photos.read'])
  const downloads = [], keys = []; h.f.files.download = async id => { downloads.push(id); return '/tmp/' + id }
  const p = page('gallery', h.f); p.setData = record(p.setData, keys); p.hidden = false
  await p.reload(); await settle()
  assert.equal(h.requests[0].path, '/photos?limit=30&offset=0&sort=-created_at')
  assert.equal(downloads.length, 30)
  assert.equal(p.data.photoGroups[1].photos[4].thumbnail_url, '/tmp/a29')
  assert(keys.lastIndexOf('photoGroups') < keys.findIndex(key => key.endsWith('.thumbnail_url')), '缩略图下好不整表重发')
  keys.length = 0; await p.onReachBottom(); await settle()
  assert.deepEqual(Array.from(p.data.photoGroups, g => [g.day, g.photos.length]), [['2026-12-20', 25], ['2026-12-19', 25], ['2026-12-18', 10]])
  assert(!keys.includes('photoGroups'), '接着加载只传新来的')
  assert.equal(downloads.length, 60)
  p.onHide(); p.hidden = false; await p.reload(); await settle()
  assert.equal(p.list.rows.length, 60, '返回时还是原来那么多')
  assert.equal(downloads.length, 60, '下过的不重下')
  assert.equal(p.data.photoGroups[2].photos[9].thumbnail_url, '/tmp/a59')
  await p.changeList({ detail: { type: 'sort', value: 'capture_at' } })
  assert.match(h.requests.at(-1).path, /sort=capture_at$/)
  assert.equal(p.data.photoGroups[0].day, '2026-12-19', '最早拍的在前时，天也从早到晚')
  const asked = h.requests.length
  await p.changeList({ detail: { type: 'pick', values: { assignment_state: 'LOCAL' } } })
  assert.equal(h.requests.length, asked, '“待同步”只看本机'); assert.equal(p.data.filter, 'LOCAL'); assert.equal(p.data.photoGroups.length, 0)
})

function syncPage(states, options) {
  const h = farm(), ids = states.map(state => { const { id } = h.f.queue.add({ path: '/production/events', payload: { event_type: 'STOCK', count: '5' } }); h.f.queue.update(id, { state, created_at: '2026-10-01T00:00:00Z', result: { record_id: 'r' } }); return id })
  const p = page('sync', h.f); p.onLoad(options ? options(ids) : {}); p.onShow()
  return { h, ids, p, tab: () => p.data.tabs.tabs[0].value, counts: () => plain(p.data.tabs.tabs[0].options.map(x => [x.value, x.count])) }
}
test('同步记录：落在最要紧的标签，分批画；筛了时间也看得到还有几条没传', () => {
  const many = Array(45).fill('SYNCED'), { p, tab, counts } = syncPage([...many, 'LOCAL_ONLY', 'RETRYABLE_ERROR', 'NEEDS_ATTENTION'])
  assert.equal(tab(), 'attention'); assert.equal(p.data.list.items.length, 1); assert.equal(p.data.rest, '还有 2 条没上传')
  p.changeTab({ detail: { type: 'pick', values: { tab: 'done' } } })
  assert.equal(p.data.list.items.length, 20); p.onReachBottom(); assert.equal(p.data.list.items.length, 40)
  p.changeList({ currentTarget: { dataset: { list: 'list' } }, detail: { type: 'pick', values: { time: 'today' } } })
  assert.equal(p.data.list.items.length, 0)
  assert.equal(p.data.rest, '还有 2 条没上传，1 条需处理'); assert.deepEqual(counts(), [['pending', 2], ['attention', 1], ['done', 45]])
  p.openRest(); assert.equal(tab(), 'attention')
})
test('同步记录：从作业点进来切到那一条的标签并放最前，传完跟过去；详情按钮能打开', () => {
  const { h, ids, p, tab } = syncPage([...Array(30).fill('LOCAL_ONLY'), 'NEEDS_ATTENTION'], all => ({ command_id: all[0] }))
  assert.equal(tab(), 'pending'); assert.equal(p.data.list.items[0].id, ids[0]); assert.equal(p.data.focusedId, ids[0])
  h.f.queue.update(ids[0], { state: 'SYNCED' })
  assert.equal(tab(), 'done'); assert.equal(p.data.list.items[0].id, ids[0])
  p.openDetail({ currentTarget: { dataset: { id: ids[0] } } }); assert.deepEqual(h.routes, ['/pages/edit/index?id=r'])
  p.onUnload()
})
