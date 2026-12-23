// 平台开通公司：三项表单，调用 /organizations/open，带幂等键。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')

function load(failFirst = false) {
  const calls = [], toasts = [], store = {}
  const scope = { authMode: 'IAM_COOKIE', userId: 'admin1', adminUserId: 'admin1', organizationId: '', generation: 1 }
  const farm = {
    config: {}, uuid: () => 'cmd-1', displayError: e => e.message, requirePlatform: async () => true, refreshPlatform: async () => true,
    session: { publicSnapshot: () => ({ ...scope }) },
    adminAuth: {
      requestAdmin: async (p, o) => { calls.push([p, o]); if (failFirst && calls.filter(c => c[0] === '/organizations/open').length === 1) throw Object.assign(new Error('网络中断'), { status: 0, reason_code: 'NETWORK' }); return { organization_id: 'org1', name: '海湾水产', status: 'ACTIVE', version: 1, super_admin: { user_id: 'u9', display_name: '李四', phone_masked: '139****0001', reused: false } } },
      requestAdminPage: async p => { calls.push([p]); return { items: [], has_more: false } },
    },
  }
  let definition
  global.Page = def => { definition = def }
  global.wx = { showModal: o => o.success({ confirm: true }), showToast: o => toasts.push(o), getStorageSync: k => store[k], setStorageSync: (k, v) => { store[k] = v }, removeStorageSync: k => { delete store[k] } }
  const original = Module._load
  Module._load = function (request, parent, ...rest) { if (request === '../../services/farm' || request === '../services/farm') return farm; return original.call(this, request, parent, ...rest) }
  const shared = path.resolve(__dirname, '../miniprogram/platform/shared.js'), target = path.resolve(__dirname, '../miniprogram/platform/companies/index.js')
  try { delete require.cache[shared]; delete require.cache[target]; require(target) } finally { Module._load = original }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) }
  page.setData = function (patch) { for (const [key, value] of Object.entries(patch)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let at = this.data; for (const part of parts.slice(0, -1)) at = at[part]; at[parts.at(-1)] = value } }
  page.ctx = { active: () => true, set: v => page.setData(v), admin: (p, o) => p.startsWith('/organizations?') ? farm.adminAuth.requestAdminPage(p, o) : farm.adminAuth.requestAdmin(p, o), adminPage: (p, o) => farm.adminAuth.requestAdminPage(p, o) }
  page.onLoad({})
  return { page, calls, toasts, farm }
}
const fill = (page, name, adminName, adminPhone) => { page.create(); Object.assign(page.data, { name, adminName, adminPhone }) }

test('open company posts three fields with idempotency key', async () => {
  const { page, calls } = load()
  fill(page, '海湾水产', '李四', '13900000001')
  await page.save()
  const post = calls.find(c => c[0] === '/organizations/open')
  assert.ok(post)
  assert.equal(post[1].method, 'POST')
  assert.deepEqual(post[1].data, { name: '海湾水产', super_admin_name: '李四', super_admin_phone: '13900000001' })
  assert.equal(post[1].idempotencyKey, 'cmd-1')
})

test('shows done notice and reloads list', async () => {
  const { page, calls } = load()
  fill(page, '海湾水产', '李四', '13900000001')
  await page.save()
  assert.equal(page.data.notice, '海湾水产已开通')
  assert.equal(page.data.editor, false)
  assert.ok(calls.some(c => c[0].startsWith('/organizations?')))
})

test('invalid phone or empty fields are rejected inline without request', async () => {
  const { page, calls } = load()
  fill(page, '海湾水产', '李四', '1234')
  await page.save()
  assert.match(page.data.error, /11 位手机号/)
  fill(page, '海湾水产', '', '13900000001')
  await page.save()
  assert.match(page.data.error, /姓名/)
  assert.equal(calls.filter(c => c[0] === '/organizations/open').length, 0)
})

test('uncertain failure then 核对原操作 reuses the same idempotency key', async () => {
  const { page, calls } = load(true)
  fill(page, '海湾水产', '李四', '13900000001')
  await page.save()
  assert.equal(page.data.unknown, true)
  await page.retryOriginal()
  const posts = calls.filter(c => c[0] === '/organizations/open')
  assert.equal(posts.length, 2)
  assert.equal(posts[0][1].idempotencyKey, 'cmd-1')
  assert.equal(posts[1][1].idempotencyKey, 'cmd-1')
  assert.equal(JSON.stringify(posts[0][1].data), JSON.stringify(posts[1][1].data))
  assert.equal(page.data.notice, '海湾水产已开通')
})

test('提交后切出去再回来：表单收起、说清楚办成没有，不会再开一家', async () => {
  const flush = () => new Promise(done => setImmediate(done))
  for (const backFirst of [false, true]) {
    const { page, calls, farm } = load(), send = farm.adminAuth.requestAdmin
    let release
    farm.adminAuth.requestAdmin = async (path, options) => { const result = await send(path, options); if (path === '/organizations/open') await new Promise(done => { release = done }); return result }
    await page.onShow()
    fill(page, '海湾水产', '李四', '13900000001')
    const saving = page.save(); await flush()
    page.onHide()
    if (backFirst) {
      // 人先回来，还没办完：表单不在了，说明有一项待核对
      await page.onShow()
      assert.deepEqual([page.data.editor, page.data.name, page.data.unknown, page.data.pendingLabel], [false, '', true, '开通公司：海湾水产'])
      release(); await saving; await flush()
    } else { release(); await saving; await page.onShow() }
    assert.deepEqual([page.data.editor, page.data.name, page.data.adminPhone, page.data.unknown, page.data.busy], [false, '', '', false, false])
    assert.equal(page.data.notice, '开通公司：海湾水产，已办好。')
    await page.save()
    assert.equal(calls.filter(c => c[0] === '/organizations/open').length, 1)
    // 说过一次就不再说；之后离开再回来照旧停在原处
    page.onHide(); await page.onShow(); assert.equal(page.data.notice, '')
  }
})
