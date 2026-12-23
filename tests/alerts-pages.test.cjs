// 新版预警三页：列表（进行中 + 历史）、详情（认领 / 处理）、本塘提醒；以及按钮点击时顺带攒提醒次数。
// 只用内存替身，不访问 HTTP、数据库或微信。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '../miniprogram')

function load(route, farm, wxStub = {}) {
  let definition
  global.Page = def => { definition = def }
  global.wx = { showToast() {}, navigateTo() {}, stopPullDownRefresh() {}, setNavigationBarTitle() {}, ...wxStub }
  const target = path.join(ROOT, route + '.js')
  const original = Module._load
  Module._load = function (request, parent, ...rest) {
    if (/\/services\/farm$/.test(request)) return farm
    return original.call(this, request, parent, ...rest)
  }
  try { delete require.cache[target]; require(target) } finally { Module._load = original }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) }
  page.setData = function (patch) {
    for (const [key, value] of Object.entries(patch)) {
      const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.')
      let node = this.data
      for (const part of parts.slice(0, -1)) node = node[part] = Array.isArray(node[part]) ? node[part].slice() : { ...node[part] }
      node[parts[parts.length - 1]] = value
    }
  }
  return page
}

function query(values) { return '?' + Object.keys(values).filter(k => values[k] !== '' && values[k] !== undefined && values[k] !== null).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(values[k])).join('&') }

function farmStub(handler, permissions = { 'iot.alerts.read': true, 'iot.alerts.configure': true }) {
  const calls = [], routes = [], grants = []
  let n = 0
  const respond = async (method, p, data) => { calls.push({ method, path: p, data }); return handler(method, p, data) }
  return {
    calls, routes, grants,
    session: {
      snapshot: () => ({ userId: 'me', organizationId: 'org1', generation: 1 }),
      load: (key, fallback) => key === 'bootstrap' ? { units: [{ unit_id: 'p3', name: '3号塘' }], member: { permissions: Object.keys(permissions) } } : fallback,
      save() {},
    },
    requireCompany: () => true,
    isKoi: () => false, words: () => ({ unit: '塘' }), // 与 farm.js 一致：默认水产公司叫法
    permissions: () => permissions,
    displayError: e => e.message,
    uuid: () => 'cmd-' + (++n),
    query,
    route: url => routes.push(url),
    tab() {},
    api: {
      get: p => respond('GET', p),
      post: (p, data) => respond('POST', p, data),
      request: (p, { method = 'GET', data } = {}) => respond(method, p, data),
    },
    alerts: { collectGrant() { grants.push('grant') } },
  }
}

const row = (id, extra) => ({
  alert_id: id, unit_id: 'p3', unit_name: '3号塘', unit_code: 'A3', station_name: '示例基地', kind: 'WATER',
  metric_code: 41206, metric_name: '溶解氧', unit: 'mg/L', severity: 'CRITICAL', condition: 'ACTIVE', handling: 'NONE',
  display_state: 'OPEN', last_value: '2.8', peak_value: '2.6', threshold_text: '低于 3', opened_at: '2026-11-18T19:29:00+00:00',
  recovered_at: null, duration_minutes: 12, claimed_by_name: null, claimed_at: null, handled_by_name: null, handled_at: null, revision: 3,
  ...extra,
})
const counts = { active: 1, handling: 1, recovered_today: 2 }

// 预警列表接口的替身：按状态给全部，带 offset 就切一页、附总数
const alertsApi = rows => (method, p) => {
  const params = new URLSearchParams(p.split('?')[1]), all = rows[params.get('status')] || [], from = Number(params.get('offset'))
  return { items: all.slice(from, from + Number(params.get('limit'))), counts, total: all.length, next_cursor: null }
}
const shownIds = (page, tab) => page.data.lists[tab].items.map(x => x.alert_id)
const pickTab = (page, tab) => page.switchTab({ detail: { type: 'pick', values: { tab } } })
const many = (n, prefix, extra) => Array.from({ length: n }, (_, i) => row(prefix + i, extra))

test('list splits active and history', async () => {
  const farm = farmStub(alertsApi({
    active: [row('a1')],
    handling: [row('a2', { severity: 'WARNING', handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_name: '李工' })],
    ended: [row('a3', { condition: 'RECOVERED', handling: 'HANDLED', display_state: 'RECOVERED', recovered_at: '2026-11-18T19:10:00+00:00' }), row('a4', { condition: 'RECOVERED', display_state: 'AUTO_RECOVERED', recovered_at: '2026-11-18T19:10:00+00:00' })],
  }))
  const page = load('pages/alerts/index', farm)
  page.onLoad({})
  await page.onShow()
  assert.equal(page.data.tab, 'current')
  assert.deepEqual(shownIds(page, 'current'), ['a1', 'a2'])
  assert.equal(page.data.lists.current.items[0].primaryText, '我来处理')
  assert.equal(page.data.lists.current.items[0].pillText, '严重 · 进行中')
  assert.equal(page.data.lists.current.items[1].pillText, '预警 · 李工处理中')
  assert.deepEqual(page.data.counts, counts)
  assert(!farm.calls.some(c => c.path.includes('status=ended')), '进行中页不读历史')
  assert(!farm.calls.some(c => c.path.includes('sort=')), '进行中默认不传排序：严重的在前')

  await pickTab(page, 'history')
  assert.deepEqual(shownIds(page, 'history'), ['a3', 'a4'])
  assert.deepEqual(page.data.lists.history.items.map(x => x.pillText), ['已恢复', '自动恢复·无人处理'])
  assert(farm.calls.some(c => c.path.includes('status=ended') && c.path.includes('sort=-ended_at')), '已结束的最近结束在前')

  page.open({ currentTarget: { dataset: { id: 'a3' } } })
  assert.equal(farm.routes.pop(), '/pages/alerts/detail/index?alert_id=a3&organization_id=org1')
  assert.equal(farm.grants.length, 0, '纯跳转（打开预警）不弹订阅授权')
})

test('filters go to the server; the three numbers stay for all kinds', async () => {
  const base = alertsApi({ active: [row('a1')], handling: [] })
  const farm = farmStub((method, p) => p.includes('kind=DEVICE') ? { items: [], counts: { active: 0, handling: 0, recovered_today: 0 }, total: 0 } : base(method, p))
  const page = load('pages/alerts/index', farm)
  page.onLoad({}); await page.onShow()
  await page.changeList({ currentTarget: { dataset: { list: 'current' } }, detail: { type: 'pick', values: { kind: 'DEVICE', severity: 'CRITICAL', time: '2026-11-01~2026-11-18' } } })
  assert(farm.calls.some(c => c.path.startsWith('/alerts?status=active&severity=CRITICAL&kind=DEVICE&date_from=2026-11-01&date_to=2026-11-18')), JSON.stringify(farm.calls.at(-2)))
  assert.equal(page.data.lists.current.foot.text, '没有符合条件的预警')
  assert.deepEqual(page.data.counts, counts)
})

