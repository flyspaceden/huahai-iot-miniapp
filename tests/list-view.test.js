// 长列表统一部件：services/list-view.js 算什么，components/list-bar 点了交回什么。
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const { createList, listEvents, listQuery, blank, dayRange, timeText, compare } = require('../miniprogram/services/list-view')

const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
function host() {
  const sent = []
  return { sent, data: { list: blank() }, setData(values) {
    sent.push(Object.keys(values))
    for (const [key, value] of Object.entries(values)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let target = this.data; for (const part of parts.slice(0, -1)) target = target[part]; target[parts.at(-1)] = value }
  } }
}
const range = (n, make) => Array.from({ length: n }, (_, i) => make(i))
const ids = page => page.data.list.items.map(item => item.id)

test('本机筛：搜索、筛选、排序后从头给一批，往下接着加，选项带条数', () => {
  const page = host(), rows = range(45, i => ({ id: 'u' + i, name: (45 - i) + ' 号塘', base: i % 3 ? 'a' : 'b', stock: i === 7 ? null : i }))
  page.list = createList(page, 'list', { name: '塘', unit: '口', search: '找塘', text: row => row.name,
    filters: [{ key: 'base', label: '基地', options: [{ value: 'a', label: '东基地' }, { value: 'b', label: '西基地' }], of: row => row.base }],
    sorts: [{ key: 'name', label: '塘名', by: row => row.name }, { key: '-stock', label: '存塘多的在前', by: row => row.stock }] })
  page.list.set(rows)
  assert.deepEqual(page.data.list.items.slice(0, 3).map(row => row.name), ['1 号塘', '2 号塘', '3 号塘'])
  assert.equal(page.data.list.items.length, 20)
  assert.equal(page.data.list.foot.text, '还有 25 口，往下滑接着看')
  page.list.more(); page.list.more()
  assert.equal(page.data.list.items.length, 45)
  assert.ok(page.sent.at(-1).every(key => key.startsWith('list.items[') || key === 'list.foot'), '往下接只追加，不整列重传')
  assert.equal(page.data.list.foot.text, '已经到底了（共 45 口）')

  const event = detail => ({ currentTarget: { dataset: { list: 'list' } }, detail })
  listEvents.changeList.call(page, event({ type: 'pick', values: { base: 'b' } }))
  assert.equal(page.data.list.bar.total, '15 口')
  assert.deepEqual(page.data.list.bar.chips, [{ key: 'base', text: '西基地' }])
  assert.deepEqual(page.data.list.bar.groups[0].options.map(option => option.count), [30, 15])
  listEvents.changeList.call(page, event({ type: 'sort', value: '-stock' }))
  assert.equal(page.data.list.items[0].stock, 42)
  listEvents.changeList.call(page, event({ type: 'search', value: '99 号' }))
  assert.equal(page.data.list.foot.text, '没有符合条件的塘')
  listEvents.tapListFoot.call(page, event())
  assert.equal(page.data.list.bar.total, '45 口')
  assert.equal(page.list.matched.at(-1).stock, null, '没有值的排最后')
  assert.equal(page.list.reveal('u0') >= 20, true)
  assert.ok(ids(page).includes('u0'))
  // 只有一个基地时不摆“基地”；本来就只有一个选项的照摆
  const one = host(), option = [{ value: 'a', label: '东基地' }]
  one.list = createList(one, 'list', { filters: [{ key: 'base', label: '基地', options: option, of: row => row.base }, { key: 'only', label: '只看东边', single: true, options: option, of: row => row.base }] })
  one.list.set(rows)
  assert.deepEqual(one.data.list.bar.groups.map(group => group.key), ['only'])
})

test('条数少不摆工具条；没读出来能重试；换公司旧的不留', () => {
  let company = 'a', reloads = 0
  const page = host()
  page.list = createList(page, 'list', { name: '塘', scope: () => company, reload: () => { reloads++ } })
  page.list.wait(); assert.equal(page.data.list.foot.text, '正在读取塘…')
  page.list.fail('网络不通'); assert.equal(page.data.list.foot.action, '重试')
  page.list.tap(); assert.equal(reloads, 1)
  page.list.set([{ id: 1 }, { id: 2 }])
  assert.equal(page.data.list.bar.visible, false); assert.equal(page.data.list.foot.text, '')
  page.list.fail('网络不通'); assert.equal(page.data.list.items.length, 2, '眼前有内容时不换成报错')
  company = 'b'; page.list.wait(); assert.equal(page.data.list.items.length, 0)
})

