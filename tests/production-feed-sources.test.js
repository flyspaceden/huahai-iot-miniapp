const assert = require('node:assert/strict'), test = require('node:test')
const { farm, page, pick, input, deferred, offline, failure } = require('./production-page-harness')
const { readProductionSources } = require('../miniprogram/services/feed-sources')
const unit = { unit_id: 'pond-a', station_id: 'base', name: '一号塘' }
const source = (id = 'issue-a', extra = {}) => ({ source_kind: 'ISSUE', source_id: id, issue_line_id: id, source_binding_revision_id: 'issue-original-version', allocation_id: null, allocation_revision_id: null, lot_id: 'lot', feed_name: '鱼饲料', brand: '华海', lot_number: '202610', source_quantity_kg: '100', occurred_at: '2026-10-20T01:00:00Z', ...extra })
const response = (target, items = [source()]) => ({ unit_id: target, items, has_more: false, next_cursor: null })
function scene(handler) { const h = farm((path, method, body) => handler ? handler(path, method, body) : path.startsWith('/production/feed-sources?') ? response(new URL('https://test.invalid'+path).searchParams.get('unit_id')) : { record_id: body && body.record_id, revision: 1, review_status: 'PENDING' }); h.permissions(['production.feed']); h.f.setUnit(unit); const p = page('daily', h.f); p.onLoad({ type: 'FEED' }); return { ...h, p } }

test('仅投喂权限读取本塘必要来源，不读库存、仓库、生产历史；中文批号可选择并提交原绑定', async () => {
  const h = scene(); await h.p.reload(); assert.equal(h.p.data.error, ''); assert.equal(h.p.data.feedSourceError, ''); assert.equal(h.p.data.issues.length, 1); assert.match(h.p.data.issues[0].label, /华海.*鱼饲料.*202610/); assert.deepEqual(h.requests.map(row => row.path), ['/production/feed-sources?unit_id=pond-a&limit=200'])
  h.p.feed(pick(0)); h.p.feedQuantity(input('', '20', 0)); await h.p.submit(); const command = h.f.queue.list()[0]; assert.equal(command.state, 'SYNCED'); assert.equal(command.payload.unit_id, 'pond-a'); assert(!Object.hasOwn(command.payload, 'cycle_id')); assert.equal(command.payload.feeds[0].source_binding_revision_id, 'issue-original-version'); assert.equal(command.payload.feeds[0].quantity_kg, '20'); assert(!h.requests.some(row => /warehouse|material-|inventory|workspace|source-intakes/.test(row.path)))
})

test('分料来源保留领料原版本和分料版本，来源分页完整且不转成整组领用', async () => {
  const allocation = source('issue-a', { source_kind: 'ALLOCATION', source_id: 'allocation-a', allocation_id: 'allocation-a', allocation_revision_id: 'allocation-version', source_binding_revision_id: 'historical-issue-version' }), calls = []
  const rows = await readProductionSources({ get: async path => { calls.push(path); return calls.length === 1 ? { ...response('pond-a', [source('direct')]), has_more: true, next_cursor: 'second' } : response('pond-a', [allocation]) } }, 'pond-a'); assert.equal(rows.length, 2); assert.match(calls[1], /unit_id=pond-a.*cursor=second/)
  const h = scene(path => response('pond-a', [allocation])); await h.p.reload(); h.p.feed(pick(0)); assert.equal(h.p.data.form.feeds[0].source_binding_revision_id, 'historical-issue-version'); assert.equal(h.p.data.form.feeds[0].allocation_revision_id, 'allocation-version')
})

test('坏顶层塘口、重复来源或缺版本拒绝，额外仓库字段不会进入页面缓存', async () => {
  for (const value of [response('other'), { items: [] }, response('pond-a', [source(), source()]), response('pond-a', [source('x', { source_binding_revision_id: null })]), response('pond-a', [source('x', { allocation_id: 'wrong' })])]) await assert.rejects(() => readProductionSources({ get: async () => value }, 'pond-a'))
  const rows = await readProductionSources({ get: async () => response('pond-a', [source('x', { warehouse_balance: '999', supplier_name: '不应显示' })]) }, 'pond-a'); assert(!Object.hasOwn(rows[0], 'warehouse_balance')); assert(!Object.hasOwn(rows[0], 'supplier_name'))
})