test('claim then handle posts measures', async () => {
  let state = row('a1')
  const farm = farmStub((method, p, data) => {
    if (method === 'GET' && p === '/alerts/a1') return { ...state, logs: [], deliveries: [], no_channel_users: ['王师傅'], series: [{ t: '2026-11-18T19:00:00Z', v: '5.6' }, { t: '2026-11-18T19:30:00Z', v: '2.8' }], suggestion: '开增氧机，暂停投喂，30 分钟后复看读数' }
    if (method === 'POST' && p === '/alerts/a1/claim') { state = { ...state, handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_name: '我', revision: 4 }; return { ...state, logs: [{ kind: 'CLAIMED', at: '2026-11-18T19:31:00Z', actor_name: '我', measures: [], note: null }], deliveries: [], no_channel_users: [], series: [], suggestion: '' } }
    if (method === 'POST' && p === '/alerts/a1/handle') { state = { ...state, handling: 'HANDLED', display_state: 'HANDLED', revision: 5 }; return { ...state, logs: [], deliveries: [], no_channel_users: [], series: [], suggestion: '' } }
    throw new Error('unexpected ' + method + ' ' + p)
  })
  const page = load('pages/alerts/detail/index', farm)
  page.onLoad({ alert_id: 'a1', organization_id: 'org1' })
  await page.onShow()
  assert.equal(page.data.alert.display_state, 'OPEN')
  assert.deepEqual(page.data.alert.seriesPoints, [5.6, 2.8])
  assert.deepEqual(page.data.alert.noChannelLines, ['王师傅：没有可用通知方式'])

  await page.claim()
  const claim = farm.calls.find(c => c.path === '/alerts/a1/claim')
  assert.deepEqual(claim.data, { client_command_id: claim.data.client_command_id, revision: 3 })
  assert.equal(page.data.alert.display_state, 'CLAIMED')
  assert.equal(page.data.formOpen, true)

  await page.handle()
  assert.equal(page.data.formError, '请至少选一项处理措施')
  assert(!farm.calls.some(c => c.path === '/alerts/a1/handle'))

  page.toggleMeasure({ currentTarget: { dataset: { code: 'AERATOR_ON' } } })
  page.toggleMeasure({ currentTarget: { dataset: { code: 'STOP_FEED' } } })
  page.noteInput({ detail: { value: ' 开了两台 ' } })
  await page.handle()
  const handle = farm.calls.find(c => c.path === '/alerts/a1/handle')
  assert.deepEqual(handle.data, { client_command_id: handle.data.client_command_id, revision: 4, measures: ['AERATOR_ON', 'STOP_FEED'], note: '开了两台', photo_ids: [], create_work_order: false })
  assert.equal(page.data.alert.display_state, 'HANDLED')
  assert.equal(page.data.formOpen, false)
  assert.equal(farm.grants.length, 2, '认领、处理都顺带攒提醒次数')
})

test('claim conflict shows who took it and reloads', async () => {
  const farm = farmStub((method, p) => {
    if (method === 'GET') return { ...row('a1'), logs: [], deliveries: [], no_channel_users: [], series: [], suggestion: '' }
    throw Object.assign(new Error('已由李工处理'), { status: 409, reason_code: 'ALREADY_CLAIMED' })
  })
  const page = load('pages/alerts/detail/index', farm)
  page.onLoad({ alert_id: 'a1', organization_id: 'org1' })
  await page.onShow()
  await page.claim()
  assert.equal(page.data.actionError, '已由李工处理')
  assert.equal(farm.calls.filter(c => c.method === 'GET' && c.path === '/alerts/a1').length, 2, '冲突后重新读取')
})

test('collectGrant never blocks primary action', async () => {
  const { createAlertCenter } = require('../miniprogram/services/alert-center')
  const session = { snapshot: () => ({ userId: 'me', organizationId: 'org1', generation: 1 }), load: () => ({ member: { permissions: ['iot.alerts.read'] } }), companyReady: () => true }
  const posted = []
  const api = { get: async p => p === '/me/alert-channels' ? { miniapp: { configured: true, remaining: 1 } } : { state: 'AVAILABLE', mode: 'SUBSCRIBE', template_ids: ['tpl'] }, post: async (p, data) => { posted.push({ p, data }); return { saved: true } } }

  // 微信接口直接抛错：collectGrant 不抛出、不等待。
  let asked = 0
  const throwing = createAlertCenter({ requestSubscribeMessage() { asked++; throw new Error('boom') } }, session, api)
  await throwing.prepareGrant()
  const pending = throwing.collectGrant()
  assert.equal(asked, 1, '在点击当下同步请求授权')
  assert.equal(await pending, null)

  // 用户拒绝 / 失败回调：同样静默。
  const failing = createAlertCenter({ requestSubscribeMessage(o) { o.fail({ errMsg: 'requestSubscribeMessage:fail cancel' }) } }, session, api)
  await failing.prepareGrant()
  assert.equal(await failing.collectGrant(), null)
  assert.equal(posted.length, 0)

  // 同意：后台登记一次授权。
  const accepting = createAlertCenter({ requestSubscribeMessage(o) { o.success({ tpl: 'accept' }) } }, session, api)
  await accepting.prepareGrant()
  await accepting.collectGrant()
  assert.equal(posted.length, 1)
  assert.equal(posted[0].p, '/alert-notifications/subscriptions')
  assert.deepEqual(posted[0].data.template_results, { tpl: 'accept' })

  // 还没读到模板编号时不请求授权，也不报错。
  let cold = 0
  const fresh = createAlertCenter({ requestSubscribeMessage() { cold++ } }, session, api)
  assert.equal(await fresh.collectGrant(), null)
  assert.equal(cold, 0)

  // 我的塘：攒次数出错时，喂料单照样打开、拍照照样进行。
  const photos = []
  let attempts = 0
  const farm = {
    tab() {}, requireCompany: () => true, permissions: () => ({}), displayError: e => e.message,
    session: { snapshot: () => ({ userId: 'me', organizationId: 'org1', generation: 1 }), load: (k, d) => d, save() {} },
    queue: { add() {}, synchronize: async () => {}, list: () => [], subscribe: () => () => {} },
    api: { get: async () => ({ items: [{ unit_id: 'u1', name: '1号塘', responsible: true, today: {}, cycle: { cycle_id: 'c1', species: '草鱼', days: 3, stock: null } }] }) },
    capturePhotos: async options => { photos.push(options) },
    alerts: { collectGrant() { attempts++; throw new Error('授权接口异常') } },
  }
  const ponds = load('pages/ponds/index', farm)
  await ponds.onShow()
  ponds.openSheet({ currentTarget: { dataset: { kind: 'FEED', unit: 'u1' } } })
  assert.equal(ponds.data.sheet.kind, 'FEED')
  await ponds.photo({ currentTarget: { dataset: { unit: 'u1' } } })
  assert.equal(photos.length, 1)
  assert.equal(attempts, 1, '只有喂料点击尝试攒次数；拍照不弹授权，免得打断相机')
})

test('pond settings saves items with version', async () => {
  const settings = {
    unit_id: 'p3', version: 7, recipients_version: 123456, recipients_fallback: false,
    items: [
      { metric_code: 41206, name: '溶解氧', unit: 'mg/L', enabled: true, configured: true, warn_low: '4', warn_high: null, crit_low: '3', crit_high: null, sustain_minutes: 5, probe_state: 'OK', last_value: '5.1', last_observed_at: '2026-11-18T19:00:00Z' },
      { metric_code: 41201, name: '水温', unit: '℃', enabled: false, configured: false, warn_low: '15', warn_high: '32', crit_low: '12', crit_high: '34', sustain_minutes: 15, probe_state: 'UNBOUND', last_value: null, last_observed_at: null },
    ],
    recipients: [
      { user_id: 'u-boss', name: '王师傅', source: 'RESPONSIBLE', channels: { miniapp_remaining: 3, oa_bound: false, sms: true } },
      { user_id: 'u-li', name: '李工', source: 'MANUAL', channels: { miniapp_remaining: 0, oa_bound: true, sms: false } },
    ],
    metric_options: [],
  }
  const farm = farmStub((method, p, data) => {
    if (method === 'GET' && p === '/units/p3/alert-items') return settings
    if (p.startsWith('/members?')) { const from = p.includes('cursor=') ? 50 : 0, all = [{ user_id: 'u-li', display_name: '李工' }].concat(Array.from({ length: 60 }, (_, i) => ({ user_id: 'm' + i, display_name: '成员' + i }))); return { items: all.slice(from, from + 50 || undefined), has_more: !from, next_cursor: from ? null : 'c2' } }
    if (method === 'GET' && p === '/me/alert-channels') return { miniapp: { configured: true, available: true, remaining: 4 }, oa: { configured: false, bound: false }, sms: { configured: true, phone_verified: true } }
    if (method === 'PUT' && p === '/units/p3/alert-items') return { ...settings, version: 8 }
    if (method === 'PUT' && p === '/units/p3/alert-recipients') return { ...settings, recipients: settings.recipients.slice(0, 1), recipients_version: 99 }
    throw new Error('unexpected ' + method + ' ' + p)
  })
  const page = load('pages/alerts/pond/index', farm)
  page.onLoad({ unit_id: 'p3' })
  await page.onShow()
  assert.equal(page.data.remainingText, '还能收 4 条提醒')
  assert.equal(page.data.items[1].probeText, '本塘水温探头未绑定')

  page.itemInput({ currentTarget: { dataset: { index: 0, field: 'warn_low' } }, detail: { value: '4.5' } })
  page.toggleItem({ currentTarget: { dataset: { index: 1 } }, detail: { value: true } })
  await page.saveItems()
  const put = farm.calls.find(c => c.method === 'PUT' && c.path === '/units/p3/alert-items')
  assert.equal(put.data.expected_version, 7)
  assert.deepEqual(put.data.items, [
    { metric_code: 41206, enabled: true, warn_low: '4.5', warn_high: null, crit_low: '3', crit_high: null, sustain_minutes: 5 },
    { metric_code: 41201, enabled: true, warn_low: '15', warn_high: '32', crit_low: '12', crit_high: '34', sustain_minutes: 15 },
  ])
  assert.equal(page.data.version, 8)

  // 一项都没开、也没配置过：不提交，直接提示。
  page.setData({ items: page.data.items.map(x => ({ ...x, enabled: false, configured: false })) })
  const before = farm.calls.length
  await page.saveItems()
  assert.equal(page.data.itemsError, '请至少开启一项提醒')
  assert.equal(farm.calls.length, before)

  // 加人：读完全部成员（不止第一页），能按姓名搜，已经在收的人不再列。
  page.setData({ canPickMembers: true })
  await page.loadMembers()
  assert.equal(page.data.people.bar.total, '60 人')
  page.changeList({ currentTarget: { dataset: { list: 'people' } }, detail: { type: 'search', value: '成员59' } })
  assert.deepEqual(page.data.people.items.map(x => x.user_id), ['m59'])
  await page.addMember({ currentTarget: { dataset: { id: 'm59' } } })
  assert.deepEqual(farm.calls.filter(c => c.path === '/units/p3/alert-recipients').at(-1).data.user_ids, ['u-li', 'm59'])
  assert.equal(page.data.picking, false)
  await page.reload()
  farm.calls.length = 0

  // 删掉手动接收人：带上 recipients_version，只提交手动名单。
  await page.removeRecipient({ currentTarget: { dataset: { id: 'u-li' } } })
  const rec = farm.calls.find(c => c.method === 'PUT' && c.path === '/units/p3/alert-recipients')
  assert.deepEqual(rec.data, { client_command_id: rec.data.client_command_id, expected_version: 123456, user_ids: [] })
  assert.equal(page.data.recipientsVersion, 99)
})

