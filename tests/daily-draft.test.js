// 记一笔的草稿：填一半离开再回来内容还在；提交过的不会当草稿再交一次。真实页面、会话和队列，只替换网络。
const assert = require('node:assert/strict')
const test = require('node:test')
const { farm, page, input, pick, offline, failure, ALL } = require('./production-page-harness')

const pondA = { unit_id: 'pond-a', station_id: 'base', name: '甲塘' }, pondB = { ...pondA, unit_id: 'pond-b', name: '乙塘' }
const photo = name => ({ local_path: 'wxfile://' + name })
const answer = (url, method) => method === 'POST' ? { record_id: 'record', revision: 1, review_status: 'PENDING', source_intakes: [], calculation_snapshots: [] }
  : url.endsWith('/workspace') ? { current_cycle: { cycle_id: url.split('/')[2] + '-cycle', state: 'OPEN' }, source_batches: [] } : { items: [] }

function setup() {
  const h = farm(answer), wx = { toasts: [], confirm: true, showToast: x => wx.toasts.push(x.title), showModal: x => { wx.result = x.success({ confirm: wx.confirm }) } }
  h.f.setUnit(pondA)
  const open = async (options = {}) => { const p = page('daily', h.f, wx); p.onLoad(options); await p.onShow(); return p }
  const kept = () => [...h.stored].filter(([key, value]) => key.includes('draft:event') && value).map(([, value]) => value)
  const company = id => { h.f.session.select({}, { organization_id: id, name: id }); h.permissions(ALL); h.f.setUnit(pondA) }
  return { ...h, wx, open, kept, company }
}
const type = (p, code) => p.type(pick(p.data.types.findIndex(x => x.code === code)))
const view = p => ({ type: p.data.form.event_type, note: p.data.form.note, count: p.data.form.count, at: p.data.form.occurred_at, files: Array.from(p.data.files, x => x.local_path) })
const events = h => h.f.queue.list().filter(x => x.path === '/production/events')

test('填一半后点返回或切到后台，再打开内容、照片、时间和编号都在；只看一眼的空表不存', async () => {
  for (const leave of ['onUnload', 'onHide']) {
    const h = setup(), blank = await h.open({ type: 'MORTALITY' })
    blank[leave]()
    assert.equal(h.kept().length, 0, '空表不当草稿，否则下次打开会带着旧时间')
    const p = await h.open({ type: 'MORTALITY' })
    p.input(input('note', '填了一半')); p.input(input('count', '3')); p.setData({ files: [photo('one')] })
    const before = view(p), id = p.commandId
    p[leave]()
    const back = await h.open({ type: 'MORTALITY' })
    assert.deepEqual(view(back), before); assert.equal(back.commandId, id); assert.equal(back.data.draftRestored, true)
    await back.submit()
    assert.deepEqual(events(h).map(x => [x.id, x.payload.count, x.files.length]), [[id, '3', 1]])
  }
})

test('换塘再回来，两口塘各填各的；投喂没填完时点记死亡是新表，投喂的还在', async () => {
  const h = setup(), p = await h.open()
  p.input(input('note', '甲塘投喂')); p.onHide()
  h.f.setUnit(pondB); await p.onShow()
  assert.equal(p.data.form.note, ''); assert.equal(p.data.draftRestored, false)
  p.input(input('note', '乙塘投喂')); p.onHide()
  h.f.setUnit(pondA); await p.onShow()
  assert.equal(p.data.form.note, '甲塘投喂'); assert.equal(p.cycleId, 'pond-a-cycle'); p.onUnload()

  const death = await h.open({ type: 'MORTALITY' })
  assert.deepEqual([death.data.form.event_type, death.data.form.note], ['MORTALITY', ''])
  death.input(input('count', '2')); await type(death, 'FEED')
  assert.equal(death.data.form.note, '甲塘投喂', '换到另有草稿的作业时接着填那一张')
  await type(death, 'MORTALITY')
  assert.equal(death.data.form.count, '2', '手上这张也留着')
  death.onUnload()
  assert.equal((await h.open({ type: 'FEED' })).data.form.note, '甲塘投喂')
  assert.equal((await h.open({ type: 'MORTALITY', cycle_id: 'old-cycle' })).data.form.count, '', '补记旧轮次不带入当前这一轮的草稿')
})