test('窄来源按塘账号公司独立缓存，反序回包不覆盖新版，不写旧库存目录', () => {
  const h = scene(), f = h.f; f.feedSources.save({ issues: [{ line_id: 'existing-issue' }], lots: [{ lot_id: 'existing-lot' }] }); const original = JSON.stringify(f.feedSources.directory()); const old = f.feedSources.beginRead(), newer = f.feedSources.beginRead(); f.feedSources.saveProduction('pond-a', [source('new')], newer); f.feedSources.saveProduction('pond-a', [source('old')], old); assert.equal(f.feedSources.productionForUnit('pond-a')[0].source_id, 'new'); assert.equal(f.feedSources.productionForUnit('pond-b').length, 0); assert.equal(JSON.stringify(f.feedSources.directory()), original)
  f.session.select({}, { organization_id: 'company-b' }); assert.equal(f.feedSources.productionForUnit('pond-a').length, 0); assert.throws(() => f.feedSources.saveProduction('pond-a', [source()], newer), /公司已切换/)
})

test('本塘离线复用原来源，换塘和迟到响应不能混用，原草稿选择不被目录新版替换', async () => {
  const h = scene(); await h.p.reload(); h.p.feed(pick(0)); h.p.feedQuantity(input('', '5', 0)); h.p.onHide(); h.respond(() => { throw offline() }); const restarted = page('daily', h.f); restarted.onLoad({ type: 'FEED' }); await restarted.reload(); assert.equal(restarted.data.issues[0].issue_line_id, 'issue-a'); assert.equal(restarted.data.form.feeds[0].source_binding_revision_id, 'issue-original-version'); const commandId = restarted.commandId
  h.respond(path => response('pond-a', [source('issue-a', { source_binding_revision_id: 'current-other-version' })])); await restarted.reload(); assert.equal(restarted.data.form.feeds[0].source_binding_revision_id, 'issue-original-version'); assert.equal(restarted.commandId, commandId)
  const held = deferred(); h.respond(path => path.includes('unit_id=pond-a') ? held.promise : response('pond-b', [source('b')])); const a = restarted.reload(); h.f.setUnit({ ...unit, unit_id: 'pond-b', name: '二号塘' }); await restarted.reload(); held.resolve(response('pond-a')); await a; assert.equal(restarted.data.unit.unit_id, 'pond-b'); assert.equal(restarted.data.issues[0].source_id, 'b'); assert.equal(restarted.data.form.feeds.length, 0)
})

test('403清除可选来源并记禁止离线复活，不删除已排原命令；成功重读才恢复', async () => {
  const h = scene(); await h.p.reload(); h.p.feed(pick(0)); h.p.feedQuantity(input('', '5', 0)); const pending = h.f.queue.add({ path: '/production/events', payload: { event_type: 'FEED', unit_id: 'pond-a', feeds: h.p.data.form.feeds } }), frozen = JSON.stringify(pending.payload); h.respond(() => { throw failure('SCOPE_FORBIDDEN', 403) }); await h.p.reload(); assert.equal(h.p.data.issues.length, 0); assert(h.p.data.feedSourcesRestricted); assert.equal(JSON.stringify(h.f.queue.list()[0].payload), frozen)
  h.permissions(['production.feed']); h.respond(() => { throw offline() }); await h.p.reload(); assert.equal(h.p.data.issues.length, 0); assert(h.p.data.feedSourcesRestricted); h.respond(() => response('pond-a')); await h.p.reload(); assert.equal(h.p.data.issues.length, 1); assert.equal(h.p.data.feedSourcesRestricted, false)
})

test('单塘快照不会抹掉其他塘的本机来源，已同步且确认移除的来源不复活，队列绑定不变', () => {
  const h = scene(), f = h.f, issue = f.queue.add({ path: '/inventory/documents', payload: { document_type: 'ISSUE', lines: [{ line_id: 'local-issue', lot_id: 'lot', recipient_unit_id: 'pond-b', quantity_kg: '10' }] } }); const frozen = JSON.stringify(f.queue.list()); f.feedSources.saveProduction('pond-a', [], f.feedSources.beginRead()); const b = f.feedSources.productionForUnit('pond-b'); assert.equal(b.length, 1); assert.equal(b[0].source_ref.command_id, issue.id); assert.equal(f.feedSources.productionForUnit('pond-a').length, 0); assert.equal(JSON.stringify(f.queue.list()), frozen)
  f.queue.update(issue.id, { state: 'SYNCED', result: { line_ids: ['local-issue'], revision_id: 'receipt-version' } }); f.feedSources.saveProduction('pond-b', [], f.feedSources.beginRead()); assert.equal(f.feedSources.productionForUnit('pond-b').length, 0)
})