const detailOf = (extra = {}) => ({ ...row('a1', extra), logs: [], deliveries: [], no_channel_users: [], series: [], suggestion: '' })

test('collectGrant throttles by remaining count and interval', async () => {
  const { createAlertCenter, GRANT_INTERVAL_MS } = require('../miniprogram/services/alert-center')
  const session = { snapshot: () => ({ userId: 'me', organizationId: 'org1', generation: 1 }), load: () => ({ member: { permissions: ['iot.alerts.read'] } }), companyReady: () => true }
  let remaining = 25, clock = 1000, asked = 0
  const api = { get: async p => p === '/me/alert-channels' ? { miniapp: { configured: true, remaining } } : { state: 'AVAILABLE', mode: 'SUBSCRIBE', template_ids: ['tpl'] }, post: async () => ({ saved: true }) }
  const center = createAlertCenter({ requestSubscribeMessage(o) { asked++; o.success({ tpl: 'accept' }) } }, session, api, undefined, () => clock)
  await center.prepareGrant(); await new Promise(r => setImmediate(r))
  await center.collectGrant()
  assert.equal(asked, 0, '还剩 ≥20 条不弹')
  center.noteChannels({ miniapp: { remaining: 3 } })
  await center.collectGrant()
  assert.equal(asked, 1, '少于 20 条时弹')
  clock += GRANT_INTERVAL_MS - 1
  await center.collectGrant()
  assert.equal(asked, 1, '2 分钟内不再弹')
  await center.collectGrant({ force: true })
  assert.equal(asked, 2, '用户主动“多攒几次”不受节流')
  clock += GRANT_INTERVAL_MS
  await center.collectGrant()
  assert.equal(asked, 3, '过了 2 分钟可以再弹')
  center.noteChannels({ miniapp: { remaining: 20 } })
  clock += GRANT_INTERVAL_MS
  await center.collectGrant()
  assert.equal(asked, 3)
})

test('handle form uploads photos online and never blocks without them', async () => {
  let failUpload = false
  const farm = farmStub((method, p, data) => {
    if (method === 'GET' && p === '/alerts/a1') return detailOf({ handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_name: '我', claimed_by_me: true, revision: 4 })
    if (method === 'POST' && p === '/photos') return { photo_id: 'ph-' + data.asset_id, record_id: 'r', revision_id: 'v', revision: 1, assignment_version: 1, assignment_state: 'UNIT_ONLY' }
    if (method === 'POST' && p === '/alerts/a1/handle') return detailOf({ handling: 'HANDLED', display_state: 'HANDLED', revision: 5 })
    if (p === '/me/alert-channels') return {}
    throw new Error('unexpected ' + method + ' ' + p)
  }, { 'iot.alerts.read': true, 'photos.submit': true })
  let n = 0
  farm.files = {
    capture: async (source) => [{ local_path: '/tmp/p' + (++n) + '.jpg', client_asset_id: 'ca' + n, device_capture_at: '2026-11-18T19:40:00Z' }],
    upload: async file => { if (failUpload) throw new Error('网络不可用'); return { asset_id: 'as-' + file.client_asset_id } },
  }
  const page = load('pages/alerts/detail/index', farm)
  page.onLoad({ alert_id: 'a1', organization_id: 'org1' })
  await page.onShow()
  assert.equal(page.data.takeoverText, '', '自己认领的不提示接手')
  await page.primary()
  await page.addPhoto({ currentTarget: { dataset: { source: 'camera' } } })
  assert.equal(page.data.photos[0].state, 'done')
  const photo = farm.calls.find(c => c.path === '/photos')
  assert.equal(photo.data.asset_id, 'as-ca1')
  assert.equal(photo.data.unit_id, 'p3')
  assert.equal(photo.data.capture_kind, 'CAMERA')
  failUpload = true
  await page.addPhoto({ currentTarget: { dataset: { source: 'album' } } })
  assert.equal(page.data.photos[1].state, 'failed')
  assert.match(page.data.photoError, /照片上传失败：网络不可用/)
  page.toggleMeasure({ currentTarget: { dataset: { code: 'AERATOR_ON' } } })
  await page.handle()
  const handle = farm.calls.find(c => c.path === '/alerts/a1/handle')
  assert.deepEqual(handle.data.photo_ids, ['ph-as-ca1'], '只带上传成功的照片，失败的不挡提交')
  assert.equal(page.data.photos.length, 0)
})

test('takeover notice uses claimed_by_me with name fallback', async () => {
  let extra = { handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_name: '李工', claimed_by_me: false }
  const farm = farmStub((method, p) => p === '/alerts/a1' ? detailOf(extra) : {})
  const open = async () => { const page = load('pages/alerts/detail/index', farm); page.onLoad({ alert_id: 'a1' }); await page.onShow(); return page }
  assert.equal((await open()).data.takeoverText, '由李工处理中，提交将改由你处理')
  extra = { ...extra, claimed_by_me: true }
  assert.equal((await open()).data.takeoverText, '')
  extra = { handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_name: '我自己' }
  farm.session.snapshot = () => ({ userId: 'me', organizationId: 'org1', generation: 1, user: { display_name: '我自己' } })
  assert.equal((await open()).data.takeoverText, '', '旧后端无 claimed_by_me：按姓名判断')
  extra = { ...extra, claimed_by_name: '李工' }
  assert.equal((await open()).data.takeoverText, '由李工处理中，提交将改由你处理')
})

test('work order failure reason is shown inline', async () => {
  const farm = farmStub((method, p) => {
    if (method === 'GET' && p === '/alerts/a1') return detailOf({ kind: 'DEVICE', metric_name: '设备离线', unit: null, last_value: null, handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_me: true, revision: 4 })
    if (p === '/alerts/a1/handle') return { ...detailOf({ kind: 'DEVICE', handling: 'HANDLED', display_state: 'HANDLED', revision: 5 }), work_order: { created: false, reason: '无权限创建报修单，请联系设备负责人' } }
    return {}
  })
  const page = load('pages/alerts/detail/index', farm)
  page.onLoad({ alert_id: 'a1' }); await page.onShow()
  page.toggleMeasure({ currentTarget: { dataset: { code: 'DEVICE_REPAIR' } } })
  await page.handle()
  assert.equal(farm.calls.find(c => c.path === '/alerts/a1/handle').data.create_work_order, true)
  assert.equal(page.data.workOrderNotice, '未生成报修单：无权限创建报修单，请联系设备负责人')
  assert.equal(page.data.workOrderTone, 'warn')
})