test('换作业类型会带着已填内容走，不在原类型下留重复草稿；选错了再选回来，还是刚填的', async () => {
  const h = setup(), p = await h.open()
  p.input(input('note', '选错了类型')); p.onHide(); await p.onShow()
  await type(p, 'OBSERVATION'); p.onUnload()
  assert.deepEqual(h.kept().map(x => [x.form.event_type, x.form.note]), [['OBSERVATION', '选错了类型']])
  const back = await h.open({ type: 'OBSERVATION' })
  back.input(input('note', '回来后又改过')); await type(back, 'MORTALITY'); await type(back, 'OBSERVATION')
  assert.equal(back.data.form.note, '回来后又改过', '不能退回这张表自己的旧存档')
})

test('不分类型进来接着填最近的一份；投喂权限没了，投喂的留在原处，不盖掉别的作业', async () => {
  const h = setup(), clock = Date.now; let now = clock()
  Date.now = () => ++now
  try {
    for (const [code, note] of [['FEED', '先填的投喂'], ['MORTALITY', '后填的死亡']]) { const p = await h.open({ type: code }); p.input(input('note', note)); p.onUnload() }
    const latest = await h.open()
    assert.deepEqual([latest.data.form.event_type, latest.data.form.note], ['MORTALITY', '后填的死亡']); latest.onUnload()
    const p = await h.open({ type: 'FEED' })
    h.permissions(ALL.filter(x => x !== 'production.feed')); await p.onShow(); p.onUnload()
    assert.deepEqual(h.kept().map(x => [x.form.event_type, x.form.note]).sort(), [['FEED', '先填的投喂'], ['MORTALITY', '后填的死亡']])
  } finally { Date.now = clock }
})

test('停下手就存：填着填着登录失效，重新登录后还在', async t => {
  const h = setup(), p = await h.open({ type: 'OBSERVATION' })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  p.input(input('note', '填了十分钟')); assert.equal(h.kept().length, 0)
  t.mock.timers.tick(400); assert.equal(h.kept().length, 1)
  h.f.session.logout(); p.onUnload()
  h.f.session.login({ user: { user_id: 'page-user' }, access_token: 'page-token' }); h.company('company-a')
  assert.equal((await h.open({ type: 'OBSERVATION' })).data.form.note, '填了十分钟')
})

test('权限被拒或本机队列读不出来时，看不到的草稿和编号都不会被盖掉', async () => {
  const h = setup(), first = await h.open({ type: 'OBSERVATION' })
  first.input(input('note', '原来的观察')); first.onUnload()
  const p = await h.open({ type: 'MORTALITY' })
  p.input(input('note', '记死亡')); h.f.session.blockAuthorization()
  await type(p, 'OBSERVATION'); p.onUnload()
  assert.deepEqual(h.kept().map(x => [x.form.event_type, x.form.note]).sort(), [['MORTALITY', '记死亡'], ['OBSERVATION', '原来的观察']])

  const q = setup(), sent = await q.open({ type: 'OBSERVATION' })
  q.respond(() => { throw offline() }); sent.input(input('note', '离线观察')); await sent.submit(); sent.onUnload()
  const list = q.f.queue.list, [item] = events(q)
  q.f.queue.list = () => { throw Error('本机队列读不出来') }
  const broken = await q.open({ type: 'OBSERVATION' })
  assert.match(broken.data.error, /读不出来/); assert.equal(broken.data.loading, true, '保持读取中，不能提交')
  broken.input(input('note', '又填一遍')); broken.onUnload(); q.f.queue.list = list
  assert.equal((await q.open({ type: 'OBSERVATION' })).data.pendingCommandId, item.id)
})

