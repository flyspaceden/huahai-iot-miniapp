// 真实 Page/API/session，wx.login 与请求回调仅内存模拟；不连接微信或读取凭据。
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const { farm, page, deferred, failure } = require('./production-page-harness')

const primary = () => ({ currentTarget: { dataset: {} } })
const identity = user => ({ scope_kind: 'IDENTITY', organization_id: null, token_type: 'Bearer', user: { user_id: user }, access_token: 'synthetic-identity-token' })
const route = value => value.replace(/^\/api\/iot\/farm\/v1/, '')
const posts = h => h.requests.filter(request => request.method === 'POST')
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }

test('主动刷新读取新批准公司和申请，保留搜索及说明，不自动选公司或重提申请', async () => {
  let approved = false
  const h = anonymous((url, method) => {
    assert.equal(method, 'GET')
    if (url.startsWith('/me/companies')) return { items: approved ? [{ organization_id: 'company-a', name: '公司甲' }] : [] }
    if (url.startsWith('/me/join-requests')) return { items: [{ request_id: 'request-a', organization_id: 'company-a', status: approved ? 'APPROVED' : 'PENDING', version: approved ? 2 : 1 }] }
    return { items: [] }
  })
  h.f.session.login(identity('wechat-refresh-user'))
  const p = page('login', h.f)
  await p.onShow()
  p.input({ currentTarget: { dataset: { field: 'query' } }, detail: { value: '公司甲' } })
  p.input({ currentTarget: { dataset: { field: 'note' } }, detail: { value: '我负责A塘' } })
  approved = true
  await p.reload()
  assert.equal(p.data.companies[0].organization_id, 'company-a')
  assert.equal(p.data.applications[0].status, 'APPROVED')
  assert.equal(p.data.query, '公司甲'); assert.equal(p.data.note, '我负责A塘')
  assert.equal(h.f.session.snapshot().organizationId, '')
  assert.equal(posts(h).length, 0); assert.equal(h.routes.length, 0)
  const markup = fs.readFileSync(require.resolve('../miniprogram/pages/login/index.wxml'), 'utf8')
  assert.match(markup, /<button[^>]*bindtap="reload"[^>]*aria-label="刷新公司和申请"[^>]*>刷新<\/button>/)
})

function anonymous(handler) {
  const h = farm((url, method, body) => handler ? handler(route(url), method, body) : { items: [] })
  h.f.config.localTest = true
  h.f.session.logout()
  return h
}

test('主微信按钮在localTest下仍只换code，快速二次点击不重复，成功只获得IDENTITY', async () => {
  const code = deferred(), exchange = deferred()
  let loginCalls = 0
  const h = anonymous((url, method) => {
    if (method === 'POST') { assert.equal(url, '/auth/wechat'); return exchange.promise }
    if (url.startsWith('/me/companies')) return { items: [{ organization_id: 'available-company', name: '已加入公司' }] }
    return { items: [] }
  })
  const p = page('login', h.f, { login: options => { loginCalls++; code.promise.then(value => options.success({ code: value })) } })
  await p.onShow()
  assert.equal(p.data.localTest, true)
  const first = p.login(primary()); await p.login(primary())
  assert.equal(loginCalls, 1); assert.equal(posts(h).length, 0)
  code.resolve('synthetic-fresh-code-1'); await flush()
  await p.login(primary())
  assert.equal(loginCalls, 1); assert.equal(posts(h).length, 1)
  assert.equal(route(posts(h)[0].path), '/auth/wechat')
  assert.deepEqual(posts(h)[0].body, { code: 'synthetic-fresh-code-1' })
  exchange.resolve(identity('wechat-page-user')); await first
  assert.equal(h.f.session.snapshot().userId, 'wechat-page-user')
  assert.equal(h.f.session.snapshot().organizationId, '')
  assert.equal(p.data.session.organizationId, '')
  assert.equal(p.data.companies[0].organization_id, 'available-company')
  assert.equal(Object.keys(h.f.permissions()).length, 0)
  assert.equal(posts(h).length, 1); assert.equal(h.routes.length, 0)
  assert.equal(h.f.queue.list().length, 0); assert.equal(p.data.loading, false)
  const markup = fs.readFileSync(require.resolve('../miniprogram/pages/login/index.wxml'), 'utf8')
  const button = markup.match(/<button\b[^>]*class="[^"]*\bprimary\b[^\"]*\blogin-primary\b[^\"]*"[^>]*>/)[0]
  assert(button.includes('bindtap="login"')); assert(!button.includes('data-profile='))
})