test('claim result is not overwritten by an older in-flight reload', async () => {
  let release
  const farm = farmStub((method, p) => {
    if (method === 'GET' && p === '/alerts/a1') { if (release === null) return new Promise(r => { release = () => r(detailOf()) }); return detailOf() }
    if (p === '/alerts/a1/claim') return detailOf({ handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_me: true, revision: 4 })
    return {}
  })
  const page = load('pages/alerts/detail/index', farm)
  page.onLoad({ alert_id: 'a1' }); await page.onShow()
  release = null
  const stale = page.reload()
  await page.claim()
  release()
  await stale
  assert.equal(page.data.alert.display_state, 'CLAIMED', '旧读取结果不能把页面翻回“我来处理”')
  assert.equal(page.data.loading, false)
})

test('claim from list opens the handle form', async () => {
  const farm = farmStub((method, p) => {
    if (p.startsWith('/alerts?')) return alertsApi({ active: [row('a1')] })(method, p)
    if (p === '/alerts/a1/claim') return detailOf({ handling: 'CLAIMED', display_state: 'CLAIMED', revision: 4 })
    if (p === '/alerts/a1') return detailOf({ handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_me: true, revision: 4 })
    return {}
  })
  const list = load('pages/alerts/index', farm)
  list.onLoad({}); await list.onShow()
  await list.claim({ currentTarget: { dataset: { id: 'a1' } } })
  const url = farm.routes.pop()
  assert.equal(url, '/pages/alerts/detail/index?alert_id=a1&organization_id=org1&form=1')
  const detail = load('pages/alerts/detail/index', farm)
  detail.onLoad({ alert_id: 'a1', organization_id: 'org1', form: '1' }); await detail.onShow()
  assert.equal(detail.data.formOpen, true)
})

test('current tab joins unhandled and in-progress alerts batch by batch, and keeps its place on return', async () => {
  const rows = { active: many(25, 'a'), handling: many(30, 'h', { handling: 'CLAIMED', display_state: 'CLAIMED' }) }
  const farm = farmStub(alertsApi(rows))
  const page = load('pages/alerts/index', farm)
  page.onLoad({}); await page.onShow()
  assert.equal(page.data.lists.current.items.length, 20)
  assert.equal(page.data.lists.current.bar.total, '55 条')
  await page.onReachBottom(); await page.onReachBottom()
  assert.deepEqual(shownIds(page, 'current'), rows.active.concat(rows.handling).map(x => x.alert_id))
  page.onHide(); await page.onShow()
  assert.equal(page.data.lists.current.items.length, 55, '从详情返回停在原来的条数')
})

test('claiming from the list only touches that row; taken or gone alerts are updated in place', async () => {
  const rows = { active: many(30, 'a'), handling: [] }, base = alertsApi(rows)
  let outcome = {}
  const farm = farmStub((method, p) => {
    if (method === 'POST') { if (outcome.status) throw Object.assign(new Error('已被别人认领'), outcome); return detailOf({ handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_name: '王师傅', revision: 4 }) }
    if (p === '/alerts/a2') return detailOf({ alert_id: 'a2', handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_name: '李工' })
    return base(method, p)
  })
  const page = load('pages/alerts/index', farm), claim = id => page.claim({ currentTarget: { dataset: { id } } })
  page.onLoad({}); await page.onShow(); await page.onReachBottom()
  const reads = () => farm.calls.filter(c => c.path.startsWith('/alerts?')).length, before = reads()
  await claim('a1')
  assert.equal(page.data.lists.current.items[1].pillText, '严重 · 王师傅处理中')
  outcome = { status: 409 }; await claim('a2')
  assert.equal(page.data.lists.current.items[2].pillText, '严重 · 李工处理中')
  outcome = { status: 404 }; await claim('a3')
  assert.equal(page.data.lists.current.items.length, 29)
  assert.equal(reads(), before, '不整列重读')
})

const telemetrySource = { gateway_id: 'g1', channel_id: 'c1', point_id: null, metric_code: 41206, physical_asset_id: null, asset_id: null, unit: 'mg/L' }
function telemetryFarm(permissions, extraHandler = () => ({})) {
  return farmStub((method, p, data) => {
    if (p.startsWith('/units/p3/iot/channels')) return { unit_id: 'p3', station_id: 's1', read_only: true, complete: true, items: [{ ...telemetrySource, read_only: true, name: '溶解氧', first_observed_at: '2026-11-18T00:00:00Z', last_observed_at: '2026-11-18T19:00:00Z' }] }
    if (p.startsWith('/units/p3/iot/series')) return { unit_id: 'p3', station_id: 's1', read_only: true, sampling: 'LAST_OBSERVATION_PER_BUCKET', truncated: false, items: [{ ...telemetrySource, value: '5.6', observed_at: '2026-11-18T18:00:00Z' }, { ...telemetrySource, value: null, observed_at: '2026-11-18T18:30:00Z' }, { ...telemetrySource, value: '4.8', observed_at: '2026-11-18T19:00:00Z' }] }
    return extraHandler(method, p, data)
  }, permissions)
}

test('pond page shows 24h readings for telemetry-only users with threshold lines for others', async () => {
  const only = telemetryFarm({ 'iot.telemetry.read': true })
  const page = load('pages/alerts/pond/index', only)
  page.onLoad({ unit_id: 'p3', gateway_id: 'g1', channel_id: 'c1' }); await page.onShow()
  assert.equal(page.data.canRead, false)
  assert.equal(page.data.readings.length, 1)
  assert.deepEqual(page.data.readings[0].points, [5.6, 4.8])
  assert.equal(page.data.readings[0].latestText, '4.8')
  assert(!only.calls.some(c => c.path.includes('alert-items') || c.path.includes('alert-channels')), '只有监测权限时不读提醒设置')
  const series = only.calls.find(c => c.path.startsWith('/units/p3/iot/series'))
  assert.match(series.path, /buckets=48/)

  const both = telemetryFarm({ 'iot.telemetry.read': true, 'iot.alerts.read': true }, (method, p) => p === '/units/p3/alert-items' ? { unit_id: 'p3', version: 1, recipients_version: 1, items: [{ metric_code: 41206, name: '溶解氧', unit: 'mg/L', enabled: true, configured: true, warn_low: '4', warn_high: null, crit_low: '-0.5', crit_high: null, sustain_minutes: 5 }], recipients: [] } : {})
  const full = load('pages/alerts/pond/index', both)
  full.onLoad({ unit_id: 'p3' }); await full.onShow()
  assert.deepEqual(full.data.readings[0].thresholds, [4, -0.5])

  // 读数点按：只有监测权限也能去本塘读数页；无权限给提示。
  const { monitorUrl } = require('../miniprogram/services/alerts')
  assert.equal(monitorUrl(only, { unit_id: 'p3', gateway_id: 'g1', channel_id: 'c1' }), '/pages/alerts/pond/index?unit_id=p3&gateway_id=g1&channel_id=c1')
  assert.equal(monitorUrl(only, { unit_id: 'p3' }), '', '预警角标仍需预警查看权限')
})

test('pond list: search, what is missing, and batches', async () => {
  const units = Array.from({ length: 45 }, (_, i) => ({ unit_id: 'u' + i, name: (45 - i) + '号塘', station_name: '示例基地', enabled_count: i % 5 ? 2 : 0, recipient_count: 1, problems: i % 5 ? (i === 1 ? ['本塘溶氧探头未绑定'] : []) : ['还没有开启任何提醒'] }))
  const page = load('pages/alerts/pond/index', farmStub((method, p) => p === '/alert-settings' ? { units } : {}))
  page.onLoad({}); await page.onShow()
  assert.deepEqual(page.data.units.items.map(u => u.title).slice(0, 2), ['1号塘', '2号塘'])
  assert.equal(page.data.units.items.length, 20)
  page.onReachBottom(); page.onReachBottom()
  assert.equal(page.data.units.items.length, 45)
  assert.deepEqual(page.data.units.bar.groups[0].options.map(o => o.count), [9, 0, 1])
})