test('接口取：一批一批接，重复的跳过，返回时停在原处，迟到的旧结果不认', async () => {
  const page = host(), asked = [], all = range(53, i => ({ id: i }))
  let hold = null
  const load = async query => { asked.push(listQuery(query)); if (hold) await hold; const start = query.offset ? query.offset - 1 : 0; return { items: all.slice(start, query.offset + query.limit), total: 53 } }
  page.list = createList(page, 'list', { name: '作业', search: '找', filters: [{ key: 'event_type', label: '类型', options: [{ value: 'FEED', label: '喂料' }] }, { key: 'time', label: '时间', kind: 'time' }], sorts: [{ key: '-occurred_at', label: '最近的在前' }], load })
  await page.list.load()
  assert.equal(asked[0], 'limit=20&offset=0&sort=-occurred_at')
  await page.list.more()
  assert.deepEqual(ids(page), range(40, i => i))
  await page.list.refresh()
  assert.equal(asked.at(-1), 'limit=40&offset=0&sort=-occurred_at')
  assert.equal(page.data.list.items.length, 40)
  await page.list.more()
  assert.equal(page.data.list.foot.text, '已经到底了（共 53 条）'); assert.equal(page.data.list.foot.top, true)

  let release; hold = new Promise(resolve => { release = resolve })
  const slow = page.list.change({ type: 'search', value: ' 1号 ' })
  assert.equal(page.data.list.busy, true); assert.equal(page.data.list.items.length, 53, '新的没到之前旧的变淡留着')
  hold = null
  await page.list.change({ type: 'pick', values: { event_type: 'FEED', time: '2026-12-01~2026-12-20' } })
  assert.equal(asked.at(-1), 'limit=20&offset=0&q=1%E5%8F%B7&sort=-occurred_at&event_type=FEED&date_from=2026-12-01&date_to=2026-12-20')
  assert.equal(page.data.list.items.length, 20); assert.equal(page.data.list.busy, false)
  release(); await slow; await flush()
  assert.equal(page.data.list.items.length, 20)
})

test('接口取：没读出来、接着加载失败都能重试；只给游标的也能接', async () => {
  const page = host(); let broken = true
  page.list = createList(page, 'list', { name: '记录', errorText: () => '网络不通', cursorOnly: true, load: async ({ cursor }) => {
    if (broken) throw new Error('x')
    return cursor ? { items: range(5, i => ({ id: 20 + i })) } : { items: range(20, i => ({ id: i })), next_cursor: 'c1' }
  } })
  await page.list.load(); assert.deepEqual([page.data.list.foot.state, page.data.list.foot.text], ['error', '网络不通'])
  broken = false; await page.list.tap(); assert.equal(page.data.list.items.length, 20); assert.equal(page.data.list.foot.text, '往下滑，接着看')
  broken = true; await page.list.more(); assert.equal(page.data.list.foot.state, 'failed'); assert.equal(page.data.list.items.length, 20)
  broken = false; await page.list.tap(); assert.equal(page.data.list.items.length, 25); assert.equal(page.data.list.foot.text, '已经到底了')
})

// 一份会变的服务器数据：offset 取，按 total 说有没有下一批；hold 之后的请求要手动放行
function server(count) {
  const box = { data: range(count, i => ({ id: 'n' + i })), calls: [], waiting: null, fail: null }
  box.load = async ({ limit, offset }) => {
    box.calls.push([offset, limit])
    if (box.waiting) await new Promise(done => box.waiting.push(done))
    if (box.fail) { const error = box.fail; box.fail = null; throw error }
    return { items: box.data.slice(offset, offset + limit), total: box.data.length }
  }
  return box
}
const remote = (page, box, more) => { page.list = createList(page, 'list', { name: '记录', id: 'id', load: box.load, sorts: [{ key: '-at', label: '最近的在前' }], ...more }); return page.list }

test('正在接下一批时离开：回来不会一直“正在加载”，还能接着往下滑', async () => {
  const page = host(), box = server(70), list = remote(page, box)
  await list.load()
  box.waiting = []; const lost = list.more(); await flush()
  assert.equal(page.data.list.foot.state, 'reading')
  list.stop()
  assert.equal(page.data.list.foot.state, 'more')
  const old = box.waiting; box.waiting = null; old.forEach(done => done()); await lost
  assert.equal(page.data.list.items.length, 20)
  await list.more()
  assert.equal(page.data.list.items.length, 40)
})