test('微信code已使用401不自动重试或降级，用户再次点击重新取code后成功且不写队列', async () => {
  let loginCalls = 0, exchanges = 0
  const h = anonymous((url, method) => {
    if (method !== 'POST') return { items: [] }
    assert.equal(url, '/auth/wechat')
    if (++exchanges === 1) throw failure('AUTH_REQUIRED', 401)
    return identity('wechat-retried-user')
  })
  const p = page('login', h.f, { login: options => options.success({ code: 'synthetic-code-' + (++loginCalls) }) })
  await p.onShow(); await p.login(primary()); await flush()
  assert(p.data.error); assert.equal(p.data.loading, false)
  assert.equal(loginCalls, 1); assert.equal(exchanges, 1)
  assert.equal(h.f.session.snapshot().userId, '')
  assert.equal(h.f.queue.list().length, 0)
  await p.login(primary())
  assert.equal(loginCalls, 2); assert.equal(exchanges, 2)
  assert.deepEqual(posts(h).map(request => request.body), [{ code: 'synthetic-code-1' }, { code: 'synthetic-code-2' }])
  assert(posts(h).every(request => route(request.path) === '/auth/wechat'))
  assert.equal(h.f.session.snapshot().userId, 'wechat-retried-user')
  assert.equal(h.f.session.snapshot().organizationId, '')
  assert.equal(h.f.queue.list().length, 0); assert.equal(p.data.error, '')
})

test('wx.login失败报错且不发认证HTTP/本地兜底，不删除既有原件和持久命令', async () => {
  const h = farm(() => { throw new Error('wx.login失败不应有HTTP请求') })
  h.f.config.localTest = true
  const original = h.f.queue.add({ kind: 'photo', path: '/photos', payload: { category_code: 'NORMAL' }, files: [{ local_path: '/saved/synthetic-original.jpg', client_asset_id: 'saved-original', mime: 'image/jpeg' }] })
  h.f.session.save('draft:wechat-test', { note: '保留现场草稿' })
  const queueKey = h.f.session.key('queue:v1'), draftKey = h.f.session.key('draft:wechat-test')
  const queue = structuredClone(h.stored.get(queueKey)), draft = structuredClone(h.stored.get(draftKey))
  h.f.session.logout()
  const p = page('login', h.f, { login: options => options.fail({ errMsg: 'login:fail synthetic-unavailable' }) })
  await p.onShow(); await p.login(primary())
  assert(p.data.error); assert.equal(p.data.loading, false)
  assert.equal(h.requests.length, 0)
  assert.equal(h.f.session.snapshot().userId, '')
  assert.deepEqual(h.stored.get(queueKey), queue)
  assert.deepEqual(h.stored.get(draftKey), draft)
  assert.equal(queue[0].id, original.id)
  assert.equal(queue[0].files[0].local_path, '/saved/synthetic-original.jpg')
})

test('页面隐藏或scope更新后迟到code不发认证，旧认证回包不能覆盖新会话', async () => {
  for (const state of ['hidden-code', 'new-scope-code', 'new-scope-response']) {
    const code = deferred(), exchange = deferred()
    const h = anonymous((url, method) => method === 'POST' && url === '/auth/wechat' ? exchange.promise : { items: [] })
    const p = page('login', h.f, { login: options => code.promise.then(value => options.success({ code: value })) })
    await p.onShow()
    const pending = p.login(primary())
    if (state === 'new-scope-response') {
      code.resolve('synthetic-old-code'); await flush()
      assert.equal(posts(h).length, 1)
    }
    if (state === 'hidden-code') p.onHide()
    else {
      h.f.session.login(identity('replacement-user'))
      h.f.session.select({}, { organization_id: 'replacement-company', name: '新公司' })
      await p.reload()
    }
    if (state === 'new-scope-response') exchange.resolve(identity('stale-user'))
    else code.resolve('synthetic-late-code')
    await pending
    if (state === 'hidden-code') {
      assert.equal(posts(h).length, 0)
      assert.equal(h.f.session.snapshot().userId, '')
    } else {
      assert.equal(posts(h).length, state === 'new-scope-code' ? 0 : 1)
      assert.equal(h.f.session.snapshot().userId, 'replacement-user')
      assert.equal(h.f.session.snapshot().organizationId, 'replacement-company')
      assert.equal(p.data.session.userId, 'replacement-user')
    }
    assert.equal(p.data.error, ''); assert.equal(p.data.loading, false)
    assert(!h.requests.some(request => route(request.path).startsWith('/auth/local-session')))
    assert.equal(h.f.queue.list().length, 0)
  }
})


test('登录失败的重试重新发起原身份登录，微信重试获取新code', async () => {
  for (const profile of ['', 'reviewer']) {
    let attempts = 0, codes = 0
    const h = anonymous((url, method) => {
      if (method !== 'POST') return { items: [] }
      if (++attempts === 1) throw failure('SERVICE_UNAVAILABLE', 503)
      return identity('retry-user')
    })
    const p = page('login', h.f, { login: options => options.success({ code: 'new-code-' + (++codes) }) })
    await p.onShow()
    await p.login({ currentTarget: { dataset: { profile } } })
    assert(p.data.error); assert.equal(attempts, 1)
    await p.retry()
    assert.equal(attempts, 2); assert.equal(h.f.session.snapshot().userId, 'retry-user')
    assert.deepEqual(posts(h).map(request => route(request.path)), Array(2).fill(profile ? '/auth/local-session' : '/auth/wechat'))
    if (!profile) assert.deepEqual(posts(h).map(request => request.body.code), ['new-code-1', 'new-code-2'])
  }
})