test('pond save retries keep the same command id until success or 4xx', async () => {
  const settings = { unit_id: 'p3', version: 7, recipients_version: 5, items: [{ metric_code: 41206, name: '溶解氧', unit: 'mg/L', enabled: true, configured: true, warn_low: '4', warn_high: null, crit_low: null, crit_high: null, sustain_minutes: 5 }], recipients: [{ user_id: 'u-li', name: '李工', source: 'MANUAL', channels: { miniapp_remaining: 0, oa_bound: false, sms: false } }, { user_id: 'me', name: '我', source: 'RESPONSIBLE', channels: { miniapp_remaining: 6, oa_bound: false, sms: true } }] }
  const outcomes = [Object.assign(new Error('网络不可用'), { reason_code: 'NETWORK_ERROR' }), Object.assign(new Error('填写内容有误'), { status: 422 }), null]
  const farm = farmStub((method, p) => {
    if (method === 'GET' && p === '/units/p3/alert-items') return settings
    if (method === 'PUT' && p === '/units/p3/alert-items') { const o = outcomes.shift(); if (o) throw o; return { ...settings, version: 8 } }
    return {}
  }, { 'iot.alerts.read': true })
  const page = load('pages/alerts/pond/index', farm)
  page.onLoad({ unit_id: 'p3' }); await page.onShow()
  assert.match(page.data.recipients[0].channelText, /^服务号未绑定/, '没有配置权时不显示别人的剩余次数')
  assert.match(page.data.recipients[1].channelText, /^小程序还能收 6 条/, '自己的次数照常显示')
  page.setData({ canConfigure: true })
  await page.saveItems(); await page.saveItems(); await page.saveItems()
  const ids = farm.calls.filter(c => c.method === 'PUT').map(c => c.data.client_command_id)
  assert.equal(ids[0], ids[1], '网络失败后重试沿用同一命令号')
  assert.notEqual(ids[1], ids[2], '明确被拒（4xx）后换新号')
  assert.equal(page.data.version, 8)
})

test('app.json has no retired pages', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const retired = ['alertResources', 'alertSettings', 'alertRules', 'alertRuleEdit', 'alertPlan', 'alertExplanation', 'alertSimulation', 'alertSources', 'alertBaselineEdit', 'alertWeatherEdit', 'alertImports', 'alertImportDetail', 'alertImportCandidate', 'sourceStages', 'alertPoints', 'pondStandards']
  for (const name of retired) {
    assert(!app.pages.includes('pages/' + name + '/index'), name + ' 仍在 app.json')
    assert(!fs.existsSync(path.join(ROOT, 'pages', name)), name + ' 目录仍在')
  }
  assert(!app.pages.includes('pages/company/species/index'), 'company/species 仍在 app.json')
  assert(!fs.existsSync(path.join(ROOT, 'pages/company/species')))
  assert(app.pages.includes('pages/company/species-config/index'), '物种模板说明页不属于预警，保留')
  const platform = app.subPackages.find(p => p.root === 'platform')
  assert(!platform.pages.includes('alerts/index'), 'platform/alerts 仍在分包')
  assert(!fs.existsSync(path.join(ROOT, 'platform/alerts')))
  for (const route of ['pages/alerts/index', 'pages/alerts/detail/index', 'pages/alerts/pond/index']) assert(app.pages.includes(route), route + ' 未注册')

  // 没有任何代码再跳到已下线的页面：按“路径片段”找，拼接出来的路径（'/platform/'+x+'/index'、data-page="alerts"）也算。
  const tokens = [
    new RegExp('\\b(' + retired.join('|') + ')\\b'),
    /company\/species(?![-\w])/,
    /\/species\/index/,
    /platform\/alerts\b/,
  ]
  const platformTokens = [/['"]alerts['"]/, /data-page="alerts"/]
  const offenders = []
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (!/\.(js|wxml|json)$/.test(entry.name)) continue
      const text = fs.readFileSync(full, 'utf8'), rel = path.relative(ROOT, full)
      const hits = tokens.filter(t => t.test(text)).concat(rel.startsWith('platform' + path.sep) ? platformTokens.filter(t => t.test(text)) : [])
      if (hits.length) offenders.push(rel + ' ' + hits.map(String).join(','))
    }
  }
  walk(ROOT)
  assert.deepEqual(offenders, [])
})

test('daily stocking tolerates retired species alert standards', async () => {
  const harness = require('./production-page-harness')
  const h = harness.farm(() => ({ items: [] }))
  h.f.session.save('bootstrap', { member: { permissions: ['production.stock'] }, species: [{ species_id: 'sp1', name: '草鱼' }, { species_id: 'sp2', name: '旧品种', status: 'INACTIVE' }] })
  const p = harness.page('daily', h.f)
  await p.loadAlertStandards(() => true)
  assert.equal(p.data.alertStagesRetired, true, '阶段字段隐藏')
  assert.equal(p.data.alertStageError, '', '不再提示“阶段标准尚未读取”')
  assert.deepEqual(Array.from(p.data.species, s => s.species_id), ['sp1'], '没有品种查看权限时用工作台资料里的品种')
  assert(!h.requests.some(r => r.path.startsWith('/species-alert-standards')), '不再请求已停用的旧接口')
})

test('pond readings never show the previous scope or a failed load', async () => {
  let scope = { userId: 'me', organizationId: 'org1', generation: 1 }, failReadings = false, holdReadings = null
  const farm = telemetryFarm({ 'iot.telemetry.read': true, 'iot.alerts.read': true }, (method, p) => p === '/units/p3/alert-items' ? { unit_id: 'p3', version: 1, recipients_version: 1, items: [{ metric_code: 41206, name: '溶解氧', unit: 'mg/L', enabled: true, configured: true, warn_low: '4', warn_high: null, crit_low: null, crit_high: null, sustain_minutes: 5 }], recipients: [] } : {})
  const base = farm.api.get
  farm.api.get = p => {
    if (p.startsWith('/units/p3/iot/channels')) {
      if (failReadings) return Promise.reject(new Error('读数服务暂不可用'))
      if (holdReadings) return holdReadings.then(() => base(p))
    }
    return base(p)
  }
  farm.session.snapshot = () => scope
  const page = load('pages/alerts/pond/index', farm)
  page.onLoad({ unit_id: 'p3' }); await page.onShow()
  assert.equal(page.data.readings.length, 1)

  // 换公司后重新读取：设置先回来、读数还在路上——不能把上一家公司的曲线再画出来。
  let release; holdReadings = new Promise(r => { release = r })
  scope = { userId: 'me', organizationId: 'org2', generation: 2 }
  const pending = page.reload()
  for (let i = 0; i < 10; i++) await Promise.resolve()
  assert.equal(page.data.items.length, 1, '设置已到')
  assert.deepEqual(page.data.readings, [], '读数未到前不显示旧曲线')
  release(); await pending
  holdReadings = null

  // 读数读取失败：之后再收到设置也不能复活旧曲线。
  failReadings = true
  await page.reload()
  assert.deepEqual(page.data.readings, [])
  assert.equal(page.data.readingsError, '读数服务暂不可用')
  page.apply({ unit_id: 'p3', version: 2, recipients_version: 1, items: [], recipients: [] })
  assert.deepEqual(page.data.readings, [])
})

