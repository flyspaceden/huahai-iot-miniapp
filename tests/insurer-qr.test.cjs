// 保险人员扫码登录大屏：“我的”页扫码进确认页；确认页按保险身份改文字和去向。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const root = path.join(__dirname, '../miniprogram')
const query = v => '?' + Object.entries(v).map(([k, x]) => k + '=' + encodeURIComponent(x)).join('&')

function load(file, f, wx, pages) {
  let page
  const filename = path.join(root, file)
  const shared = { f, define: initial => ({ data: { loading: false, error: '', ...initial }, onShow() {} }) }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: v => { page = v }, wx, console, getCurrentPages: () => pages,
    require: name => name.endsWith('/farm') ? f : name === '../shared' ? shared : require(path.resolve(path.dirname(filename), name)),
  })
  page.data = structuredClone(page.data); page.setData = v => Object.assign(page.data, v)
  return page
}

function mePage(scanned) {
  const calls = []
  const f = { query, session: { snapshot: () => ({ userId: 'u1', insurer: { insurer_id: 'i1' } }) } }
  const wx = { scanCode: o => o.success(scanned), navigateTo: o => calls.push('nav:' + o.url), showToast: o => calls.push('toast:' + o.title), showModal() {} }
  return { p: load('insurer/me/index.js', f, wx, []), calls }
}

test('我的页扫码后进确认页', async () => {
  const { p, calls } = mePage({ result: 'HUAHAI-LOGIN:AB12CD34' })
  await p.scanLogin()
  assert.equal(calls.length, 1)
  assert.ok(calls[0].startsWith('nav:/pages/qrLogin/index?code='), calls[0])
  assert.ok(calls[0].endsWith('AB12CD34'))
})

test('扫到别的码时提示', async () => {
  const { p, calls } = mePage({ result: 'https://example.com' })
  await p.scanLogin()
  assert.equal(p.data.notice, '这不是大屏的登录码')
  assert.ok(!calls.some(c => c.startsWith('nav:')))
})

function qrPage({ insurer, pages = 2 }) {
  const calls = []
  const f = {
    displayError: e => e.message,
    session: { authReady: () => true, snapshot: () => ({ userId: 'u1', insurer: insurer ? { insurer_id: 'i1' } : null }) },
    api: { post: async p => { calls.push(p); return p.endsWith('/scan') ? { display_name: '示例成员甲' } : {} } },
  }
  const wx = { navigateBack: () => calls.push('back'), reLaunch: o => calls.push('relaunch:' + o.url), switchTab: o => calls.push('tab:' + o.url), navigateTo: o => calls.push('nav:' + o.url) }
  return { p: load('pages/qrLogin/index.js', f, wx, new Array(pages).fill({})), calls }
}

test('保险人员确认后回我的页', async () => {
  const { p, calls } = qrPage({ insurer: true })
  p.onLoad({ code: 'AB12CD34' }); await p.onShow()
  assert.equal(p.data.insurer, true)
  await p.confirm()
  assert.ok(calls.includes('/me/qr-login/AB12CD34/confirm'))
  assert.ok(calls.includes('back'))
  assert.ok(!calls.includes('relaunch:/pages/home/index'))
  // 没有上一页时直接回“我的”页
  const lone = qrPage({ insurer: true, pages: 1 })
  lone.p.onLoad({ code: 'AB12CD34' }); await lone.p.onShow(); await lone.p.cancel()
  assert.ok(lone.calls.includes('relaunch:/insurer/me/index'))
  // 养殖公司的人保持原来的：确认后停在“已登录”，取消回原去向
  const farm = qrPage({ insurer: false, pages: 1 })
  farm.p.onLoad({ code: 'AB12CD34' }); await farm.p.onShow()
  assert.equal(farm.p.data.insurer, false)
  await farm.p.confirm()
  assert.equal(farm.p.data.state, 'done'); assert.ok(!farm.calls.includes('back'))
  farm.p.leave(); assert.ok(farm.calls.includes('tab:/pages/user/index'))
})