test('重读和往下接碰到一起：不漏、不重，也不会早早说到底了', async () => {
  const page = host(), box = server(90), list = remote(page, box)
  await list.load(); await list.more()
  // 正在后台重读，这时滑到底：等重读完再接
  box.waiting = []; const again = list.refresh(), next = list.more(); await flush()
  assert.equal(page.data.list.foot.text, '正在加载…'); assert.equal(box.waiting.length, 1)
  box.data = range(25, i => ({ id: 'new' + i })).concat(box.data)
  const held = box.waiting; box.waiting = null; held.forEach(done => done()); await again; await next
  assert.deepEqual(ids(page), box.data.slice(0, 60).map(row => row.id))
  // 正在接下一批，这时要重读：连那一批一起读回来
  box.waiting = []; const more = list.more(); await flush(); const reread = list.refresh(); await flush()
  const both = box.waiting; box.waiting = null; both.forEach(done => done()); await more; await reread
  assert.deepEqual(ids(page), box.data.slice(0, 80).map(row => row.id)); assert.equal(page.data.list.foot.state, 'more')
  // 前面又插进来一整批多：这一批全是看过的，接着往后取，不说“到底了”
  box.data = range(30, i => ({ id: 'late' + i })).concat(box.data)
  await list.more()
  assert.equal(page.data.list.items.length, 90); assert.equal(page.data.list.foot.state, 'more')
})

test('读取还在路上时去掉一行：不留空白、不把它接回来；换条件时离开又没连上，能重试', async () => {
  const page = host(), box = server(70), list = remote(page, box)
  const settle = async job => { const held = box.waiting; box.waiting = null; held.forEach(done => done()); await job; await flush() }
  await list.load()
  // 正在接下一批
  box.waiting = []; const next = list.more(); await flush()
  const second = box.data[1].id; box.data = box.data.filter(row => row.id !== second); list.remove(second)
  await settle(next)
  assert.deepEqual(ids(page), box.data.slice(0, 39).map(row => row.id))
  // 正在后台重读
  box.waiting = []; const again = list.refresh(); await flush()
  const third = box.data[2].id; box.data = box.data.filter(row => row.id !== third); list.remove(third)
  await settle(again)
  assert.ok(!ids(page).includes(third)); assert.deepEqual(ids(page), box.data.slice(0, ids(page).length).map(row => row.id))
  // 换条件读到一半离开，回来没连上
  box.waiting = []; const lost = list.change({ type: 'search', value: '换个词' }); await flush()
  list.stop(); assert.equal(page.data.list.busy, true); await settle(lost)
  list.fail('网络不通')
  assert.equal(page.data.list.busy, false); assert.equal(page.data.list.bar.note, '没刷新成功，显示的是之前的内容')
  await list.change({ type: 'retry' })
  assert.equal(page.data.list.bar.note, ''); assert.equal(page.data.list.bar.q, '换个词')
})

test('重读没读成：旧内容留着、上面写明能重试，往下滑先重试；没有权限了就一条不留', async () => {
  const page = host(), box = server(90), failures = [], list = remote(page, box, { onError: error => failures.push(error.message) })
  await list.load(); await list.more()
  const before = ids(page); box.data = box.data.slice(5)
  // 分两批重读时第二批才失败：第一批也不算数，不把新旧拼在一起
  let count = 0; const load = box.load; box.load = null
  const split = createList(page, 'list', { name: '记录', id: 'id', batch: 20, load: async ({ offset, limit }) => { if (++count === 4) throw new Error('断网'); return load({ offset, limit: Math.min(limit, 20) }) } })
  await split.load(); await split.more(); const rows = ids(page)
  box.data = box.data.slice(3)
  await split.refresh()
  assert.deepEqual(ids(page), rows)
  assert.equal(page.data.list.bar.note, '没刷新成功，显示的是之前的内容')
  await split.more()
  assert.equal(page.data.list.bar.note, ''); assert.deepEqual(ids(page), box.data.slice(0, 40).map(row => row.id))
  assert.equal(before.length, 40)
  box.fail = Object.assign(new Error('没有权限'), { status: 403 })
  await split.refresh()
  assert.equal(page.data.list.items.length, 0); assert.equal(page.data.list.foot.text, '没有权限')
})