test('通知落地页 aiDetection：带 alert_id 转预警详情，否则转预警列表', () => {
  // 后端所有通知都点到 pages/aiDetection/index（旧版小程序也有这个页面，不会“页面不存在”）
  const run = options => {
    const redirects = []
    const page = load('pages/aiDetection/index', farmStub(() => ({})), { redirectTo: o => redirects.push(o.url) })
    page.onLoad(options)
    return redirects
  }
  assert.deepEqual(run({ alert_id: 'a1', organization_id: 'org1', unit_id: 'p3' }), ['/pages/alerts/detail/index?alert_id=a1&organization_id=org1'])
  assert.deepEqual(run({ alert_id: 'a1' }), ['/pages/alerts/detail/index?alert_id=a1'])
  assert.deepEqual(run({ organization_id: 'org1' }), ['/pages/alerts/index?organization_id=org1'])
  assert.deepEqual(run({ unit_id: 'p3', organization_id: 'org1' }), ['/pages/alerts/index?unit_id=p3&organization_id=org1'])
  // 上线前发出的旧通知（带 alert_status，id 属于旧预警表）：按塘进预警列表并带 legacy=1，由列表定位，不进查不到的详情
  assert.deepEqual(run({ unit_id: 'p3', organization_id: 'org1', alert_id: 'old1', alert_status: 'ALL' }), ['/pages/alerts/index?unit_id=p3&organization_id=org1&legacy=1'])
  // redirectTo 失败（页面栈满等）时改用 reLaunch
  const relaunched = []
  const page = load('pages/aiDetection/index', farmStub(() => ({})), { redirectTo: o => o.fail(), reLaunch: o => relaunched.push(o.url) })
  page.onLoad({ alert_id: 'a1', organization_id: 'org1' })
  assert.deepEqual(relaunched, ['/pages/alerts/detail/index?alert_id=a1&organization_id=org1'])
  // 详情页能接住这条链接
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  assert(app.pages.includes('pages/aiDetection/index'), '通知落地页必须保留注册')
})

function loadApp(wxStub) {
  let definition
  global.App = def => { definition = def }
  global.wx = { onNetworkStatusChange() {}, ...wxStub }
  const target = path.join(ROOT, 'app.js')
  const original = Module._load
  Module._load = function (request, parent, ...rest) {
    if (/\/services\/farm$/.test(request)) return { ensureAdminSession: async () => ({}), session: { matches: () => false }, queue: { synchronize: async () => {} }, alerts: { start() {}, stop() {} } }
    return original.call(this, request, parent, ...rest)
  }
  try { delete require.cache[target]; require(target) } finally { Module._load = original }
  return definition
}

test('app：新版本下载好后提示并重启；找不到页面回首页', () => {
  const events = []
  let ready
  const manager = { onUpdateReady: fn => { ready = fn }, onUpdateFailed() {}, applyUpdate: () => events.push('apply') }
  const app = loadApp({
    getUpdateManager: () => manager,
    showModal: o => { events.push('modal:' + o.title + ':' + o.showCancel); o.success({ confirm: true }) },
    reLaunch: o => events.push('relaunch:' + o.url),
  })
  app.onLaunch()
  assert.equal(typeof ready, 'function', '注册了 onUpdateReady')
  assert.deepEqual(events, [], '没有新版本时不打扰')
  ready()
  assert.deepEqual(events, ['modal:发现新版本:false', 'apply'])
  app.onPageNotFound({ path: 'pages/alerts/detail/index' })
  assert.deepEqual(events.slice(-1), ['relaunch:/pages/home/index'])
  // 首页是 tabBar 页：reLaunch 可以打开
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  assert(config.tabBar.list.some(t => t.pagePath === 'pages/home/index'))
  // 老微信没有 getUpdateManager 时不报错
  const old = loadApp({})
  assert.doesNotThrow(() => old.onLaunch())
})

test('device alert only offers repair / false alarm / other and explains MEASURE_NOT_ALLOWED', async () => {
  const alerts = require('../miniprogram/services/alerts')
  assert.deepEqual(alerts.measuresFor('DEVICE').map(m => m.code), ['DEVICE_REPAIR', 'FALSE_ALARM', 'OTHER'])
  assert.equal(alerts.measuresFor('WATER').length, 8)
  const farm = farmStub((method, p) => {
    if (method === 'GET' && p === '/alerts/a1') return detailOf({ kind: 'DEVICE', handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_name: '我', claimed_by_me: true, revision: 4 })
    if (method === 'POST' && p === '/alerts/a1/handle') throw Object.assign(new Error('bad'), { status: 400, reason_code: 'MEASURE_NOT_ALLOWED' })
    return {}
  })
  const page = load('pages/alerts/detail/index', farm)
  page.onLoad({ alert_id: 'a1', organization_id: 'org1' })
  await page.onShow()
  assert.deepEqual(page.data.measures.map(m => m.code), ['DEVICE_REPAIR', 'FALSE_ALARM', 'OTHER'])
  page.toggleMeasure({ currentTarget: { dataset: { code: 'FALSE_ALARM' } } })
  await page.handle()
  assert.match(page.data.actionError, /设备离线预警只能选/)
})

test('unclaimed alert detail is viewable without claiming first', async () => {
  const farm = farmStub((method, p) => p === '/alerts/a1' ? detailOf() : {})
  const page = load('pages/alerts/detail/index', farm)
  page.onLoad({ alert_id: 'a1', organization_id: 'org1' })
  await page.onShow()
  assert.equal(page.data.alert.display_state, 'OPEN')
  assert.equal(page.data.formOpen, false)
  assert(!farm.calls.some(c => c.method === 'POST'))
})

test('detail sparkline draws the crossed threshold line from threshold_text', async () => {
  const alerts = require('../miniprogram/services/alerts')
  assert.deepEqual(alerts.thresholdLines('低于 3 mg/L'), [3])
  assert.deepEqual(alerts.thresholdLines('低于 -1.5 或高于 32 ℃'), [-1.5, 32])
  assert.deepEqual(alerts.thresholdLines(''), [])
  assert.deepEqual(alerts.thresholdLines(null), [])
  const farm = farmStub((method, p) => p === '/alerts/a1' ? { ...row('a1', { threshold_text: '低于 3 mg/L' }), logs: [], deliveries: [], no_channel_users: [], series: [{ t: '2026-11-18T19:00:00Z', v: '3.4' }, { t: '2026-11-18T19:10:00Z', v: '2.8' }] } : {})
  const page = load('pages/alerts/detail/index', farm)
  page.onLoad({ alert_id: 'a1' }); await page.onShow()
  assert.deepEqual(page.data.alert.seriesPoints, [3.4, 2.8])
  assert.deepEqual(page.data.alert.seriesThresholds, [3])
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/alerts/detail/index.wxml'), 'utf8')
  assert.match(wxml, /<hh-sparkline points="\{\{alert\.seriesPoints\}\}" thresholds="\{\{alert\.seriesThresholds\}\}"\/>/)
})

test('sound reminder watches every active alert, not just the first 3 shown', async () => {
  const { createAlertCenter } = require('../miniprogram/services/alert-center')
  const session = { snapshot: () => ({ userId: 'me', organizationId: 'org1', generation: 1 }), load: (k, d) => k === 'alert-sound-enabled' ? true : k === 'bootstrap' ? { member: { permissions: ['iot.alerts.read'] } } : d, save() {}, companyReady: () => true }
  let firstPage = ['a1', 'a2', 'a3', 'a4'], secondPage = ['a5']
  const paths = []
  const api = {
    get: async p => {
      paths.push(p)
      if (p.startsWith('/alerts?status=active') && !p.includes('cursor=')) return { items: firstPage.map(id => row(id)), counts: { active: 9, handling: 0, recovered_today: 0 }, next_cursor: 'c2' }
      if (p.includes('cursor=c2')) return { items: secondPage.map(id => row(id, { severity: 'WARNING' })), counts: {}, next_cursor: null }
      return {}
    },
    post: async () => ({}),
  }
  let plays = 0
  const platform = { createInnerAudioContext: () => ({ play() { plays++ }, stop() {}, destroy() {} }) }
  const center = createAlertCenter(platform, session, api, { set: () => 1, clear() {} })
  await center.start()
  assert(paths.includes('/alerts?status=active&limit=200'), '一页读 200 条')
  assert(paths.some(p => p.includes('cursor=c2')), '跟着 next_cursor 读完')
  assert.equal(center.snapshot().items.length, 3, '首页只显示前 3 条')
  assert.equal(plays, 1)
  await center.refresh()
  assert.equal(plays, 1, '没有新预警不再响')
  // 新预警排在第 6 位（第二页）：以前只看前 3 条会漏响
  secondPage = ['a5', 'a6']
  await center.refresh()
  assert.equal(plays, 2, '排在后面的新预警也要响')
  center.stop()
})

