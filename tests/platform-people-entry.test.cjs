// 平台“人员”入口：选公司后进入该公司，打开新人员管理名单（旧的人员与权限页已删除）。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const fs = require('node:fs'), path = require('node:path')

function load() {
  const entered = [], navs = []
  const scope = { authMode: 'IAM_COOKIE', userId: 'admin1', adminUserId: 'admin1', organizationId: '', generation: 1 }
  const farm = {
    config: {}, uuid: () => 'cmd-1', displayError: e => e.message, refreshPlatform: async () => true,
    enterPlatformCompany: async company => { entered.push(company.organization_id) },
    session: { publicSnapshot: () => ({ ...scope }) },
    adminAuth: { requestAdmin: async () => ({}), requestAdminPage: async () => ({ items: [], has_more: false }) },
  }
  let definition
  global.Page = def => { definition = def }
  global.wx = { showModal: o => o.success({ confirm: true }), reLaunch: o => navs.push(o.url), showToast() {}, getStorageSync() {}, setStorageSync() {}, removeStorageSync() {} }
  const original = Module._load
  Module._load = function (request, parent, ...rest) { if (request === '../../services/farm' || request === '../services/farm') return farm; return original.call(this, request, parent, ...rest) }
  const root = path.resolve(__dirname, '../miniprogram/platform')
  try { for (const f of ['shared.js', 'companies/index.js']) delete require.cache[path.join(root, f)]; require(path.join(root, 'companies/index.js')) } finally { Module._load = original }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) }
  page.setData = function (patch) { for (const [key, value] of Object.entries(patch)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let at = this.data; for (const part of parts.slice(0, -1)) at = at[part]; at[parts.at(-1)] = value } }
  page.ctx = { active: () => true, set: v => page.setData(v), admin: async () => ({ items: [{ organization_id: 'org1', name: '海湾水产', status: 'ACTIVE', version: 1 }], has_more: false }) }
  return { page, entered, navs }
}

test('平台首页“人员”入口先选公司；选中后进入公司并打开新人员名单', async () => {
  const home = fs.readFileSync(path.join(__dirname, '../miniprogram/platform/home/index.js'), 'utf8')
  assert.match(home, /title:'人员',url:'\/platform\/companies\/index\?next=people'/)
  const { page, entered, navs } = load()
  page.onLoad({ next: 'people' })
  await page.companies.load()
  await page.open({ currentTarget: { dataset: { id: 'org1' } } })
  assert.deepEqual(entered, ['org1'])
  assert.deepEqual(navs, ['/people/list/index'])
})

test('旧的人员与权限页已删除，不再注册', () => {
  const app = fs.readFileSync(path.join(__dirname, '../miniprogram/app.json'), 'utf8')
  assert.doesNotMatch(app, /"(people|person)\/index"\s*,\s*"(person|devices)\/index"/)
  assert.ok(!fs.existsSync(path.join(__dirname, '../miniprogram/platform/people')))
  assert.ok(!fs.existsSync(path.join(__dirname, '../miniprogram/platform/person')))
})