test('真实空结构bootstrap的纯feed账号经必要目录选塘直接投喂，不写结构目录或读取生产历史', async () => {
  const option = { ...unit, station_name: '东基地', group_id: 'group', group_name: '一组', unit_type: 'POND', status: 'ACTIVE', business_timezone: 'Asia/Shanghai' }, h = farm((path, method, body) => path.startsWith('/production/feed-unit-options?') ? { items: [option], has_more: false, next_cursor: null } : path.startsWith('/production/feed-sources?') ? response('pond-a') : method === 'POST' ? { record_id: body.record_id, revision: 1, review_status: 'PENDING' } : assert.fail('不应读取 '+path))
  h.permissions(['production.feed']); assert.equal(h.f.session.load('bootstrap').units, undefined); const legacy = { units: [{ unit_id: 'not-allowed', name: '缓存旧塘' }], stations: [], groups: [] }; h.f.session.save('directory', legacy)
  const p = page('daily/context', h.f); await p.reload(); assert.equal(p.data.feedingDirectory, true); assert.equal(p.data.overviewAvailable, false); assert.deepEqual(p.data.units.map(row => row.unit_id), ['pond-a']); assert.deepEqual(h.f.session.load('directory'), legacy); await p.choose({ currentTarget: { dataset: { id: 'pond-a' } } }); assert.equal(h.routes.at(-1), '/pages/daily/index?type=FEED'); assert.equal(h.f.selectedUnit().unit_id, 'pond-a')
  const daily = page('daily', h.f); daily.onLoad({ type: 'FEED' }); await daily.reload(); assert.equal(daily.data.recordTimeZone,'Asia/Shanghai');assert.equal(daily.data.recordTimeStationName,'东基地');daily.feed(pick(0)); daily.feedQuantity(input('', '5', 0)); await daily.submit(); assert.equal(h.f.queue.list()[0].state, 'SYNCED'); assert(!h.requests.some(row => /\/overview|\/stations|\/groups|\/units|material-|warehouse|workspace/.test(row.path))); assert.deepEqual(h.f.session.load('directory'), legacy)
  h.respond(() => { throw offline() }); const offlinePage = page('daily/context', h.f); await offlinePage.reload(); assert.equal(offlinePage.data.units.length, 1); assert.equal(offlinePage.data.units[0].unit_id, 'pond-a'); assert.equal(offlinePage.data.offline, true)
})

test('必要投喂塘目录全分页、字段白名单、坏目录拒绝；跨公司迟到目录不落缓存', async () => {
  const { readProductionUnits } = require('../miniprogram/services/feed-sources'), option = { ...unit, station_name: '基地', group_id: 'group', group_name: '一组', unit_type: 'POND', status: 'ACTIVE', business_timezone: 'Asia/Shanghai' }; let calls = 0
  const rows = await readProductionUnits({ get: async () => ++calls === 1 ? { items: [{ ...option, warehouse_balance: 999 }], has_more: true, next_cursor: 'next' } : { items: [{ ...option, unit_id: 'pond-b' }], has_more: false, next_cursor: null } }); assert.equal(rows.length, 2); assert.equal(calls, 2); assert(!Object.hasOwn(rows[0], 'warehouse_balance'))
  await assert.rejects(() => readProductionUnits({ get: async () => ({ items: [{ unit_id: 'x', name: '残缺' }], has_more: false }) }), /目录不完整/)
  const held = deferred(), h = farm(() => held.promise); h.permissions(['production.feed']); const p = page('daily/context', h.f), loading = p.reload(); h.f.session.select({}, { organization_id: 'company-b' }); held.resolve({ items: [option], has_more: false, next_cursor: null }); await loading; assert.equal(h.f.session.load('production-feed-units:v1', null), null); assert.equal(p.data.units.length, 0)
})