test('拍照：照片在页面重新显示前后回来都不丢，加上后马上存；表已经换掉就不乱加', async () => {
  const h = setup(), p = await h.open({ type: 'OBSERVATION' })
  p.input(input('note', '先写说明'))
  h.f.files = { capture: async () => { p.onHide(); return [photo('early')] } }
  await p.attach(); await p.onShow()
  h.f.files.capture = async () => { p.onHide(); await p.onShow(); return [photo('late')] }
  await p.attach()
  assert.deepEqual(view(p).files, ['wxfile://early', 'wxfile://late'])
  assert.deepEqual(view(await h.open({ type: 'OBSERVATION' })), view(p), '加完照片就算微信被系统关掉也还在')
  h.f.files.capture = async () => { h.f.setUnit(pondB); await p.onShow(); return [photo('wrong-pond')] }
  await p.attach()
  assert.equal(p.data.files.length, 0); assert.match(p.data.error, /照片没有加上/)
})

test('换公司、换账号看不到别人的草稿，页面留在后台也不会写过去；换回来还在', async () => {
  const h = setup(), p = await h.open({ type: 'OBSERVATION' })
  p.input(input('note', 'A公司现场')); p.onHide()
  h.company('company-b'); p.onUnload()
  const other = await h.open({ type: 'OBSERVATION' })
  assert.equal(other.data.form.note, ''); assert.equal(h.kept().length, 1)
  h.f.session.login({ user: { user_id: 'another-user' }, access_token: 'another' }); h.company('company-a')
  assert.equal((await h.open({ type: 'OBSERVATION' })).data.form.note, '')
  h.f.session.login({ user: { user_id: 'page-user' }, access_token: 'page-token' }); h.company('company-a')
  assert.equal((await h.open({ type: 'OBSERVATION' })).data.form.note, 'A公司现场')
})

test('还没同步成功的那笔：再打开先显示原来那笔，不会多出一条；点再记一笔才是新表', async () => {
  const h = setup(), p = await h.open({ type: 'OBSERVATION' })
  h.respond(() => { throw offline() })
  p.input(input('note', '离线观察')); await p.submit(); p.onUnload()
  const [item] = h.f.queue.list(), back = await h.open({ type: 'OBSERVATION' })
  assert.equal(back.data.pendingCommandId, item.id); assert.notEqual(back.data.pendingQueueState, 'SYNCED')
  await back.submit(); assert.equal(h.f.queue.list().length, 1)
  assert.equal((await h.open()).data.pendingCommandId, item.id, '不分类型进来也先看到它')
  assert.equal((await h.open({ type: 'MORTALITY' })).data.pendingCommandId, null, '记别的作业不受影响')
  await back.nextRecord()
  assert.deepEqual([back.data.pendingCommandId, back.data.form.note], [null, '']); assert.notEqual(back.commandId, item.id)
  // 点了再记一笔却没真的记（没填就走，或填了又清空），下次还是先看到没同步的那笔
  back.onUnload()
  const again = await h.open({ type: 'OBSERVATION' })
  assert.equal(again.data.pendingCommandId, item.id)
  await again.nextRecord(); again.input(input('note', '第二笔')); again.onHide()
  assert.deepEqual(view(await h.open({ type: 'OBSERVATION' })).note, '第二笔', '新填的更近，先接着填')
  again.discardDraft(); await h.wx.result; again.onUnload()
  assert.equal((await h.open()).data.pendingCommandId, item.id)
  h.f.setUnit(pondB); assert.equal((await h.open({ type: 'OBSERVATION' })).data.pendingCommandId, null, '别的塘看不到'); h.f.setUnit(pondA)
  h.f.session.login({ user: { user_id: 'another-user' }, access_token: 'another' }); h.company('company-a')
  assert.equal((await h.open({ type: 'OBSERVATION' })).data.pendingCommandId, null, '同公司换一个账号也看不到')
  h.f.session.login({ user: { user_id: 'page-user' }, access_token: 'page-token' }); h.company('company-a')
  h.respond(answer); await h.f.queue.retry(item.id)
  assert.equal((await h.open({ type: 'OBSERVATION' })).data.pendingCommandId, null, '同步成功后就是空表')
})

