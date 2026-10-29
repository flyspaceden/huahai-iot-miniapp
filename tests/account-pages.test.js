const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { page, input } = require('./page-harness')
const { permissionState } = require('../miniprogram/services/permissions')
const labels = require('../miniprogram/services/labels')
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
const click = id => ({ currentTarget: { dataset: { id } } })
function setup(codes = ['production.read']) {
  let current = { userId: 'farmer', organizationId: 'A', generation: 1, company: { organization_id: 'A', name: '甲公司' } }, selected = { unit_id: 'pond-a', name: 'A塘' }, id = 0
  const stored = new Map(), calls = [], routes = [], notices = []
  const session = {
    snapshot: () => ({ ...current }),
    save: (key, value) => stored.set(current.organizationId + ':' + key, value),
    load: (key, fallback) => stored.get(current.organizationId + ':' + key) || fallback,
    login: result => { current = { userId: result.user.user_id, generation: current.generation + 1, organizationId: '', user: result.user } },
    select: (result, company) => { current = { ...current, generation: current.generation + 1, organizationId: company.organization_id, company } },
    clearCompany: () => { current = { ...current, organizationId: '', company: null, generation: current.generation + 1 } },
    logout: () => { calls.push('session.logout'); current = { userId: '', organizationId: '', generation: current.generation + 1 } },
  }
  const boot = () => ({ organization: { organization_id: current.organizationId }, member: { permissions: codes } })
  const f = { config: { localTest: true }, displayLabels: labels, permissionState, session, uuid: () => 'command-' + ++id,
    tab: () => {}, selectedUnit: () => selected, setUnit: value => { selected = value }, permissions: () => permissionState(boot()),
    items: value => Array.isArray(value) ? value : value.items || [], query: value => '?' + Object.entries(value).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&'),
    queue: { subscribe: listener => { assert.equal(typeof listener,'function'); return () => {} }, list: () => { assert(current.organizationId, 'queue must not load without a company'); return [] }, synchronize: async () => {} },
    requireCompany: p => { p.setData({ session: session.snapshot(), permissions: permissionState(boot()), ...labels }); return !!current.userId && !!current.organizationId },
    error: (p, error) => p.setData({ error: error.message }), route: url => routes.push(url), capturePhotos: async () => {},
    api: { get: async url => { calls.push(url); if (url === '/bootstrap') return boot(); if (url === '/me') return { user_id: current.userId, display_name: '张师傅', version: 2 }; if (url.includes('/workspace')) return { unit: selected }; return { items: [] } }, post: async () => ({}), patch: async () => ({}) },
  }
  const wx = { switchTab: value => routes.push(value.url), navigateTo: value => routes.push(value.url), reLaunch: value => routes.push(value.url), showToast: value => notices.push(value.title), setClipboardData: value => notices.push(value.data) }
  return { f, wx, calls, routes, notices, stored, change: values => { current = { ...current, ...values, generation: current.generation + 1 } }, unit: value => { selected = value }, current: () => current }
}
async function run() {
  for (const route of ['company/structure','admin/tenant/units']) {
    const env=setup([]),p=page(route,env.f,env.wx);p.pondRegistry();assert.deepEqual(env.routes,['/pages/pondRegistry/index']);assert.equal(env.calls.length,0,'兼容入口不读取或授予塘权限');const markup=fs.readFileSync(path.join(__dirname,'../miniprogram/pages',route,'index.wxml'),'utf8');assert.match(markup,/<button[^>]*bindtap="pondRegistry"[^>]*>[\s\S]*?<text>塘档案<\/text>/);assert(markup.includes('bindtap="home"'));assert(markup.includes('bindtap="back"'));assert(markup.includes('bindtap="join"'));assert(!p.data.description.includes('基地塘图→塘档案'))
  }
  {
    const env = setup(['production.harvest', 'photos.submit']), p = page('home', env.f, env.wx)
    await p.onShow()
    assert.deepEqual(env.calls, ['/bootstrap','/overview?scope=COMPANY&limit=20&cursor=']); assert.equal(p.data.recordsReadable, false); assert.equal(p.data.canRecord, true)
    const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/home/index.wxml'), 'utf8')
    assert(wxml.includes("unit.name+'最近作业'") && !wxml.includes('今天还没有作业'))
    assert(wxml.includes('!loading && !error')); assert(wxml.includes('暂无作业记录查看权限'))
  }
  {
    const env = setup(), p = page('home', env.f, env.wx), old = deferred(), original = env.f.api.get
    env.f.api.get = async url => url === '/units/pond-a/workspace' ? old.promise : original(url)
    const a = p.reload(); await flush(); env.unit({ unit_id: 'pond-b', name: 'B塘' }); await p.reload(); old.resolve({ unit: { unit_id: 'pond-a' } }); await a
    assert.equal(p.data.unit.unit_id, 'pond-b'); assert.equal(p.data.workspace.unit.unit_id, 'pond-b'); assert.equal(p.data.loading, false)
    const stale = deferred(); env.f.api.get = async () => stale.promise
    const pending = p.reload(); p.onHide(); stale.resolve({ member: { permissions: ['production.stock'] } }); await pending
    assert.equal(p.data.canRecord, false, 'hidden old bootstrap cannot change actions')
  }
  {
    const env = setup(), p = page('home', env.f, env.wx), wait = deferred()
    env.f.api.get = async () => { throw Object.assign(new Error('该塘不在授权范围'), { reason_code: 'SCOPE_FORBIDDEN' }) }
    await p.reload(); assert.equal(p.data.unit, null); assert.equal(p.data.loading, false); assert.match(p.data.error, /授权范围/)
    env.f.capturePhotos = () => wait.promise
    const capturing = p.capture(); env.change({ organizationId: 'B' }); wait.resolve(); await capturing
    assert.equal(env.routes.length, 0, 'capture from A does not navigate B')
  }
  {
    const env = setup(['production.harvest']), p = page('home', env.f, env.wx)
    p.data.workspace = { private: '上次读取内容' }; env.f.api.get = async () => { throw new Error('网络暂不可用') }
    await p.reload(); assert.equal(p.data.workspace, null); assert.equal(p.data.canRecord, true, 'current cached grants keep authorized offline recording available')
    const user = page('user', env.f, env.wx); env.f.permissions = () => ({ 'production.read': true }); await user.reload()
    assert.equal(user.data.permissions['production.read'], true, 'profile read failure does not hide already authorized history')
    env.change({ organizationId: '' }); await user.reload(); assert.equal(Object.keys(user.data.permissions).length, 0)
  }
  {
    const env = setup(), p = page('user', env.f, env.wx)
    env.change({ organizationId: '' }); await p.reload(); assert.equal(p.data.nickname, '张师傅'); assert.equal(p.data.pending, 0); assert.equal(p.data.profileReady, true)
    let saved = [], wait = deferred(); env.f.api.patch = async (url, body) => { saved.push({ url, body }); return wait.promise }
    p.input({ detail: { value: ' 王师傅 ' } }); const first = p.save(); const second = p.save(); wait.resolve(); await Promise.all([first, second])
    assert.equal(saved.length, 1); assert.equal(saved[0].body.display_name, '王师傅'); assert.equal(saved[0].body.expected_version, 2); assert.deepEqual(env.notices, ['资料已保存'])
    env.f.api.get = async () => { throw new Error('个人资料暂时无法读取') }; await p.reload(); await p.save(); assert.equal(saved.length, 1); assert.equal(p.data.profileReady, false)
  }
  {
    const env = setup(), p = page('user', env.f, env.wx), old = deferred(), current = env.f.api.get
    env.f.api.get = async () => old.promise
    const pending = p.reload(); env.change({ userId: 'new-user' }); env.f.api.get = current; await p.reload(); old.resolve({ display_name: '旧用户隐私', version: 1 }); await pending
    assert.equal(p.data.me.user_id, 'new-user'); assert.notEqual(p.data.nickname, '旧用户隐私')
    const logoutWait = deferred(); env.f.api.post = () => logoutWait.promise
    const exiting = p.logout(); env.change({ userId: 'third-user' }); logoutWait.resolve(); await exiting
    assert.equal(env.current().userId, 'third-user'); assert(!env.calls.includes('session.logout')); assert.equal(env.routes.length, 0)
  }
  {
    const env = setup(), p = page('login', env.f, env.wx), read = []
    env.f.api.get = async (url, options) => {
      read.push({ url, options }); assert.equal(options.company, false)
      if (url.startsWith('/me/companies')) return url.includes('cursor=next') ? { items: [{ organization_id: 'company-51', name: '第五十一家公司' }], has_more: false } : { items: Array.from({ length: 50 }, (_, i) => ({ organization_id: 'company-' + i, name: '公司' + i })), has_more: true, next_cursor: 'next' }
      return { items: [{ request_id: 'request', organization_id: 'company-51', status: 'PENDING', version: 3 }], has_more: false }
    }
    await p.reload(); assert.equal(p.data.companies.length, 51); assert.equal(p.data.applications[0].companyName, '第五十一家公司'); assert(read.some(x => x.url === '/me/companies?cursor=next'))
    let submitted = []; env.f.api.post = async (url, body) => { submitted.push({ url, body }); return {} }; env.f.api.get = async () => ({ member: { permissions: [] } })
    await p.select(click('company-51')); assert.equal(submitted[0].body.organization_id, 'company-51'); assert.equal(env.current().organizationId, 'company-51'); assert.deepEqual(env.routes, ['/pages/home/index'])
    p.data.applications = [{ request_id: 'request', status: 'PENDING', version: 3 }]; await p.withdraw(click('missing')); assert.equal(submitted.length, 1)
  }
  {
    const env = setup(), p = page('login', env.f, env.wx), first = deferred(); let switches = 0
    p.data.companies = [{ organization_id: 'A', name: 'A公司' }, { organization_id: 'B', name: 'B公司' }]
    env.f.api.post = async () => { switches++; return first.promise }
    const pending = p.select(click('A')); await p.select(click('B')); assert.equal(switches, 1, 'in-flight company buttons share a lock')
    env.change({ organizationId: 'B', company: { organization_id: 'B', name: 'B公司' } }); first.resolve({ access_token: 'old-a' }); await pending
    assert.equal(env.current().organizationId, 'B'); assert.equal(env.routes.length, 0, 'late A context never selects A or routes over B')
  }
  {
    const env = setup(), p = page('login', env.f, env.wx), first = deferred()
    p.data.companies = [{ organization_id: 'A', name: 'A公司' }]; env.f.api.post = () => first.promise
    const pending = p.select(click('A')); p.onHide(); await p.onShow(); first.resolve({ access_token: 'old-a' }); await pending
    assert.equal(env.current().organizationId, '', 'leaving then returning does not revive a previous company selection')
    assert.equal(p.data.loading, false); assert.equal(env.routes.length, 0)
  }
  {
    const env = setup(), p = page('login', env.f, env.wx), bootstrap = deferred()
    p.data.companies = [{ organization_id: 'A', name: 'A公司' }]; env.f.api.post = async () => ({ access_token: 'a-token' }); env.f.api.get = () => bootstrap.promise
    const pending = p.select(click('A')); await flush(); env.change({ organizationId: 'B' }); bootstrap.resolve({ marker: 'A私有资料' }); await pending
    assert(!env.stored.has('B:bootstrap'), 'late company A bootstrap cannot enter company B cache')
    assert.equal(env.routes.length, 0)
  }
  {
    const env = setup(), p = page('login', env.f, env.wx), bootstrap = deferred()
    p.data.companies = [{ organization_id: 'A', name: 'A公司' }]; env.f.api.post = async () => ({ access_token: 'a-token' }); env.f.api.get = async url => url === '/bootstrap' ? bootstrap.promise : { items: [] }
    const pending = p.select(click('A')); await flush(); p.onHide(); await p.onShow(); bootstrap.resolve({ marker: '离页前的bootstrap' }); await pending
    assert.equal(env.routes.length, 0, 'hidden then shown old bootstrap cannot redirect the user')
    assert(!env.stored.has('A:bootstrap'))
  }
  {
    const env = setup(), p = page('login', env.f, env.wx), first = deferred(), original = env.f.api.get
    env.f.api.get = async url => url === '/me/companies' ? first.promise : original(url)
    const pending = p.reload(); env.change({ userId: 'other' }); env.f.api.get = async () => ({ items: [{ organization_id: 'new', name: '新用户公司' }], has_more: false }); await p.reload(); first.resolve({ items: [{ organization_id: 'old', name: '旧用户公司' }] }); await pending
    assert.equal(p.data.companies[0].organization_id, 'new')
    const searchWait = deferred(); env.f.api.get = async () => searchWait.promise; p.input(input('query', '旧名称')); const searching = p.search(); p.input(input('query', '新名称')); searchWait.resolve({ items: [{ organization_id: 'old' }] }); await searching
    assert.equal(p.data.results.length, 0); assert.equal(p.data.searched, false); assert.equal(p.data.loading, false)
    let writes = 0; env.f.api.post = async () => { writes++; return {} }; await p.apply(click('not-in-results')); assert.equal(writes, 0)
  }
  {
    const env = setup([]), p = page('knowledge', env.f, env.wx)
    await p.reload(); assert.equal(env.calls.length, 0); assert.equal(p.data.denied, true)
    const yes = setup(['iot.knowledge.read']), q = page('knowledge', yes.f, yes.wx), old = deferred()
    yes.f.api.get = async () => old.promise; const pending = q.reload(); yes.change({ organizationId: 'B' }); yes.f.api.get = async () => ({ items: [{ id: 'protein', title: '蛋白质', facts: ['事实甲'], version: 'v2', source_details: [{ id: 'source', title: '原始资料', kind: '国家标准' }] }] }); await q.reload(); old.resolve({ items: [{ id: 'old', title: '旧公司知识' }] }); await pending
    assert.equal(q.data.items[0].id, 'protein'); assert.equal(q.data.items[0].source_details[0].title, '原始资料'); assert.equal(q.data.loading, false)
    assert.equal(q.data.sourceExpanded.protein, undefined)
    q.toggleSources(click('foreign')); assert.equal(q.data.sourceExpanded.foreign, undefined)
    q.toggleSources(click('protein')); assert.equal(q.data.sourceExpanded.protein, true)
    assert.equal(q.data.items[0].facts[0], '事实甲'); assert.equal(q.data.items[0].source_details[0].title, '原始资料')
    q.toggleSources(click('protein')); assert.equal(q.data.sourceExpanded.protein, false)
    yes.f.api.get = async () => { throw new Error('知识服务暂不可用') }; await q.reload(); assert.equal(q.data.items.length, 0); assert.match(q.data.error, /不可用/)
    assert.equal(Object.keys(q.data.sourceExpanded).length, 0)
    const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/knowledge/index.wxml'), 'utf8'); assert(wxml.includes('wx:key="id"') && wxml.includes('source_details') && !wxml.includes('item.source}}'))
  }
  {
    const app = JSON.parse(fs.readFileSync(path.join(__dirname, '../miniprogram/app.json'), 'utf8')), migrated = app.pages.filter(route => /^pages\/(company|admin)(\/|$)/.test(route) && route !== 'pages/company/species/index')
    assert.equal(migrated.length, 14)
    for (const route of migrated) {
      const routes = [], p = page(route.replace(/^pages\//, '').replace(/\/index$/, ''), {}, { switchTab: x => routes.push(x.url), navigateTo: x => routes.push(x.url) })
      p.home(); p.back(); p.join(); assert.deepEqual(routes, ['/pages/home/index', '/pages/user/index', '/pages/login/index'])
      assert(p.data.title && p.data.description); const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram', route + '.wxml'), 'utf8')
      assert(wxml.includes('{{title}}') && wxml.includes('{{description}}')); if (['pages/company/structure/index','pages/admin/tenant/units/index'].includes(route)) {assert(p.data.description.includes('电脑端物联网后台'));assert(wxml.includes('bindtap="pondRegistry"'))} else assert(wxml.includes('电脑端物联网后台') && wxml.includes('需相应管理权限。'))
      for (const action of ['home', 'back', 'join']) assert(wxml.includes('bindtap="' + action + '"'), route + ' keeps ' + action + ' navigation')
    }
  }
  console.log('PASS: 首页读权限/最近记录/换塘与离页迟到丢弃、个人资料版本/无公司/防重与旧退出、公司完整分页与身份切换/防重/过时搜索、知识来源与权限空态、15个管理迁移页三向返回')
}
run().catch(error => { console.error(error); process.exitCode = 1 })
