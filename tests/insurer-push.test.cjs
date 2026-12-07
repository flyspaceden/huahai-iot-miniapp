// 保险人员的预警提醒：“我的”页的提醒设置；提醒点开进保险预警详情（没登录时登录后回到那条预警）。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const root = path.join(__dirname, '../miniprogram')
const query = v => '?' + Object.entries(v).filter(([, x]) => x !== '' && x !== undefined).map(([k, x]) => k + '=' + encodeURIComponent(x)).join('&')
const { channelsView } = require(path.join(root, 'insurer/me/view.js'))

// 在 vm 里跑小程序文件：services/farm 换成假的 f；insurer/shared.js 用真文件（里面的 farm 同样换成假的）。
function run(file, f, wx, extra = {}) {
  const filename = path.join(root, file)
  let page
  const module = { exports: {} }
  const req = name => {
    if (name.endsWith('/farm')) return f
    if (name === '../shared' || name === '../../shared') return run('insurer/shared.js', f, wx, extra).exports
    if (name.endsWith('/qr-login') && file.startsWith('pages/login')) return { takePending: () => '', parseScanned: () => '' }
    return require(path.resolve(path.dirname(filename), name))
  }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: v => { page = v }, wx, console, setTimeout, clearTimeout, module, exports: module.exports, require: req, getCurrentPages: () => extra.pages || [], ...extra.globals })
  if (page) { page.data = structuredClone(page.data); page.setData = v => { for (const [k, x] of Object.entries(v)) { const keys = k.split('.'); let o = page.data; while (keys.length > 1) o = o[keys.shift()]; o[keys[0]] = x } } }
  return { page, exports: module.exports }
}

const CHANNELS = { alert_push: true, oa: { available: true, bound: false, subscribed: false, bound_at: null }, miniapp: { available: true, template_ids: ['t1', 't2'], remaining: 3 } }

function mePage({ channels = CHANNELS, patch, bindToken, subscribe, beforeResult } = {}) {
  const calls = []
  const f = {
    query, uuid: () => 'cmd-' + calls.length, config: { apiBaseUrl: 'https://iot.example.com/api/iot/farm/v1' }, displayError: e => e.message,
    session: { snapshot: () => ({ userId: 'u1', generation: 1, insurer: { insurer_id: 'i1' } }) },
    api: {
      get: async p => { calls.push(['get', p]); return p === '/insurer/me' ? { display_name: '示例成员甲', insurer: { name: '保险甲' } } : structuredClone(channels) },
      post: async (p, d) => { calls.push(['post', p, d]); if (p.endsWith('/bind-token')) return bindToken; return structuredClone(channels) },
      patch: async (p, d) => { calls.push(['patch', p, d]); if (patch) return patch(d); return { ...structuredClone(channels), alert_push: d.alert_push } },
      request: async (p, o) => { calls.push([o.method, p]); return structuredClone(channels) },
    },
  }
  const wx = {
    hideHomeButton() {}, showToast: o => calls.push(['toast', o.title]), navigateTo: o => calls.push(['nav', o.url]), reLaunch: o => calls.push(['relaunch', o.url]),
    showModal: o => o.success({ confirm: true }), requestSubscribeMessage: o => { if (beforeResult) beforeResult(); o.success(subscribe || { errMsg: 'requestSubscribeMessage:ok', t1: 'accept', t2: 'reject' }) },
  }
  const { page } = run('insurer/me/index.js', f, wx)
  return { p: page, calls }
}

test('channelsView 的三种服务号状态', () => {
  const unbound = channelsView({ ...CHANNELS, oa: { available: true, bound: false } })
  assert.equal(unbound.oa.show, true); assert.equal(unbound.oa.text, '未绑定'); assert.equal(unbound.oa.action, 'bind')
  // 已绑定但没关注：照样能解除绑定（比如绑错了微信），提示文字标成警示色
  const unfollowed = channelsView({ ...CHANNELS, oa: { available: true, bound: true, subscribed: false } })
  assert.ok(unfollowed.oa.text.includes('没有关注')); assert.equal(unfollowed.oa.action, 'unbind'); assert.equal(unfollowed.oa.warn, true)
  const ok = channelsView({ ...CHANNELS, oa: { available: true, bound: true, subscribed: true } })
  assert.equal(ok.oa.text, '已绑定'); assert.equal(ok.oa.action, 'unbind'); assert.equal(ok.oa.warn, false)
  assert.equal(channelsView({ ...CHANNELS, oa: { available: false } }).oa.show, false)
  assert.equal(unbound.pushOn, true)
  assert.equal(unbound.miniapp.show, true); assert.equal(unbound.miniapp.text, '还可以提醒 3 次')
})

test('关提醒失败时开关弹回', async () => {
  const { p, calls } = mePage({ patch: async () => { throw new Error('网络不好') } })
  await p.onShow()
  assert.equal(p.data.view.pushOn, true)
  await p.togglePush({ detail: { value: false } })
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(c => c[0] === 'patch'))), ['patch', '/insurer/me', { alert_push: false }])
  assert.equal(p.data.view.pushOn, true)
  assert.ok(calls.some(c => c[0] === 'toast'))
})

test('去绑定只打开同域名的地址', async () => {
  const bad = mePage({ bindToken: { url: 'https://evil.example.org/oa/bind?t=x' } })
  await bad.p.onShow(); await bad.p.bindOa()
  assert.ok(bad.calls.some(c => c[0] === 'post' && c[1] === '/insurer/me/alert-channels/wechat-oa/bind-token'))
  assert.ok(!bad.calls.some(c => c[0] === 'nav'))
  assert.ok(bad.calls.some(c => c[0] === 'toast' && c[1].includes('绑定地址无效')))
  const good = mePage({ bindToken: { url: 'https://iot.example.com/oa/bind?t=x' } })
  await good.p.onShow(); await good.p.bindOa()
  assert.ok(good.calls.some(c => c[0] === 'nav' && c[1] === '/pages/webview/index?url=' + encodeURIComponent('https://iot.example.com/oa/bind?t=x')))
})