test('在“我的塘”记的喂料、死鱼没同步时，记一笔也先显示那笔和数量；同步成功后是空表', async () => {
  const h = setup(), cycle = { cycle_id: 'pond-a-cycle' }
  const online = (url, method) => url === '/pond-board' ? { items: [{ unit_id: 'pond-a', name: '甲塘', responsible: true, today: {}, cycle }] } : answer(url, method)
  h.respond(online)
  const ponds = page('ponds', h.f, h.wx); await ponds.onShow()
  h.respond(() => { throw offline() })
  for (const [kind, form] of [['FEED', { feed: '膨化料', kg: '18.5' }], ['MORTALITY', { count: '6' }]]) {
    ponds.openSheet({ currentTarget: { dataset: { kind, unit: 'pond-a' } } })
    for (const [field, value] of Object.entries(form)) ponds.input(input(field, value))
    await ponds.save()
  }
  const shown = async code => { const p = await h.open({ type: code }); return [p.data.pendingCommandId, p.data.pendingQuantityText] }
  const [feed, death] = events(h)
  assert.deepEqual(await shown('FEED'), [feed.id, '实际投喂 膨化料 18.5 公斤'])
  assert.deepEqual(await shown('MORTALITY'), [death.id, '本次数量 6'])
  const sync = page('sync', h.f, h.wx); sync.onLoad({}); await sync.onShow()
  assert.match(JSON.stringify(sync.data), /实际投喂 膨化料 18\.5 公斤/, '点过去同步页写的也是这个数')
  h.f.setUnit(pondB); assert.equal((await shown('FEED'))[0], null, '别的塘看不到'); h.f.setUnit(pondA)
  h.respond(online); for (const { id } of events(h)) await h.f.queue.retry(id)
  for (const code of ['FEED', 'MORTALITY']) assert.equal((await shown(code))[0], null)
})

test('没填完的草稿和没同步的那笔，哪个更近先显示哪个；点再记一笔能接回较早的草稿', async () => {
  const h = setup(), later = () => new Promise(done => setTimeout(done, 5))
  const first = await h.open({ type: 'MORTALITY' }); first.input(input('count', '9')); await first.submit(); first.onUnload()
  const draft = await h.open({ type: 'MORTALITY' }); draft.input(input('note', '较早的草稿')); draft.onUnload(); await later()
  h.respond(() => { throw offline() })
  const extra = await h.open({ type: 'MORTALITY', cycle_id: 'old-cycle' }); extra.input(input('count', '2')); await extra.submit(); extra.onUnload()
  const back = await h.open({ type: 'MORTALITY' })
  assert.equal(back.data.pendingCommandId, events(h)[1].id, '补记某一轮时提交的也先显示；前面已同步的那笔不算')
  await back.nextRecord()
  assert.deepEqual([back.data.pendingCommandId, back.data.form.note], [null, '较早的草稿'])
})

test('被服务端拒收的那笔：看过并点了再记一笔就不再挡在前面；没看过的仍会先显示', async () => {
  const h = setup(), reject = (url, method) => {
    if (method === 'POST') throw failure('QUANTITY_INVALID', 422)
    if (url.startsWith('/sync/receipts/')) throw failure('RECEIPT_NOT_FOUND', 404)
    return answer(url, method)
  }
  const p = await h.open({ type: 'MORTALITY' }); h.respond(() => { throw offline() })
  p.input(input('count', '2')); await p.submit(); await p.nextRecord(); p.onUnload()
  h.respond(reject); await h.f.queue.retry(events(h)[0].id)
  assert.equal(events(h)[0].state, 'NEEDS_ATTENTION')
  const seen = await h.open(); assert.equal(seen.data.pendingQueueState, 'NEEDS_ATTENTION', '离线时点过再记一笔不算看过拒收')
  await seen.nextRecord(); seen.onUnload()
  for (const options of [{}, { type: 'MORTALITY' }]) assert.equal((await h.open(options)).data.pendingCommandId, null)
  const again = await h.open({ type: 'MORTALITY' }); again.input(input('count', '3')); await again.submit(); again.onUnload()
  assert.equal((await h.open({ type: 'MORTALITY' })).data.pendingCommandId, events(h)[1].id, '后来又被拒收的是另一笔，要显示')
})