test('旧分料遇领料更正不猜新版绑定或批号；明确本机原ISSUE证据保留原绑定且不重绑ISSUE', () => {
  const h = scene(), f = h.f; f.feedSources.save({ issues: [{ line_id: 'remote-issue', revision_id: 'issue-new', recipient_group_id: 'group', lot_id: 'new-lot' }] })
  const allocation = f.queue.add({ path: '/material-allocations', payload: { issue_line_id: 'remote-issue', source_binding_revision_id: 'issue-old', allocations: [{ unit_id: 'pond-a', quantity_kg: '20' }] } }); f.queue.update(allocation.id, { state: 'SYNCED', attempted: true, result: { records: [{ record_id: 'remote-allocation', revision_id: 'allocation-old' }] } }); const originalQueue = JSON.stringify(f.queue.list()); assert.equal(f.feedSources.productionForUnit('pond-a').length, 0)
  f.feedSources.saveProduction('pond-a', [source('remote-issue', { source_kind: 'ALLOCATION', source_id: 'remote-allocation', allocation_id: 'remote-allocation', allocation_revision_id: 'allocation-old', source_binding_revision_id: 'issue-old', lot_id: 'original-lot' })], f.feedSources.beginRead()); assert.equal(f.feedSources.productionForUnit('pond-a')[0].source_binding_revision_id, 'issue-old'); assert.equal(f.feedSources.productionForUnit('pond-a')[0].lot_id, 'original-lot'); assert.equal(JSON.stringify(f.queue.list()), originalQueue)
  const upstream = f.queue.add({ path: '/inventory/documents', payload: { document_type: 'ISSUE', lines: [{ line_id: 'local-original', lot_id: 'original-lot', recipient_group_id: 'group' }] } }); f.queue.update(upstream.id, { state: 'SYNCED', result: { line_ids: ['local-original'], revision_id: 'original-binding' } }); const local = f.queue.add({ path: '/material-allocations', payload: { issue_line_id: 'local-original', source_binding_revision_id: 'original-binding', allocations: [{ unit_id: 'pond-b', quantity_kg: '5' }] }, sourceBindings: [{ kind: 'ISSUE', command_id: upstream.id, position: 0, line_path: 'issue_line_id', revision_path: 'source_binding_revision_id' }] }); f.queue.update(local.id, { state: 'SYNCED', attempted: true, result: { records: [{ record_id: 'local-allocation', revision_id: 'local-allocation-binding' }] } }); f.feedSources.save({ issues: [{ line_id: 'local-original', revision_id: 'corrected-binding', recipient_group_id: 'different-group', lot_id: 'corrected-lot' }] })
  const projected = f.feedSources.productionForUnit('pond-b')[0]; assert.equal(projected.source_binding_revision_id, 'original-binding'); assert.equal(projected.lot_id, 'original-lot'); assert.equal(projected.from_group_id, 'group'); assert.equal(projected.source_ref, undefined); const bindings = require('../miniprogram/services/feed-sources').feedBindings([projected]); assert.deepEqual(bindings.map(row => row.kind), ['ALLOCATION'])
})

test('切到B后A旧404只禁用A缓存，不改B画面，离线回A不能复活；更旧404不盖A新成功', async () => {
  const h = scene(); await h.p.reload(); const held = deferred(); h.respond(path => path.includes('unit_id=pond-a') ? held.promise : response('pond-b', [source('b')])); const old = h.p.reload(); h.f.setUnit({ ...unit, unit_id: 'pond-b' }); await h.p.reload(); const currentB = JSON.stringify(h.p.data); held.reject(failure('RESOURCE_NOT_FOUND', 404)); await old; assert.equal(JSON.stringify(h.p.data), currentB); assert.equal(h.f.feedSources.productionBlocked('pond-a'), true)
  h.respond(() => { throw offline() }); h.f.setUnit(unit); await h.p.reload(); assert.equal(h.p.data.issues.length, 0); assert.equal(h.p.data.feedSourcesRestricted, true)
  h.respond(() => response('pond-a')); await h.p.reload(); const late = deferred(), started = deferred(); h.respond(() => { started.resolve(); return late.promise }); const before = h.p.reload(); await started.promise; h.respond(() => response('pond-a', [source('new-a')])); await h.p.reload(); late.reject(failure('RESOURCE_NOT_FOUND', 404)); await before; assert.equal(h.f.feedSources.productionBlocked('pond-a'), false); assert.equal(h.p.data.issues[0].source_id, 'new-a')
})

