// 认领手机号后回到登录页：只有一家公司时直接进入，多家则停在列表。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')

function fixture(companies) {
  let page
  const calls = [], routes = []
  const scope = { authMode: 'WECHAT_BEARER', userId: 'u1', organizationId: '', generation: 1 }
  const f = {
    config: {}, displayLabels: {}, displayError: e => e.message, takeLoginNotice: () => '', error: (p, e) => p.setData({ error: e.message }), sessionExpired: () => false,
    query: v => '?' + Object.entries(v).map(([k, x]) => k + '=' + x).join('&'), route: url => routes.push(url),
    session: {
      snapshot: () => ({ ...scope }), publicSnapshot: () => ({ ...scope }), matches: () => true, loadJoinDraft: () => ({}), saveJoinDraft() {},
      clearCompany() {}, select(result, company) { calls.push(['select', company.organization_id]) }, save() {},
    },
    api: {
      get: async p => { calls.push(['get', p]); if (p.startsWith('/me/companies')) return { items: companies, has_more: false }; if (p.startsWith('/me/join-requests')) return { items: [], has_more: false }; return {} },
      post: async (p, body) => { calls.push(['post', p, body]); return { token: 't' } },
    },
  }
  const filename = path.join(__dirname, '../miniprogram/pages/login/index.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: v => { page = v }, wx: { showToast() {} }, setTimeout, clearTimeout, console, require: name => name.endsWith('/farm') ? f : require(path.resolve(path.dirname(filename), name)) })
  page.data = structuredClone(page.data); page.setData = v => Object.assign(page.data, v); page.hidden = false
  page.search = async () => {}
  return { page, calls, routes }
}
const co = id => ({ organization_id: id, name: id, status: 'ACTIVE' })

test('from=bind with exactly one company enters it', async () => {
  const { page, calls, routes } = fixture([co('a')])
  page.onLoad({ from: 'bind' })
  await page.reload()
  assert.equal(JSON.stringify(calls.filter(c => c[0] === 'post')), JSON.stringify([['post', '/auth/company-context', { organization_id: 'a' }]]))
  assert.equal(JSON.stringify(routes), JSON.stringify(['/pages/home/index']))
})

test('from=bind with two companies stays on list', async () => {
  const { page, calls, routes } = fixture([co('a'), co('b')])
  page.onLoad({ from: 'bind' })
  await page.reload()
  assert.equal(calls.filter(c => c[0] === 'post').length, 0)
  assert.deepEqual(routes, [])
})

test('without from=bind a single company is not entered automatically', async () => {
  const { page, routes } = fixture([co('a')])
  page.onLoad({})
  await page.reload()
  assert.deepEqual(routes, [])
})

test('auto-enter happens only once per arrival', async () => {
  const { page, routes } = fixture([co('a')])
  page.onLoad({ from: 'bind' })
  await page.reload(); await page.reload()
  assert.equal(routes.length, 1)
})