test('pond pull-to-refresh keeps the current curves until new readings arrive', async () => {
  let hold = null
  const farm = telemetryFarm({ 'iot.telemetry.read': true, 'iot.alerts.read': true }, (method, p) => p === '/units/p3/alert-items' ? { unit_id: 'p3', version: 1, recipients_version: 1, items: [], recipients: [] } : {})
  const base = farm.api.get
  farm.api.get = p => (hold && p.startsWith('/units/p3/iot/channels') ? hold.then(() => base(p)) : base(p))
  const page = load('pages/alerts/pond/index', farm)
  page.onLoad({ unit_id: 'p3' }); await page.onShow()
  const before = page.data.readings
  assert.equal(before.length, 1)
  let release; hold = new Promise(r => { release = r })
  const pending = page.onPullDownRefresh()
  for (let i = 0; i < 10; i++) await Promise.resolve()
  assert.equal(page.data.readingsLoading, true)
  assert.equal(page.data.readings.length, 1, '刷新途中曲线不清空')
  release(); await pending
  assert.equal(page.data.readings.length, 1)
  assert.equal(page.data.readingsLoading, false)
})

test('legacy notification lands on the matching new alert, else stays on the pond list', async () => {
  const alerts = require('../miniprogram/services/alerts')
  const a = row('a1', { metric_code: 41206, opened_at: '2026-11-18T19:00:00Z' })
  const b = row('a2', { metric_code: 41201, opened_at: '2026-11-18T10:00:00Z' })
  const other = row('x1', { unit_id: 'p9' })
  assert.equal(alerts.legacyMatch([a, other], { unit_id: 'p3' }).alert_id, 'a1', '本塘只有一条进行中')
  assert.equal(alerts.legacyMatch([a, b], { unit_id: 'p3' }), null, '多条且无指标/时间：不猜')
  assert.equal(alerts.legacyMatch([a, b], { unit_id: 'p3', metric_code: '41201' }).alert_id, 'a2', '按指标')
  assert.equal(alerts.legacyMatch([a, b], { unit_id: 'p3', at: '2026-11-18T18:30:00Z' }).alert_id, 'a1', '按时间取最近')
  assert.equal(alerts.legacyMatch([a, b], { unit_id: 'p3', at: '2026-11-17T00:00:00Z' }), null, '超过 6 小时不算')
  assert.equal(alerts.legacyMatch([row('r1', { condition: 'RECOVERED' })], { unit_id: 'p3' }), null, '已结束的不算')
  assert.equal(alerts.legacyMatch([a], {}), null)

  const open = (rows, options) => {
    const redirects = []
    const farm = farmStub(alertsApi({ active: rows }))
    const page = load('pages/alerts/index', farm, { redirectTo: o => redirects.push(o.url) })
    page.onLoad(options)
    return page.onShow().then(() => ({ page, redirects }))
  }
  let r = await open([a], { unit_id: 'p3', organization_id: 'org1', legacy: '1' })
  assert.deepEqual(r.redirects, ['/pages/alerts/detail/index?alert_id=a1&organization_id=org1'])
  await r.page.reload()
  assert.equal(r.redirects.length, 1, '只定位一次，之后刷新不再跳走')
  r = await open([a, b], { unit_id: 'p3', organization_id: 'org1', legacy: '1' })
  assert.deepEqual(r.redirects, [])
  assert.equal(r.page.data.lists.current.items.length, 2, '匹配不到退回塘列表')
  const late = row('late', { metric_code: 41206, opened_at: '2026-11-01T00:00:00Z' })
  r = await open(many(60, 'n', { metric_code: 41201 }).concat(late), { unit_id: 'p3', organization_id: 'org1', legacy: '1', metric_code: '41206' })
  assert.deepEqual(r.redirects, ['/pages/alerts/detail/index?alert_id=late&organization_id=org1'], '还没显示到的那一条也能找到')
  r = await open([a], { unit_id: 'p3', organization_id: 'org1' })
  assert.deepEqual(r.redirects, [], '新通知 / 普通打开不自动跳转')
})

test('stale responses: list tab switch, history paging and detail after hide never overwrite newer state', async () => {
  // 列表：进行中还在读时切到已结束，进行中的结果晚到不能出现在已结束里
  let gates = []
  const farm = farmStub((method, p) => p.startsWith('/alerts?') ? new Promise(resolve => gates.push({ p, resolve })) : {})
  const ended = many(20, 'h').map(x => x.alert_id), answer = (part, ids, total = ids.length) => { const [gate] = gates.splice(gates.findIndex(g => g.p.includes(part)), 1); gate.resolve({ items: ids.map(id => row(id)), counts, total }) }
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
  const page = load('pages/alerts/index', farm)
  page.onLoad({})
  page.onShow(); await settle()
  pickTab(page, 'history'); await settle()
  answer('status=ended', ended, 21); await settle()
  answer('status=active', ['a1']); answer('status=handling', []); await settle()
  assert.deepEqual(shownIds(page, 'history'), ended)
  assert.deepEqual(shownIds(page, 'current'), ['a1'])
  // “接着加载”途中离开页面：迟到的不拼进去
  page.onReachBottom(); await settle()
  page.onHide()
  answer('offset=20', ['late'], 21); await settle()
  assert.deepEqual(shownIds(page, 'history'), ended)

  // 详情：离开页面（onHide）后迟到的读取不再写页面
  let release
  const detailFarm = farmStub((method, p) => p === '/alerts/a1' ? new Promise(r => { release = r }) : {})
  const detail = load('pages/alerts/detail/index', detailFarm)
  detail.onLoad({ alert_id: 'a1' })
  const shown = detail.onShow()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  detail.onHide()
  release({ ...row('a1'), logs: [], deliveries: [], no_channel_users: [], series: [] })
  await shown
  assert.equal(detail.data.alert, null, '离开后迟到的详情不写入')
})

// ---------------------------------------------------------------- 四期：地块土壤预警、基地天气预警
test('措施和标题按种类：塘口照旧八项，地块土壤、天气各一组；天气写“某某基地（全基地）”', () => {
  const alerts = require('../miniprogram/services/alerts')
  assert.deepEqual(alerts.measuresFor({ kind: 'WATER', unit_type: 'POND' }).map(m => m.code), ['AERATOR_ON', 'WATER_CHANGE', 'STOP_FEED', 'REDUCE_FEED', 'MEDICATE', 'DEVICE_REPAIR', 'FALSE_ALARM', 'OTHER'])
  assert.deepEqual(alerts.measuresFor({ kind: 'WATER', unit_type: 'FIELD' }).map(m => m.label), ['灌溉', '排水', '调节酸碱度', '设备检修', '误报', '其他'])
  assert.deepEqual(alerts.measuresFor({ kind: 'WEATHER', unit_type: null }).map(m => m.label), ['排水', '加固设施', '防寒保温', '遮阳降温', '误报', '其他'])
  assert.equal(alerts.titleOf({ kind: 'WEATHER', hazard: 'RAIN' }), '暴雨预警')
  assert.equal(alerts.titleOf({ kind: 'DEVICE' }), '设备离线')
  const weather = alerts.rowView(row('w1', { kind: 'WEATHER', hazard: 'WIND', unit_id: null, unit_name: null, unit_code: null, unit_type: null, station_name: '示例基地', metric_name: '风速', unit: 'm/s' }))
  assert.equal(weather.titleText, '大风预警')
  assert.equal(weather.placeText, '示例基地（全基地）')
  const soil = alerts.rowView(row('s1', { unit_id: 'f1', unit_name: null, unit_code: 'F1', unit_type: 'FIELD', metric_name: '土壤湿度' }))
  assert.equal(soil.kindTitle, '土壤预警')
  assert(!/塘/.test(soil.titleText + soil.placeText), '地块不出现“塘”')
  const closed = alerts.rowView(row('w2', { kind: 'WEATHER', unit_id: null, condition: 'CLOSED', closed_reason_text: '基地气象站已取消' }))
  assert.match(closed.whenText, /已关闭（基地气象站已取消）/)
  const changed = alerts.rowView(row('a9', { condition: 'CLOSED', closed_reason_text: '因修改提醒设置关闭' }))
  assert.match(changed.whenText, /^因修改提醒设置关闭/)
  assert(!/关闭.*关闭/.test(changed.whenText), '“关闭”不重复')
  assert.equal(alerts.rowView(row('a8', { title: '水质预警' })).kindTitle, '水质预警')
  assert.equal(alerts.recipientView({ source: 'RESPONSIBLE' }).sourceText, '塘负责人', '塘口不变')
})