test('勾选以后只更新“已选”后面的数字，眼前的行不动', () => {
  const page = host(), picked = new Set(['u0', 'u1'])
  const list = createList(page, 'list', { name: '塘', unit: '口', filters: [{ key: 'only', label: '已选', kind: 'tabs', options: [{ value: '1', label: '只看已选' }], of: row => picked.has(row.id) ? '1' : '' }] })
  list.set(range(12, i => ({ id: 'u' + i }))); list.change({ type: 'pick', values: { only: '1' } })
  picked.delete('u0'); list.recount()
  assert.equal(page.data.list.bar.tabs[0].options[0].count, 1)
  assert.deepEqual(ids(page), ['u0', 'u1'])
})

test('时间条件按中国日期算，两头都算在内', () => {
  const now = Date.parse('2026-12-23T01:00:00+08:00')
  assert.deepEqual(dayRange('today', now), { from: '2026-12-23', to: '' })
  assert.deepEqual(dayRange('7d', now), { from: '2026-12-17', to: '' })
  assert.deepEqual([timeText('2026-12-01~2026-12-20'), timeText('~2026-12-20'), timeText('30d')], ['2026-12-01 到 2026-12-20', '2026-12-20 以前', '近 30 天'])
})

function bar(value) {
  let def
  const file = path.join(__dirname, '../miniprogram/components/list-bar/index.js'), sent = [], timers = []
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Component: d => { def = d }, setTimeout: fn => { timers.push(fn); return timers.length }, clearTimeout: id => { timers[id - 1] = null }, require: name => require(path.resolve(path.dirname(file), name)) })
  const self = { data: structuredClone(def.data), properties: { bar: value }, triggerEvent: (_, detail) => sent.push(structuredClone(detail)), setData(values) { for (const [key, v] of Object.entries(values)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let t = this.data; for (const p of parts.slice(0, -1)) t = t[p]; t[parts.at(-1)] = v } } }
  for (const [key, fn] of Object.entries(def.methods)) self[key] = fn.bind(self)
  self.observe = next => { self.properties.bar = next; def.observers.bar.call(self, next) }
  def.lifetimes.attached.call(self)
  return { self, sent, run: () => timers.splice(0).forEach(fn => fn && fn()) }
}
const at = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } })

test('工具条：停下来才搜，外面清空才动输入框；筛选确定后一次交回；选项多时先搜名字', () => {
  const options = range(40, i => ({ value: 'u' + i, label: (i + 1) + ' 号塘' }))
  const value = { visible: true, q: '', sort: 'a', sorts: [], tabs: [], groups: [{ key: 'unit_id', label: '塘口', kind: 'choice', value: '', options }, { key: 'time', label: '时间', kind: 'time', value: '', options: [{ value: '7d', label: '近 7 天' }] }] }
  const { self, sent, run } = bar(value)
  self.typing(at({}, '1')); self.typing(at({}, '1 号')); self.observe({ ...value, total: '9 条' })
  run(); assert.deepEqual(sent, [{ type: 'search', value: '1 号' }])
  self.observe({ ...value, q: '1 号' }); self.observe({ ...value, q: '' }); assert.equal(self.data.text, ''); assert.equal(self.typed, '')

  self.openFilter()
  assert.equal(self.data.groups[0].options.length, 12); assert.equal(self.data.groups[0].more, 28)
  self.find(at({ key: 'unit_id' }, '33')); assert.deepEqual(structuredClone(self.data.groups[0].options), [options[32]])
  self.pick(at({ key: 'unit_id', value: 'u32' })); self.find(at({ key: 'unit_id' }, ''))
  assert.equal(self.data.groups[0].options[0].value, 'u32', '已选的总看得见')
  self.pickDay(at({ key: 'time', end: 'from' }, '2026-12-20')); self.pickDay(at({ key: 'time', end: 'to' }, '2026-12-01'))
  self.confirm()
  assert.deepEqual(sent.at(-1), { type: 'pick', values: { unit_id: 'u32', time: '2026-12-01~2026-12-20' } })
  assert.equal(self.data.panel, '')
})

test('名字里的数字按大小排，中文数字也认得', () => {
  assert.deepEqual(['东湾十组', '东湾二组', '东湾一组', '东湾二十一组', '10号塘', '三号塘', '2号塘'].sort((a, b) => compare(a, b)).filter(x => x.endsWith('组')), ['东湾一组', '东湾二组', '东湾十组', '东湾二十一组'])
  assert.deepEqual(['10号塘', '三号塘', '2号塘'].sort((a, b) => compare(a, b)), ['2号塘', '三号塘', '10号塘'])
})