test('连着记几笔：前一笔没同步成功、后一笔成功了，仍先显示前一笔；两笔都被拒收，各看过一次就不再显示', async () => {
  const h = setup(), broken = new Set(['10'])
  const server = (url, method, body) => {
    if (url.startsWith('/sync/receipts/')) throw failure('RECEIPT_NOT_FOUND', 404)
    if (method === 'POST' && broken.has(body.count)) throw failure('SERVER_ERROR', 500)
    if (method === 'POST' && Number(body.count) > 90) throw failure('QUANTITY_INVALID', 422)
    return answer(url, method)
  }
  const record = async count => { const p = await h.open({ type: 'MORTALITY' }); if (p.data.pendingCommandId) await p.nextRecord(); p.input(input('count', count)); await p.submit(); p.onUnload() }
  const shown = async options => { const p = await h.open(options); return [p.data.pendingQuantityText, p] }
  h.respond(server); await record('10'); await record('20')
  assert.deepEqual(events(h).map(x => x.state), ['RETRYABLE_ERROR', 'SYNCED'])
  for (const options of [{}, { type: 'MORTALITY' }]) assert.equal((await shown(options))[0], '本次数量 10')
  broken.clear(); await h.f.queue.retry(events(h)[0].id)
  assert.equal((await h.open()).data.pendingCommandId, null)
  h.respond(() => { throw offline() }); await record('91'); await record('92')
  h.respond(server); await h.f.queue.retry(events(h)[2].id)
  assert.deepEqual(events(h).slice(2).map(x => x.state), ['NEEDS_ATTENTION', 'NEEDS_ATTENTION'])
  for (const count of ['92', '91']) { const [text, p] = await shown({}); assert.equal(text, '本次数量 ' + count); await p.nextRecord(); p.onUnload() }
  for (const options of [{}, { type: 'MORTALITY' }]) assert.equal((await h.open(options)).data.pendingCommandId, null)
})

test('已同步成功的不再当草稿：再打开是空表；刚入队就被系统关掉、旧草稿还在时也一样', async () => {
  const h = setup(), p = await h.open({ type: 'OBSERVATION' })
  p.input(input('note', '已经提交')); p.onHide()
  const key = [...h.stored.keys()].find(x => x.includes('draft:event')), stale = structuredClone(h.stored.get(key))
  await p.submit(); assert.equal(p.data.pendingQueueState, 'SYNCED', '刚提交完当场仍显示结果'); p.onUnload()
  for (const saved of [h.stored.get(key), stale]) {
    h.stored.set(key, saved)
    const back = await h.open({ type: 'OBSERVATION' })
    assert.deepEqual([back.data.pendingCommandId, back.data.form.note, back.data.draftRestored], [null, '', false])
    assert.notEqual(back.commandId, h.f.queue.list()[0].id); back.onUnload(); assert.equal(h.kept().length, 0)
  }
  assert.equal(h.f.queue.list().length, 1)
})

test('清空重填要先确认，清完是当前轮次的空表；存不进手机时有提示，作业照常入队', async () => {
  const h = setup(), p = await h.open({ type: 'OBSERVATION' })
  p.input(input('note', '不要了')); p.setData({ files: [photo('wrong')] }); p.onUnload()
  h.stored.get([...h.stored.keys()].find(x => x.includes('draft:event'))).cycleId = 'closed-cycle'
  const back = await h.open({ type: 'OBSERVATION' })
  h.wx.confirm = false; back.discardDraft(); assert.equal(back.data.form.note, '不要了')
  h.wx.confirm = true; back.discardDraft(); await h.wx.result
  assert.deepEqual([back.data.form.note, back.data.files.length, back.data.draftRestored, back.cycleId], ['', 0, false, 'pond-a-cycle']); assert.equal(h.kept().length, 0)

  const save = h.f.session.save
  h.f.session.save = (name, ...rest) => { if (name.startsWith('draft:event')) throw Error('存储已满'); return save.call(h.f.session, name, ...rest) }
  back.input(input('note', '手机满了')); back.onHide()
  assert.match(h.wx.toasts[0], /草稿没存上/); await back.onShow(); assert.equal(back.data.form.note, '手机满了')
  await back.submit(); assert.equal(events(h)[0].state, 'SYNCED')
})