test('来源签名分页失效立即禁用本塘缓存，离线重开不复活，原输入和原命令UUID/body不变',async()=>{
 const h=scene();await h.p.reload();h.p.feed(pick(0));h.p.feedQuantity(input('','5',0));h.p.onHide()
 const originalCommand=h.f.queue.add({path:'/production/events',payload:{event_type:'FEED',unit_id:'another-pond',note:'另一笔已保存的现场事实',feeds:[]}}),queue=JSON.stringify(h.f.queue.list()),form=JSON.stringify(h.p.data.form),commandId=h.p.commandId
 h.respond(path=>path.includes('cursor=changed')?Promise.reject(failure('CURSOR_INVALID',409)):{...response('pond-a'),has_more:true,next_cursor:'changed'})
 await h.p.reload();assert.equal(h.p.data.issues.length,0);assert.equal(h.p.data.feedSourcesRestricted,true);assert.equal(h.f.feedSources.productionBlocked('pond-a'),true);assert.equal(h.f.feedSources.productionForUnit('pond-a').length,0);assert.equal(JSON.stringify(h.p.data.form),form);await h.p.submit();assert.equal(JSON.stringify(h.f.queue.list()),queue);assert.equal(h.p.commandId,commandId)
 h.respond(()=>{throw offline()});const reopened=page('daily',h.f);reopened.onLoad({type:'FEED'});await reopened.reload();assert.equal(reopened.data.issues.length,0);assert.equal(reopened.data.feedSourcesRestricted,true);assert.equal(JSON.stringify(reopened.data.form),form);assert.equal(reopened.commandId,commandId);await reopened.submit();assert.equal(JSON.stringify(h.f.queue.list()),queue)
 h.respond(()=>response('pond-a',[source('fresh')]));await reopened.reload();assert.equal(reopened.data.feedSourcesRestricted,false);assert.equal(h.f.feedSources.productionBlocked('pond-a'),false);assert.equal(reopened.data.issues[0].source_id,'fresh');assert.equal(reopened.data.form.feeds[0].source_binding_revision_id,'issue-original-version');assert.equal(JSON.stringify(h.f.queue.list()),queue);assert.equal(h.f.queue.list()[0].id,originalCommand.id)
})

test('另一个页面已确认来源失效后，旧画面也不能凭原可写状态新增投喂',async()=>{
 const h=scene();await h.p.reload();h.p.feed(pick(0));h.p.feedQuantity(input('','5',0));const id=h.p.commandId,form=JSON.stringify(h.p.data.form)
 h.respond(()=>{throw failure('CURSOR_INVALID',409)});const current=page('daily',h.f);current.onLoad({type:'FEED'});await current.reload();assert.equal(current.data.feedSourcesRestricted,true);assert.equal(h.p.data.feedSourcesRestricted,false)
 await h.p.submit();assert.equal(h.f.queue.list().length,0);assert.equal(h.p.commandId,id);assert.equal(JSON.stringify(h.p.data.form),form);assert.match(h.p.data.error,/来源权限已变化/)
})

test('旧Page迟到成功不能解除新Page的来源失效；只有之后重新读完目录才恢复',async()=>{
 const h=scene();await h.p.reload();h.p.feed(pick(0));h.p.feedQuantity(input('','5',0));const held=deferred(),started=deferred();h.respond(()=>{started.resolve();return held.promise});const old=h.p.reload();await started.promise
 h.respond(()=>{throw failure('CURSOR_INVALID',409)});const newer=page('daily',h.f);newer.onLoad({type:'FEED'});await newer.reload();assert.equal(h.f.feedSources.productionBlocked('pond-a'),true)
 held.resolve(response('pond-a'));await old;assert.equal(h.p.data.issues.length,0);assert.equal(h.p.data.feedSourcesRestricted,true);assert.equal(h.f.feedSources.productionBlocked('pond-a'),true);await h.p.submit();assert.equal(h.f.queue.list().length,0)
 h.respond(()=>response('pond-a',[source('current')]));await newer.reload();assert.equal(newer.data.feedSourcesRestricted,false);assert.equal(newer.data.issues[0].source_id,'current')
})