test('增加提醒次数把授权结果报给后端', async () => {
  const { p, calls } = mePage()
  await p.onShow(); await p.addReminders()
  const sent = calls.find(c => c[0] === 'post' && c[1] === '/insurer/me/alert-subscriptions')
  assert.ok(sent, '报给后端')
  assert.equal(sent[2].template_results.t1, 'accept')
  assert.equal(sent[2].template_results.t2, 'reject')
  assert.ok(sent[2].client_command_id)
})

test('授权完成时页面已经离开：结果照样报给后端，只是不更新界面', async () => {
  const fx = mePage({ beforeResult: () => fx.p.onHide() })
  await fx.p.onShow()
  // 界面上放个记号：要是离开后还拿返回值刷新界面，记号会被盖掉
  const before = fx.p.data.view.miniapp.text = '记号'
  fx.calls.length = 0
  await fx.p.addReminders()
  const sent = fx.calls.find(c => c[0] === 'post' && c[1] === '/insurer/me/alert-subscriptions')
  assert.ok(sent, '离开页面也要报给后端')
  assert.equal(sent[2].template_results.t1, 'accept')
  assert.equal(fx.p.data.view.miniapp.text, before)
  assert.ok(!fx.calls.some(c => c[0] === 'toast'))
})

function aiPage(options, insurer) {
  const urls = []
  const f = { query, session: { snapshot: () => ({ userId: 'u1', insurer }) } }
  const { page } = run('pages/aiDetection/index.js', f, { redirectTo: o => urls.push(o.url), reLaunch: o => urls.push(o.url) })
  page.onLoad(options)
  return urls
}

test('提醒点开进保险预警详情', () => {
  assert.deepEqual(aiPage({ insurer: '1', unit_id: 'u1', alert_id: 'a1' }, null), ['/insurer/alerts/detail/index?unit_id=u1&alert_id=a1'])
  assert.deepEqual(aiPage({ insurer: '1', alert_id: 'a1' }, null), ['/insurer/alerts/index'])
  assert.deepEqual(aiPage({ unit_id: 'u1', alert_id: 'a1' }, { insurer_id: 'i1' }), ['/insurer/alerts/detail/index?unit_id=u1&alert_id=a1'])
  const farm = aiPage({ alert_id: 'a1', organization_id: 'o1' }, null)
  assert.equal(farm.length, 1); assert.ok(farm[0].startsWith('/pages/alerts/detail/index'), farm[0])
})

function loginPage(me, options) {
  const urls = []
  let current = { authMode: 'WECHAT_BEARER', userId: 'u1', organizationId: '', generation: 1, insurer: null }
  const f = {
    config: {}, displayLabels: {}, displayError: e => e.message, takeLoginNotice: () => '', error: (p, e) => p.setData({ error: e.message }), sessionExpired: () => false, query, route() {},
    session: { snapshot: () => ({ ...current }), publicSnapshot: () => ({ ...current }), matches: () => true, loadJoinDraft: () => ({}), saveJoinDraft() {}, authReady: () => true, setInsurer(v) { current = { ...current, insurer: v } } },
    api: { get: async p => p === '/me' ? me : p === '/me/phone' ? { binding_required: false } : { items: [], has_more: false } },
  }
  const wx = { showToast() {}, navigateTo: o => urls.push(o.url), reLaunch: o => urls.push(o.url), hideHomeButton() {}, setNavigationBarTitle() {} }
  const holder = {}
  const { page } = run('pages/login/index.js', f, wx, { get pages() { return [holder.page] } })
  holder.page = page; page.hidden = false; page.search = async () => {}
  page.onLoad(options)
  return { page, urls }
}

test('没登录时点开提醒，登录后回到那条预警', async () => {
  const urls = []
  const f = { query, session: { snapshot: () => ({ userId: '', generation: 0, insurer: null }) }, loginRoot: () => urls.push('loginRoot') }
  const { page } = run('insurer/alerts/detail/index.js', f, { reLaunch: o => urls.push(o.url) })
  page.route = 'insurer/alerts/detail/index'; page.options = { unit_id: 'u1', alert_id: 'a1' }
  await page.onShow()
  const next = '/insurer/alerts/detail/index?unit_id=u1&alert_id=a1'
  assert.deepEqual(urls, ['/pages/login/index?insurer_next=' + encodeURIComponent(next)])
  const insurerMe = { user_id: 'u1', insurer: { insurer_id: 'i1', name: '保险甲' } }
  const back = loginPage(insurerMe, { insurer_next: next })
  await back.page.reload()
  assert.deepEqual(back.urls, [next])
  const encoded = loginPage(insurerMe, { insurer_next: encodeURIComponent(next) })
  await encoded.page.reload()
  assert.deepEqual(encoded.urls, [next])
  const other = loginPage(insurerMe, { insurer_next: '/pages/home/index' })
  await other.page.reload()
  assert.deepEqual(other.urls, ['/insurer/home/index'])
  // 养殖公司的人带着保险链接登录：按原流程，不进保险页面
  const farm = loginPage({ user_id: 'u1', insurer: null }, { insurer_next: next })
  await farm.page.reload()
  assert.ok(!farm.urls.some(u => u.startsWith('/insurer/')), farm.urls.join(','))
})
