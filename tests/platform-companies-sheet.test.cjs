// 全部公司管理：行内“进入”一步进入（不弹确认框）；点公司名立刻弹出底部卡片；搜索走服务端全部公司。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const fs = require('node:fs'), path = require('node:path')

function load() {
  const entered = [], navs = [], calls = [], modals = []
  const scope = { authMode: 'IAM_COOKIE', userId: 'admin1', adminUserId: 'admin1', organizationId: '', generation: 1 }
  let resolveDetail
  const farm = {
    config: {}, uuid: () => 'cmd-1', displayError: e => e.message, refreshPlatform: async () => true,
    enterPlatformCompany: async company => { entered.push(company.organization_id) },
    session: { publicSnapshot: () => ({ ...scope }) },
    adminAuth: { requestAdmin: async () => ({}), requestAdminPage: async () => ({ items: [], has_more: false }) },
  }
  let definition
  global.Page = def => { definition = def }
  global.wx = { showModal: o => { modals.push(o); o.success({ confirm: true }) }, reLaunch: o => navs.push(o.url), showToast() {}, getStorageSync() {}, setStorageSync() {}, removeStorageSync() {} }
  const original = Module._load
  Module._load = function (request, parent, ...rest) { if (request === '../../services/farm' || request === '../services/farm') return farm; return original.call(this, request, parent, ...rest) }
  const root = path.resolve(__dirname, '../miniprogram/platform')
  try { for (const f of ['shared.js', 'companies/index.js']) delete require.cache[path.join(root, f)]; require(path.join(root, 'companies/index.js')) } finally { Module._load = original }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) }
  page.setData = function (patch) { for (const [key, value] of Object.entries(patch)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let at = this.data; for (const part of parts.slice(0, -1)) at = at[part]; at[parts.at(-1)] = value } }
  page.ctx = {
    active: () => true, set: v => page.setData(v),
    admin: p => { calls.push(p); if (p.startsWith('/organizations?')) return Promise.resolve({ items: p.includes('&q=') ? [{ organization_id: 'org2', name: '东港水产', status: 'ACTIVE', version: 1 }] : [{ organization_id: 'org1', name: '海湾水产', status: 'ACTIVE', version: 3 }], has_more: false, next_cursor: null }); return new Promise(r => { resolveDetail = () => r({ organization_id: 'org1', name: '海湾水产', status: 'ACTIVE', version: 3, credit_subject_ref: '' }) }) },
    adminPage: () => { throw new Error('摘要查询不能走 adminPage（它要求数组和响应头游标）') },
  }
  page.setData({ authorized: true })
  return { page, entered, navs, calls, modals, detail: () => resolveDetail() }
}

test('行内“进入”直接进入公司首页，不弹确认框', async () => {
  const { page, entered, navs, modals } = load()
  page.onLoad({}); await page.companies.load()
  await page.quickEnter({ currentTarget: { dataset: { id: 'org1' } } })
  assert.deepEqual(entered, ['org1'])
  assert.deepEqual(navs, ['/pages/home/index'])
  assert.equal(modals.length, 0)
})

test('点公司名：卡片立刻弹出并显示读取中，读完填入详情', async () => {
  const { page, detail } = load()
  page.onLoad({}); await page.companies.load()
  const opening = page.open({ currentTarget: { dataset: { id: 'org1' } } })
  assert.equal(page.data.editor, true)
  assert.equal(page.data.loading, true)
  assert.equal(page.data.name, '海湾水产')
  detail(); await opening
  assert.equal(page.data.detail.version, 3)
  assert.equal(page.data.loading, false)
})

test('搜索在服务端全部公司里找（带 q 和 management_summary）', async () => {
  const { page, calls } = load()
  page.onLoad({})
  await page.changeList({ currentTarget: { dataset: { list: 'companies' } }, detail: { type: 'search', value: '东港' } })
  const listCall = calls.find(c => c.startsWith('/organizations?'))
  assert.match(listCall, /management_summary=true/)
  assert.match(listCall, /q=%E4%B8%9C%E6%B8%AF/)
  assert.match(listCall, /sort=name/)
  assert.deepEqual(page.data.companies.items.map(c => c.name), ['东港水产'])
})

test('卡片固定在屏幕底部；首页点公司名时平台超管直达全部公司列表', () => {
  const css = fs.readFileSync(path.join(__dirname, '../miniprogram/platform/companies/index.wxss'), 'utf8')
  assert.match(css, /\.sheet\{position:fixed;[^}]*bottom:0/)
  const home = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/home/index.js'), 'utf8')
  assert.match(home, /switchCompany\(\)[^\n]*'\/platform\/companies\/index' : '\/pages\/login\/index'/)
})