test('迟到游标失效只封原塘，不改新塘；新成功之后更旧游标失效不覆盖缓存',async()=>{
 const h=scene();await h.p.reload();const held=deferred(),started=deferred();h.respond(path=>path.includes('unit_id=pond-a')?(started.resolve(),held.promise):response('pond-b',[source('b')]));const old=h.p.reload();await started.promise
 h.f.setUnit({...unit,unit_id:'pond-b'});await h.p.reload();const visible=JSON.stringify(h.p.data);held.reject(failure('CURSOR_INVALID',409));await old
 assert.equal(JSON.stringify(h.p.data),visible);assert.equal(h.f.feedSources.productionBlocked('pond-a'),true);assert.equal(h.f.feedSources.productionBlocked('pond-b'),false)
 h.f.setUnit(unit);h.respond(()=>response('pond-a'));await h.p.reload();const late=deferred(),lateStarted=deferred();h.respond(()=>{lateStarted.resolve();return late.promise});const earlier=h.p.reload();await lateStarted.promise
 h.respond(()=>response('pond-a',[source('latest')]));await h.p.reload();late.reject(failure('CURSOR_INVALID',409));await earlier;assert.equal(h.f.feedSources.productionBlocked('pond-a'),false);assert.equal(h.p.data.feedSourcesRestricted,false);assert.equal(h.p.data.issues[0].source_id,'latest')
})

test('纯投喂空目录在页面显示重读入口，单一动作不再弹无意义选择器，仍不读取库存',async()=>{
 const h=scene(()=>response('pond-a',[]));await h.p.reload();assert.equal(h.p.data.types.length,1);assert.equal(h.p.data.types[0].code,'FEED');assert.equal(h.p.data.issues.length,0);assert.equal(h.p.data.feedSourceError,'');assert.equal(h.p.data.feedSourcesRestricted,false)
 h.p.feed(pick(0));await h.p.submit();assert.equal(h.f.queue.list().length,0);assert.match(h.p.data.error,/请选择饲料批号/);assert.ok(h.requests.every(row=>row.method==='GET'&&row.path.startsWith('/production/feed-sources?')))
 const xml=require('node:fs').readFileSync(require.resolve('../miniprogram/pages/daily/index.wxml'),'utf8')
 assert.match(xml,/<block wx:if="\{\{types.length>1 \|\| \(types.length===1 && typeIndex<0\)\}\}">[\s\S]*?bindchange="type"/);assert.match(xml,/wx:elif="\{\{types.length===1\}\}"[^>]*>\{\{eventNames\[form.event_type\]\}\}/)
 assert.match(xml,/wx:if="\{\{!loading && !feedSourceError && !feedSourcesRestricted && !issues.length\}\}"[^>]*>本塘暂无可用领料／分料来源<button bindtap="reload"/)
 assert.match(xml,/<large-selector wx:if="\{\{issues.length\}\}"[^>]*bindchange="feed"[^>]*disabled="\{\{saving \|\| loading \|\| feedSourcesRestricted\}\}"/)
})

test('旧草稿类型已失权时保留明确选择退路，不因只剩一个授权作业就自动替换原草稿',async()=>{
 const h=scene();await h.p.reload();h.p.feed(pick(0));h.p.feedQuantity(input('','5',0));h.p.onHide();const commandId=h.p.commandId
 h.permissions(['production.supplement']);h.respond(path=>path.startsWith('/production/supplement-options?')?{unit_id:'pond-a',cycles:[],items:[],has_more:false}:{items:[]})
 const reopened=page('daily',h.f);reopened.onLoad({type:'SUPPLEMENT'});await reopened.reload();assert.equal(reopened.data.types.length,1);assert.equal(reopened.data.types[0].code,'SUPPLEMENT');assert.equal(reopened.data.form.event_type,'FEED');assert.equal(reopened.data.typeIndex,-1);assert.equal(reopened.data.form.feeds[0].quantity_kg,'5');assert.equal(reopened.commandId,commandId)
 const xml=require('node:fs').readFileSync(require.resolve('../miniprogram/pages/daily/index.wxml'),'utf8'),condition=xml.match(/<block wx:if="\{\{(types.length>1[^}]+)\}\}">/)[1],needsSelection=Function('types','typeIndex','return '+condition)
 assert.equal(needsSelection(reopened.data.types,reopened.data.typeIndex),true);await reopened.type(pick(0));assert.equal(reopened.data.form.event_type,'SUPPLEMENT');assert.equal(reopened.data.typeIndex,0);assert.equal(needsSelection(reopened.data.types,reopened.data.typeIndex),false);assert.equal(h.f.queue.list().length,0)
})