test('天气预警只凭 alert_id 打开：无曲线、天气措施，照片归到本基地的单元', async () => {
  const farm = farmStub((method, p, data) => {
    if (method === 'GET' && p === '/alerts/w1') return { ...detailOf({ kind: 'WEATHER', hazard: 'RAIN', unit_id: null, unit_name: null, unit_code: null, unit_type: null, metric_name: '雨量', unit: 'mm', handling: 'CLAIMED', display_state: 'CLAIMED', claimed_by_me: true, threshold_text: '近 24 小时雨量 ≥ 50 mm（暴雨，参照 GB/T 28592-2012）' }), alert_id: 'w1', series: null }
    if (method === 'POST' && p === '/photos') return { photo_id: 'ph1' }
    if (method === 'POST' && p === '/alerts/w1/handle') return { ...detailOf({ kind: 'WEATHER', hazard: 'RAIN', unit_id: null, handling: 'HANDLED', display_state: 'HANDLED' }), alert_id: 'w1', series: null }
    if (p === '/me/alert-channels') return {}
    throw new Error('unexpected ' + method + ' ' + p)
  }, { 'iot.alerts.read': true, 'photos.submit': true })
  farm.session.load = (key, fallback) => key === 'bootstrap' ? { stations: [{ station_id: 'st1', name: '示例基地' }, { station_id: 'st2', name: '别的基地' }], units: [{ unit_id: 'p9', name: '9号塘', station_id: 'st2' }, { unit_id: 'f1', name: '东边那块地', station_id: 'st1', unit_type: 'FIELD' }] } : fallback
  farm.files = { capture: async () => [{ local_path: '/tmp/w.jpg', client_asset_id: 'cw' }], upload: async () => ({ asset_id: 'as-w' }) }
  const page = load('pages/alerts/detail/index', farm)
  page.onLoad({ alert_id: 'w1' })
  await page.onShow()
  assert.equal(page.data.alert.kindTitle, '暴雨预警')
  assert.equal(page.data.alert.placeText, '示例基地（全基地）')
  assert.deepEqual(page.data.alert.seriesPoints, [])
  assert.deepEqual(page.data.measures.map(m => m.code), ['DRAIN', 'REINFORCE', 'COLD_PROTECT', 'HEAT_PROTECT', 'FALSE_ALARM', 'OTHER'])
  assert.deepEqual(page.data.photoUnits.map(u => u.unit_id), ['f1'], '只列本基地的单元')
  assert(!/增氧/.test(page.data.placeholder))
  await page.primary()
  await page.addPhoto({ currentTarget: { dataset: { source: 'camera' } } })
  assert.equal(farm.calls.find(c => c.path === '/photos').data.unit_id, 'f1')
  page.toggleMeasure({ currentTarget: { dataset: { code: 'DRAIN' } } })
  await page.handle()
  const handle = farm.calls.find(c => c.path === '/alerts/w1/handle')
  assert.deepEqual(handle.data.measures, ['DRAIN'])
  assert.deepEqual(handle.data.photo_ids, ['ph1'])
  assert.equal(handle.data.create_work_order, false)
})

test('天气预警照片单元按 station_id 挑本基地在用单元；同名基地不串，停用单元不列', async () => {
  const farm = farmStub((method, p) => {
    if (method === 'GET' && p === '/alerts/w2') return { ...detailOf({ kind: 'WEATHER', hazard: 'RAIN', unit_id: null, unit_name: null, unit_code: null, unit_type: null, metric_name: '雨量', unit: 'mm', station_id: 'st2' }), alert_id: 'w2', series: null }
    if (p === '/me/alert-channels') return {}
    throw new Error('unexpected ' + method + ' ' + p)
  }, { 'iot.alerts.read': true, 'photos.submit': true })
  // 两个基地同名：按名字会把两边单元都列出来；按 station_id 只列 st2 的在用单元
  farm.session.load = (key, fallback) => key === 'bootstrap' ? { stations: [{ station_id: 'st1', name: '示例基地' }, { station_id: 'st2', name: '示例基地' }], units: [{ unit_id: 'f1', name: '一块地', station_id: 'st1' }, { unit_id: 'f2', name: '二块地', station_id: 'st2' }, { unit_id: 'f3', name: '停用地', station_id: 'st2', status: 'INACTIVE' }] } : fallback
  const page = load('pages/alerts/detail/index', farm)
  page.onLoad({ alert_id: 'w2' })
  await page.onShow()
  assert.deepEqual(page.data.photoUnits.map(u => u.unit_id), ['f2'])
})

test('地块提醒设置：按国家标准的项没改过不提交；改过或关掉才当自设线；文字不出现“塘”', async () => {
  const std = { metric_code: 41304, name: '土壤 pH', unit: '', enabled: true, configured: false, source: 'STANDARD', standard_text: 'pH 低于 4.5 或高于 9.0 报预警，参照 HJ 964-2018', warn_low: '4.5', warn_high: '9.0', crit_low: null, crit_high: null, sustain_minutes: 60, probe_state: 'UNBOUND' }
  const off = { metric_code: 41303, name: '电导率', unit: 'mS/cm', enabled: false, configured: false, source: null, warn_low: null, warn_high: null, crit_low: null, crit_high: null, sustain_minutes: 60 }
  const farm = farmStub((method, p, data) => {
    if (p === '/units/f1/alert-items' && method === 'GET') return { version: 0, items: [std, off], recipients: [{ user_id: 'u1', name: '示例员工', source: 'RESPONSIBLE', channels: {} }], recipients_version: 0 }
    if (p === '/units/f1/alert-items' && method === 'PUT') return { version: 1, items: [{ ...std, configured: true, enabled: false, source: null }, off], recipients: [], recipients_version: 0 }
    if (p === '/me/alert-channels') return {}
    throw new Error('unexpected ' + method + ' ' + p)
  })
  farm.session.load = (key, fallback) => key === 'bootstrap' ? { units: [{ unit_id: 'f1', name: '东边那块地', unit_type: 'FIELD' }] } : fallback
  const page = load('pages/alerts/pond/index', farm)
  page.onLoad({ unit_id: 'f1' })
  await page.onShow()
  assert.equal(page.data.place, '这块地')
  assert.equal(page.data.items[0].source, 'STANDARD')
  assert.match(page.data.items[0].standardText, /HJ 964-2018/)
  assert.equal(page.data.items[0].probeText, '这块地土壤 pH探头未绑定')
  assert.equal(page.data.recipients[0].sourceText, '地块负责人')
  assert(page.data.recipients.every(r => !/塘/.test(r.sourceText)), '地块接收人来源不出现“塘”')
  await page.saveItems()
  assert.match(page.data.itemsError, /没有改动需要保存/)
  assert(!farm.calls.some(c => c.method === 'PUT'), '国标项没改过不提交')
  page.toggleItem({ currentTarget: { dataset: { index: 0 } }, detail: { value: false } })
  await page.saveItems()
  const put = farm.calls.find(c => c.method === 'PUT')
  assert(put, page.data.itemsError)
  assert.deepEqual(put.data.items.map(i => [i.metric_code, i.enabled]), [[41304, false]], '关掉国标项 = 这一项不报，按自设提交')
})

test('地块详情：预警块列出这块地和所在基地的预警，有种植记录入口', async () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/unit/index.wxml'), 'utf8')
  assert.match(wxml, /bindtap="planting"/)
  assert.match(wxml, /fieldAlerts/)
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  assert.deepEqual(app.subPackages.find(p => p.root === 'planting').pages, ['list/index', 'new/index', 'soil/index'])
  assert(!app.pages.some(p => p.startsWith('planting/')), '种植记录页只放分包')
})

test('设备离线详情：大标题区不重复“设备离线”；水质预警照旧写指标名', () => {
  const alerts = require('../miniprogram/services/alerts')
  const device = alerts.detailView(detailOf({ kind: 'DEVICE', metric_name: '设备离线', title: '设备离线', unit: null }))
  assert.equal(device.heroWhat, '')
  assert.equal(device.kindTitle, '设备离线')
  assert.equal(alerts.detailView(detailOf({ metric_name: '溶解氧' })).heroWhat, '溶解氧')
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/alerts/detail/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{alert\.heroWhat\}\}" class="hero-what">\{\{alert\.heroWhat\}\}/)
})
