// 保险塘 / 地块详情：每一块按开放的种类出现、各自读取互不影响；地块不读塘口类；转塘文字、AI 依据、曲线切换。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')
const root = path.resolve(__dirname, '../miniprogram/insurer')
const ALL = ['PROFILE', 'READINGS', 'DEVICES', 'ALERTS', 'AI', 'RECORDS', 'PHOTOS', 'DOCUMENTS', 'WEATHER']
const profile = (extra = {}) => ({ unit_id: 'u1', name: '1 号塘', code: '1', unit_type: 'POND', area_value: 8, area_unit: '亩', station: { station_id: 's1', name: '东平基地' }, organization: { id: 'o1', name: '华海水产' }, categories: ALL, valid_until: '2027-11-16', status: null, species: ['南美白对虾'], geometry: null, ...extra })
const reading = { channel_key: 'g1~c1', metric_code: 41206, metric_name: '溶解氧', unit: 'mg/L', value_text: '6.2', observed_at: '2026-11-29T08:00:00+08:00', probe_name: '溶氧探头' }

// post 只允许换文件凭据（POST …/media/{asset}/access），其余一律当成写入报错。
const BASE = 'https://iot.example.com/api/iot/farm/v1'
const grantFor = p => { const m = /^\/insurer\/units\/[^/]+\/media\/([^/]+)\/access$/.exec(p); if (!m) throw new Error('不应有写入'); return { url: '/api/iot/farm/v1/insurer/media/' + m[1] + '/download', headers: { 'X-Farm-Media-Grant': 'ab.' + 'c'.repeat(64) } } }
function load(handler) {
  const calls = [], wxCalls = []
  const f = {
    displayError: e => e.message || '读取失败',
    loginRoot() {},
    config: { apiBaseUrl: BASE },
    session: { snapshot: () => ({ userId: 'u9', generation: 1, insurer: { insurer_id: 'i1', name: '保险公司甲' } }), setInsurer() {}, authHeaders: () => ({ Authorization: 'Bearer t' }) },
    api: {
      get: async p => { const short = p.replace(/^\/insurer/, ''); calls.push(short); return handler(short) },
      post: async p => grantFor(p),
    },
  }
  let page
  const record = name => options => { wxCalls.push({ name, options }); if (options && options.success) options.success({}) }
  global.wx = { reLaunch() {}, navigateTo: record('navigateTo'), showToast: record('showToast'), setNavigationBarTitle: record('setNavigationBarTitle'), openDocument: record('openDocument'), previewImage: record('previewImage'),
    downloadFile: options => { wxCalls.push({ name: 'downloadFile', options }); options.success({ statusCode: 200, tempFilePath: 'wxfile://tmp/' + options.url.split('/').slice(-2)[0] }) } }
  global.Page = v => { page = v }
  const original = Module._load
  Module._load = function (request, parent, ...rest) { if (request === '../services/farm') return f; return original.call(this, request, parent, ...rest) }
  try {
    for (const name of ['shared.js', 'files.js', 'unit/view.js', 'unit/index.js']) delete require.cache[path.join(root, name)]
    require(path.join(root, 'unit/index.js'))
  } finally { Module._load = original }
  const p = { ...page, data: JSON.parse(JSON.stringify(page.data)) }
  p.setData = function (patch) {
    for (const [key, value] of Object.entries(patch)) {
      const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let at = this.data
      while (parts.length > 1) { const k = parts.shift(); at = at[k] = at[k] || {} }
      at[parts[0]] = value
    }
  }
  return { page: p, calls, wxCalls }
}
const view = () => { delete require.cache[path.join(root, 'unit/view.js')]; return require(path.join(root, 'unit/view.js')) }
const tick = () => new Promise(resolve => setImmediate(resolve))

function pond(overrides = {}) {
  return p => {
    if (p in overrides) { const v = overrides[p]; if (v instanceof Error) throw v; return v }
    if (p === '/units/u1') return profile()
    if (p === '/units/u1/readings') return { available: true, items: [reading] }
    if (p === '/units/u1/devices') return { available: true, items: [] }
    if (p === '/units/u1/alerts?state=open') return { available: true, items: [], next_cursor: null }
    if (p === '/units/u1/ai') return { available: true, analysis: null, advice: [] }
    if (p === '/units/u1/records') return { available: true, cycles: [], daily: [], events: { items: [], next_cursor: null } }
    if (p === '/units/u1/photos') return { items: [], next_cursor: null }
    if (p === '/units/u1/documents') return { available: true, reports: [], lab_documents: [] }
    if (p === '/units/u1/soil-nutrients') return { available: false, sampled_on: null, institution: null, document_id: null, asset_id: null, stale: false, basis: '全国第二次土壤普查养分分级', items: [] }
    if (p === '/units/u1/weather') return { station_name: '东平基地', current: { state: 'NO_DATA', reason_code: 'WEATHER_PROVIDER_NOT_CONFIGURED', location_basis: 'BASE_LOCATION' }, forecast: null }
    if (p.startsWith('/units/u1/readings/series')) return { range: '24h', points: [{ t: '2026-11-29T07:00:00+08:00', v: '6.1' }] }
    throw new Error('unexpected ' + p)
  }
}

test('天气：预报没配置时后端给 CONFIGURATION_REQUIRED 的对象（不是 null），天气块照常显示、不列预报', async () => {
  const forecast = { state: 'CONFIGURATION_REQUIRED', issued_at: null, valid_from: null, valid_until: null, items: [] }
  const weather = { station_name: '东平基地', current: { state: 'NOT_CONFIGURED', reason_code: 'WEATHER_PROVIDER_NOT_CONFIGURED', location_basis: 'BASE_LOCATION', provider: null, current: null, received_at: null }, forecast }
  const { page } = load(pond({ '/units/u1/weather': weather }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  const section = page.data.sections.WEATHER
  assert.equal(section.state, 'ready')
  assert.deepEqual(section.forecast, [])
  assert.notEqual(section.current.statusText, '')
})

test('sectionOrder 只留开放的种类，顺序固定', () => {
  assert.deepEqual(view().sectionOrder({ categories: ['PROFILE', 'WEATHER', 'ALERTS', 'READINGS'] }), ['PROFILE', 'READINGS', 'ALERTS', 'WEATHER'])
})

const fieldUnit = (extra = {}) => profile({ name: '荔枝一区', unit_type: 'FIELD', species: ['荔枝'], offline: false, ...extra })
const CURRENT = { state: 'NOT_CONFIGURED', reason_code: 'WEATHER_PROVIDER_NOT_CONFIGURED', location_basis: 'BASE_LOCATION', provider: null, current: null, received_at: null }
const OBSERVED = { configured: true, station_name: '示例基地', items: [
  { code: 'air_temp', label: '空气温度', value_text: '23.4', unit: '℃', observed_at: '2026-12-05T14:59:30+08:00', state: 'AVAILABLE' },
  { code: 'pressure', label: '大气压力', value_text: null, unit: 'hPa', observed_at: null, state: 'NO_DATA' },
  { code: 'rain_24h', label: '近 24 小时雨量', value_text: '12.6', unit: 'mm', observed_at: '2026-12-05T14:59:30+08:00', state: 'AVAILABLE', incomplete: true },
] }

test('地块开了读数、设备、天气、预警就去请求，地块没有的 AI 不请求', async () => {
  const { page, calls } = load(pond({ '/units/u1': fieldUnit({ categories: ['PROFILE', 'READINGS', 'DEVICES', 'WEATHER', 'ALERTS', 'AI', 'DOCUMENTS'] }) }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  assert.deepEqual(calls.sort(), ['/units/u1', '/units/u1/alerts?state=open', '/units/u1/devices', '/units/u1/documents', '/units/u1/readings', '/units/u1/soil-nutrients', '/units/u1/weather'])
  assert.equal(page.data.sections.ALERTS.state, 'ready')
  assert.equal(page.data.sections.AI.state, 'none')
  assert.equal(page.data.sections.DOCUMENTS.state, 'ready')
  assert.equal(page.data.sections.READINGS.state, 'ready')
  assert.equal(page.data.sections.DEVICES.state, 'ready')
})

test('天气一节带气象站实测；没配气象站时不出实测', () => {
  const v = view().weatherSectionView({ station_name: '示例基地', current: CURRENT, forecast: null, observed: OBSERVED })
  assert.equal(v.observed.rows[0].label, '空气温度')
  assert.equal(v.observed.rows[1].valueText, '无数据')
  assert.equal(v.observed.stationName, '示例基地')
  assert.equal(view().weatherSectionView({ station_name: '示例基地', current: CURRENT, forecast: null, observed: { configured: false, items: [] } }).observed, null)
  assert.equal(view().weatherSectionView({ station_name: '示例基地', current: CURRENT, forecast: null }).observed, null)
  const fs = require('node:fs')
  const wxml = fs.readFileSync(path.join(root, 'unit/index.wxml'), 'utf8')
  const block = wxml.slice(wxml.indexOf('<template name="sec-WEATHER">'), wxml.indexOf('</template>', wxml.indexOf('<template name="sec-WEATHER">')))
  assert.match(block, /<weather-observed wx:if="\{\{s\.observed\}\}" value="\{\{s\.observed\}\}"\/>/)
  assert.ok(block.indexOf('weather-observed') < block.indexOf('s.current.locationTitle'), '实测在原来的天气上面')
  const json = JSON.parse(fs.readFileSync(path.join(root, 'unit/index.json'), 'utf8'))
  assert.equal(json.usingComponents['weather-observed'], '/components/weather-observed/index')
})

test('页面标题按类型：塘详情或地块详情', async () => {
  for (const [unit, title] of [[profile(), '塘详情'], [fieldUnit(), '地块详情']]) {
    const { page, wxCalls } = load(pond({ '/units/u1': unit }))
    page.onLoad({ unit_id: 'u1' })
    await page.onShow()
    assert.deepEqual(wxCalls.filter(c => c.name === 'setNavigationBarTitle').map(c => c.options.title), [title])
  }
})

test('一块读取失败不影响别的块', async () => {
  const { page } = load(pond({ '/units/u1/readings': Object.assign(new Error('读取失败'), { statusCode: 404 }), '/units/u1/devices': { available: true, items: [{ name: '1 号盒子', status: 'NORMAL', status_label: '正常', last_data_at: '2026-11-29T08:00:00+08:00', probes: [] }] } }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  assert.equal(page.data.sections.READINGS.state, 'error')
  assert.equal(page.data.sections.DEVICES.state, 'ready')
  assert.equal(page.data.sections.DEVICES.items[0].name, '1 号盒子')
  assert.equal(page.data.error, '')
})

test('recordsView 的转塘文字', () => {
  const v = view().recordsView({ cycles: [], events: { items: [
    { record_id: 'r1', event_type: 'TRANSFER', direction: 'OUT', other_units: ['3 号塘'], business_date: '2026-11-20', count: 100 },
    { record_id: 'r2', event_type: 'TRANSFER', direction: 'IN', other_units: ['其他塘'], business_date: '2026-11-21', count: 50 },
  ], next_cursor: null } })
  assert.equal(v.items[0].nameText, '转出到 3 号塘')
  assert.equal(v.items[1].nameText, '从 其他塘 转入')
})

test('aiView 没有 inputs 时不出依据', () => {
  const v = view().aiView({ available: true, analysis: { status: 'OK', level: 'LOW', analyzed_at: '2026-11-29T08:00:00+08:00', conclusion: '水质平稳', advice: '照常投喂', limitation: '', items: [{ key: 'tan', label: '总氨氮', value_text: '0.3', unit: 'mg/L', grade: 'ROUGH' }], inputs: null }, advice: [] })
  assert.equal(v.inputs.length, 0)
  assert.equal(v.disclaimer, 'AI 输出仅作参考')
  assert.equal(v.conclusion, '水质平稳')
})

test('点一路读数取它的曲线', async () => {
  const { page, calls } = load(pond())
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  await page.pickReading({ currentTarget: { dataset: { key: 'g1~c1' } } })
  assert.ok(calls.includes('/units/u1/readings/series?channel_key=g1~c1&range=24h'))
  assert.deepEqual(page.data.sections.READINGS.series.points, [6.1])
  await page.pickRange({ currentTarget: { dataset: { range: '7d' } } })
  await tick()
  assert.ok(calls.includes('/units/u1/readings/series?channel_key=g1~c1&range=7d'))
  assert.equal(page.data.sections.READINGS.range, '7d')
})

test('预警状态只有四种文字', () => {
  const rows = view().alertsView({ items: [
    { alert_id: 'a1', condition: 'ACTIVE', handling: 'NONE', display_state: 'OPEN' },
    { alert_id: 'a2', condition: 'ACTIVE', handling: 'CLAIMED', display_state: 'CLAIMED' },
    { alert_id: 'a3', condition: 'ACTIVE', handling: 'HANDLED', display_state: 'HANDLED' },
    { alert_id: 'a4', condition: 'RECOVERED', handling: 'HANDLED', display_state: 'RECOVERED' },
    { alert_id: 'a5', condition: 'CLOSED', handling: 'NONE', display_state: 'CLOSED' },
  ] }, 'u1').items
  assert.deepEqual(rows.map(a => a.stateText), ['进行中', '养殖方处理中', '养殖方处理中', '已恢复', '已结束'])
  // 已结束的预警不按严重程度上色：已恢复 ok、已关闭 muted
  assert.deepEqual(rows.map(a => a.tone), ['warn', 'warn', 'warn', 'ok', 'muted'])
})

test('塘详情“查看已结束的预警”带塘名', () => {
  assert.equal(view().alertsView({ items: [] }, 'u1', '3 号塘').endedUrl, '/insurer/alerts/index?unit_id=u1&unit_name=' + encodeURIComponent('3 号塘'))
  assert.equal(view().alertsView({ items: [] }, 'u1').endedUrl, '/insurer/alerts/index?unit_id=u1')
})

test('预警状态换算只有一份：塘详情、预警页和 shared.js 用的是同一个函数', () => {
  const state = require(path.join(root, 'alert-state.js'))
  assert.deepEqual(state.alertState({ condition: 'ACTIVE', severity: 'CRITICAL', handling: null }), { text: '进行中', tone: 'crit' })
  assert.deepEqual(state.alertState({ condition: 'CLOSED', severity: 'CRITICAL' }), { text: '已结束', tone: 'muted' })
  const fs = require('node:fs')
  for (const name of ['unit/view.js', 'alerts/view.js']) {
    const source = fs.readFileSync(path.join(root, name), 'utf8')
    assert.match(source, /require\('\.\.\/alert-state'\)/, name)
    assert.doesNotMatch(source, /'养殖方处理中'/, name)
  }
  assert.match(fs.readFileSync(path.join(root, 'shared.js'), 'utf8'), /alertState/)
})

test('档案：地块写“作物”，塘口写“品种”；曲线空值不变成 0', () => {
  assert.equal(view().profileView(profile({ unit_type: 'FIELD' })).speciesLabel, '作物')
  assert.equal(view().profileView(profile()).speciesLabel, '品种')
  assert.deepEqual(view().seriesView({ points: [{ v: null }, { v: '' }, { v: '6.1' }] }).points, [6.1])
})

test('打开报告不带保存菜单', async () => {
  const { page, wxCalls } = load(pond({ '/units/u1/documents': { available: true, reports: [{ report_id: 'r1', title: '11 月养殖报告', report_type: 'MONTHLY', date_from: '2026-11-01', date_to: '2026-11-30', updated_at: '2026-11-29T08:00:00+08:00', asset_id: 'a7' }], lab_documents: [] } }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  const docs = page.data.sections.DOCUMENTS
  assert.equal(docs.state, 'ready')
  assert.equal(docs.reports[0].title, '11 月养殖报告')
  await page.openDocument({ currentTarget: { dataset: { kind: 'reports', index: 0 } } })
  const open = wxCalls.find(c => c.name === 'openDocument')
  assert.ok(open, '应打开文档')
  assert.equal(open.options.showMenu, false)
  assert.equal(open.options.fileType, 'pdf')
  assert.equal(open.options.filePath, 'wxfile://tmp/a7')
})

test('没开照片时不请求照片', async () => {
  const { page, calls } = load(pond({ '/units/u1': profile({ categories: ALL.filter(c => c !== 'PHOTOS') }) }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  assert.ok(!calls.some(p => p.includes('/photos')))
  assert.ok(!page.data.order.includes('PHOTOS'))
  assert.equal(page.data.sections.PHOTOS, undefined)
})

test('看大图回来不整页重读；平常离开再回来重读内容，已下好的缩略图沿用、不闪回“读取中”', async () => {
  const photos = { items: [{ photo_id: 'p1', asset_id: 'b1', captured_at: '2026-11-29T08:00:00+08:00', capture_date: '2026-11-29' }], next_cursor: null }
  const { page, calls, wxCalls } = load(pond({ '/units/u1/photos': photos }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  for (let i = 0; i < 5; i++) await tick()
  const downloads = () => wxCalls.filter(c => c.name === 'downloadFile').length
  const before = calls.length, got = downloads()
  assert.equal(page.data.sections.PHOTOS.items[0].url, 'wxfile://tmp/b1')
  await page.previewPhoto({ currentTarget: { dataset: { id: 'p1' } } })
  page.onHide(); await page.onShow()
  for (let i = 0; i < 5; i++) await tick()
  assert.equal(calls.length, before)
  assert.equal(downloads(), got)
  assert.equal(page.data.sections.PHOTOS.items[0].url, 'wxfile://tmp/b1')
  page.onHide(); const back = page.onShow()
  await tick(); assert.equal(page.data.sections.PHOTOS.state, 'ready')
  await back
  for (let i = 0; i < 5; i++) await tick()
  assert.ok(calls.length > before && calls.filter(p => p === '/units/u1').length === 2)
  assert.equal(downloads(), got)
  assert.equal(page.data.sections.PHOTOS.items[0].url, 'wxfile://tmp/b1')
})

test('资料按分类分组：资质证照 / 检测报告 / 其他资料，分类名用资料分类功能的同一份映射，没分类按检测报告', () => {
  const { CATEGORY_LABELS } = require(path.join(root, '../services/lab-category.js'))
  const res = { available: true, reports: [], lab_documents: [
    { document_id: 'd1', asset_id: 'a1', title: '水质检测', content_type: 'application/pdf', updated_at: '2026-11-20T08:00:00+08:00', category: 'LAB_REPORT' },
    { document_id: 'd2', asset_id: 'a2', title: '营业执照', content_type: 'image/jpeg', updated_at: '2026-11-21T08:00:00+08:00', category: 'QUALIFICATION' },
    { document_id: 'd3', asset_id: 'a3', title: '旧资料', content_type: 'application/pdf', updated_at: '2026-11-22T08:00:00+08:00' },
    { document_id: 'd4', asset_id: 'a4', title: '', content_type: 'text/plain', updated_at: '2026-11-23T08:00:00+08:00', category: 'OTHER' },
    { document_id: 'd5', asset_id: 'a5', title: '怪分类', content_type: 'application/pdf', updated_at: '2026-11-24T08:00:00+08:00', category: 'WHATEVER' },
  ] }
  const docs = view().documentsView(res)
  assert.deepEqual(docs.labs.map(d => d.category), ['LAB_REPORT', 'QUALIFICATION', 'LAB_REPORT', 'OTHER', 'LAB_REPORT'])
  assert.deepEqual(docs.labs.map(d => d.categoryText), ['检测报告', '资质证照', '检测报告', '其他资料', '检测报告'])
  assert.equal(docs.labs[3].title, '其他资料', '没标题时用分类名')
  assert.deepEqual(docs.labGroups.map(g => [g.category, g.label]), [['QUALIFICATION', '资质证照'], ['LAB_REPORT', '检测报告'], ['OTHER', '其他资料']])
  for (const g of docs.labGroups) assert.equal(g.label, CATEGORY_LABELS[g.category])
  // 每条带回在平铺 labs 里的序号，点开时按序号取到的就是这一条
  for (const g of docs.labGroups) for (const item of g.items) assert.equal(docs.labs[item.index].id, item.id)
  assert.deepEqual(docs.labGroups[1].items.map(i => i.id), ['d1', 'd3', 'd5']); assert.equal(docs.labGroups[1].total, 3)
  // 只有某一类时只出这一组；全没有时不出组
  assert.deepEqual(view().documentsView({ reports: [], lab_documents: [res.lab_documents[1]] }).labGroups.map(g => g.category), ['QUALIFICATION'])
  assert.deepEqual(view().documentsView({ reports: [], lab_documents: [] }).labGroups, [])
})

test('分组后点开资料取到的是那一条（按平铺序号）', async () => {
  const { page, wxCalls } = load(pond({ '/units/u1/documents': { available: true, reports: [], lab_documents: [
    { document_id: 'd1', asset_id: 'a1', title: '水质检测', content_type: 'application/pdf', updated_at: '2026-11-20T08:00:00+08:00', category: 'LAB_REPORT' },
    { document_id: 'd2', asset_id: 'a2', title: '营业执照', content_type: 'image/jpeg', updated_at: '2026-11-21T08:00:00+08:00', category: 'QUALIFICATION' },
  ] } }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  const docs = page.data.sections.DOCUMENTS
  assert.equal(docs.labGroups[0].label, '资质证照')
  const first = docs.labGroups[0].items[0]
  await page.openDocument({ currentTarget: { dataset: { kind: 'labs', index: first.index } } })
  const preview = wxCalls.find(c => c.name === 'previewImage')
  assert.ok(preview, '营业执照是图片，应大图预览')
  assert.equal(preview.options.urls[0], 'wxfile://tmp/a2')
  assert.equal(preview.options.showmenu, false)
})

test('塘详情资料块按分类分组显示，不再统一写“检测资料”', () => {
  const fs = require('node:fs')
  const wxml = fs.readFileSync(path.join(root, 'unit/index.wxml'), 'utf8')
  const block = wxml.slice(wxml.indexOf('<template name="sec-DOCUMENTS">'), wxml.indexOf('</template>', wxml.indexOf('<template name="sec-DOCUMENTS">')))
  assert.match(block, /wx:for="\{\{s\.labGroups\}\}"/)
  assert.match(block, /\{\{group\.label\}\}/)
  assert.match(block, /data-index="\{\{item\.index\}\}"/)
  assert.doesNotMatch(block, /<view class="u-sub">检测资料<\/view>/)
})

// 地块的“报告和检测资料”：先是氮磷钾化验值卡片，下面是资料分组；化验值读失败只影响卡片。
const NUTRIENTS = {
  available: true, sampled_on: '2026-12-01', institution: '示例检测中心',
  document_id: '00000000-0000-4000-8000-000000000011', asset_id: '00000000-0000-4000-8000-000000000012',
  stale: false, basis: '全国第二次土壤普查养分分级',
  items: [
    { code: 'N', element: '氮', name: '碱解氮', value_text: '85', unit: 'mg/kg', grade: 4, grade_label: '四级偏低', hint: '氮偏低，建议补充氮肥，具体用量请农技人员确定' },
    { code: 'P', element: '磷', name: '有效磷', value_text: '22.5', unit: 'mg/kg', grade: 2, grade_label: '二级较丰富', hint: '磷含量充足' },
    { code: 'K', element: '钾', name: '速效钾', value_text: null, unit: 'mg/kg', grade: null, grade_label: null, hint: '这次化验没有这一项' },
  ],
}
const DOCS = { available: true, reports: [], lab_documents: [{ document_id: 'd1', asset_id: 'a1', title: '土壤化验', content_type: 'application/pdf', updated_at: '2026-12-02T08:00:00+08:00', category: 'LAB_REPORT' }] }

test('地块开了报告和检测资料：读资料和化验值，显示卡片', async () => {
  const { page, calls } = load(pond({ '/units/u1': fieldUnit({ categories: ['PROFILE', 'DOCUMENTS'] }), '/units/u1/soil-nutrients': NUTRIENTS, '/units/u1/documents': DOCS }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  assert.deepEqual(calls.sort(), ['/units/u1', '/units/u1/documents', '/units/u1/soil-nutrients'])
  const section = page.data.sections.DOCUMENTS
  assert.equal(section.state, 'ready')
  assert.equal(section.nutrients.cells[0].gradeLabel, '四级偏低')
  assert.equal(section.nutrients.basisText, '依据：全国第二次土壤普查养分分级')
  assert.equal(section.showReports, false)
  assert.equal(section.labGroups[0].items[0].title, '土壤化验')
})

test('地块化验值读失败：卡片写“化验值读取失败”，资料照常显示', async () => {
  const { page } = load(pond({ '/units/u1': fieldUnit({ categories: ['PROFILE', 'DOCUMENTS'] }), '/units/u1/soil-nutrients': Object.assign(new Error('读取失败'), { statusCode: 500 }), '/units/u1/documents': DOCS }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  const section = page.data.sections.DOCUMENTS
  assert.equal(section.state, 'ready')
  assert.equal(section.nutrients.error, '化验值读取失败')
  assert.equal(section.nutrients.available, false)
  assert.equal(section.labs.length, 1)
})

test('地块一次化验都没有：卡片写“还没有化验数据”', async () => {
  const { page } = load(pond({ '/units/u1': fieldUnit({ categories: ['PROFILE', 'DOCUMENTS'] }) }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  assert.equal(page.data.sections.DOCUMENTS.nutrients.empty, '还没有化验数据')
})

test('塘口不读化验值', async () => {
  const { page, calls } = load(pond({ '/units/u1': profile({ categories: ['PROFILE', 'DOCUMENTS'] }) }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  assert.ok(!calls.includes('/units/u1/soil-nutrients'))
  assert.equal(page.data.sections.DOCUMENTS.showReports, true)
  assert.equal(page.data.sections.DOCUMENTS.nutrients, null)
})

test('查看化验单：走保险这边的原件下载，按文件头打开且不带保存菜单', async () => {
  const { page, calls, wxCalls } = load(pond({ '/units/u1': fieldUnit({ categories: ['PROFILE', 'DOCUMENTS'] }), '/units/u1/soil-nutrients': NUTRIENTS, '/units/u1/documents': DOCS }))
  global.wx.getFileSystemManager = () => ({ readFile: o => o.success({ data: Uint8Array.from(Buffer.from('%PDF', 'latin1')).buffer }) })
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  await page.openNutrients({ detail: { assetId: NUTRIENTS.asset_id } })
  const download = wxCalls.find(c => c.name === 'downloadFile')
  assert.ok(download.options.url.includes('/insurer/media/' + NUTRIENTS.asset_id + '/download'))
  const open = wxCalls.find(c => c.name === 'openDocument')
  assert.ok(open, '化验单是 PDF，应打开文档')
  assert.equal(open.options.fileType, 'pdf')
  assert.equal(open.options.showMenu, false)
  assert.equal(page.data.sections.DOCUMENTS.opening, '')
  assert.ok(!calls.some(p => p.includes('/access') && !p.includes(NUTRIENTS.asset_id)))
})

test('地块资料块：卡片在资料列表上面，地块不出“养殖报告”小标题', () => {
  const fs = require('node:fs')
  const wxml = fs.readFileSync(path.join(root, 'unit/index.wxml'), 'utf8')
  const block = wxml.slice(wxml.indexOf('<template name="sec-DOCUMENTS">'), wxml.indexOf('</template>', wxml.indexOf('<template name="sec-DOCUMENTS">')))
  assert.match(block, /<soil-nutrients wx:if="\{\{s\.nutrients\}\}"[^>]*bind:open="openNutrients"/)
  assert.ok(block.indexOf('soil-nutrients') < block.indexOf('s.labGroups'), '卡片在资料列表上面')
  assert.match(block, /<block wx:if="\{\{s\.showReports\}\}">\s*<view class="u-sub">养殖报告<\/view>/)
  const json = JSON.parse(fs.readFileSync(path.join(root, 'unit/index.json'), 'utf8'))
  assert.equal(json.usingComponents['soil-nutrients'], '/components/soil-nutrients/index')
})

test('气象站实测读不到：写“气象站实测暂时读不到”，不写“还没有读数”，天气其余照常', () => {
  const v = view().weatherSectionView({ station_name: '示例基地', current: CURRENT, forecast: { state: 'CONFIGURATION_REQUIRED', items: [] }, observed: { configured: true, items: [], error: true } })
  assert.equal(v.observed.error, '气象站实测暂时读不到')
  assert.equal(v.observed.empty, '')
  assert.deepEqual(v.observed.rows, [])
  assert.notEqual(v.current.statusText, '')
  assert.deepEqual(v.forecast, [])
})

test('单位是“—”或空白的读数不带单位（土壤 pH 等），地块读数和气象站实测都一样', () => {
  const r = view().readingsView({ items: [
    { channel_key: 'g1~c1', metric_name: '土壤pH', value_text: '5.6', unit: '—' },
    { channel_key: 'g1~c2', metric_name: '土壤湿度', value_text: '24.6', unit: '%VWC' },
    { channel_key: 'g1~c3', metric_name: '土壤电导率', value_text: '0.12', unit: '  ' },
  ] }, 'FIELD')
  assert.deepEqual(r.items.map(i => i.unit), ['', '%VWC', ''])
  assert.equal(view().readingsView({ items: [{ channel_key: 'g1~c1', metric_name: 'pH', value_text: '7.6', unit: '—' }] }).items[0].unit, '—', '塘口照旧')
  const w = view().weatherSectionView({ station_name: '示例基地', current: CURRENT, forecast: null, observed: { configured: true, station_name: '示例基地', items: [
    { code: 'wind_dir', label: '风向', value_text: '东南', unit: null, observed_at: '2026-12-05T14:59:30+08:00', state: 'AVAILABLE' },
    { code: 'humidity', label: '相对湿度', value_text: '68', unit: '%', observed_at: '2026-12-05T14:59:30+08:00', state: 'AVAILABLE' },
    { code: 'light', label: '光照强度', value_text: '1200', unit: '—', observed_at: '2026-12-05T14:59:30+08:00', state: 'AVAILABLE' },
  ] } })
  assert.deepEqual(w.observed.rows.map(row => [row.label, row.unit]), [['风向', ''], ['相对湿度', '%'], ['光照强度', '']])
})

// 第 4 期：地块的预警（土壤 + 所在基地的天气）和种植记录
test('种植记录一行：类型、时间、用料、几张照片', () => {
  const { plantingLine } = view()
  assert.equal(plantingLine({ type_label: '打药', material_name: '波尔多液', material_amount: '2 公斤', photo_count: 3 }),
    '打药 · 波尔多液 2 公斤 · 3 张照片')
  assert.equal(plantingLine({ type_label: '巡园', material_name: null, material_amount: null, photo_count: 0 }), '巡园')
})

const PLANT = { record_id: 'p1', type_label: '施肥', occurred_at: '2026-12-03T01:30:00Z', note: '树盘撒施', material_name: '复合肥', material_amount: '25 公斤', photo_count: 2, recorder_name: '示例成员乙' }
test('地块开了预警和种植记录：土壤预警、基地天气预警、种植记录都显示，照片只写张数', async () => {
  const soil = { alert_id: 'a1', unit_id: 'u1', unit_name: '荔枝一区', station_name: '东平基地', metric_name: '土壤湿度', unit: '%', severity: 'WARNING', condition: 'ACTIVE', handling: 'NONE', display_state: 'ACTIVE', last_value: 15.2, opened_at: '2026-12-03T08:00:00+08:00', title: '土壤预警', place: null }
  const rain = { alert_id: 'a2', unit_id: 'u1', unit_name: null, station_name: '东平基地', metric_name: '雨量', unit: 'mm', severity: 'CRITICAL', condition: 'ACTIVE', handling: 'NONE', display_state: 'ACTIVE', last_value: 120, opened_at: '2026-12-03T09:00:00+08:00', title: '暴雨预警', place: '东平基地（全基地）' }
  const { page, calls } = load(pond({
    '/units/u1': fieldUnit({ categories: ['PROFILE', 'ALERTS', 'RECORDS'] }),
    '/units/u1/alerts?state=open': { available: true, items: [rain, soil], next_cursor: null },
    '/units/u1/records': { available: true, cycles: [], daily: [], events: { items: [], next_cursor: null }, planting: { items: [PLANT], next_cursor: 'c2' } },
    '/units/u1/records?planting_cursor=c2': { available: true, cycles: [], daily: [], events: { items: [], next_cursor: null }, planting: { items: [{ ...PLANT, record_id: 'p2', type_label: '巡园', material_name: null, material_amount: null, photo_count: 0, note: null }], next_cursor: null } },
  }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  const alerts = page.data.sections.ALERTS
  assert.equal(alerts.items[0].title, '暴雨预警')
  assert.equal(alerts.items[0].placeText, '东平基地（全基地）')
  assert.equal(alerts.items[1].title, '土壤湿度')
  assert.equal(alerts.items[1].placeText, '')
  const records = page.data.sections.RECORDS
  assert.equal(records.title, '种植记录')
  assert.equal(records.state, 'ready')
  assert.equal(records.items[0].line, '施肥 · 复合肥 25 公斤 · 2 张照片')
  assert.equal(records.items[0].timeText, '2026-12-03 09:30')
  assert.equal(records.items[0].note, '树盘撒施')
  assert.ok(!JSON.stringify(records).includes('photo_id'), '不出可点的照片')
  assert.equal(records.all, true)
  // “查看全部”：同一个页面只看这一块，按种植的游标接着取，不读别的块
  page.onLoad({ unit_id: 'u1', section: 'RECORDS' })
  calls.length = 0
  await page.onShow()
  await page.onReachBottom()
  assert.deepEqual(calls, ['/units/u1', '/units/u1/records', '/units/u1/records?planting_cursor=c2'])
  assert.deepEqual(page.data.list.items.map(i => i.id), ['p1', 'p2'])
  assert.equal(page.data.list.foot.state, 'end')
  const wxml = require('node:fs').readFileSync(path.join(root, 'unit/index.wxml'), 'utf8')
  const block = wxml.slice(wxml.indexOf('<template name="sec-RECORDS">'), wxml.indexOf('</template>', wxml.indexOf('<template name="sec-RECORDS">')))
  assert.ok(!/<image/.test(block), '种植记录块没有图片')
})

test('地块种植记录读取失败只影响这一块；塘口记录块标题仍是养殖记录', async () => {
  const { page } = load(pond({ '/units/u1': fieldUnit({ categories: ['PROFILE', 'RECORDS'] }), '/units/u1/records': new Error('读取失败') }))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  assert.equal(page.data.sections.RECORDS.state, 'error')
  assert.equal(page.data.sections.RECORDS.title, '种植记录')
  const pondPage = load(pond()).page
  pondPage.onLoad({ unit_id: 'u1' })
  await pondPage.onShow()
  assert.equal(pondPage.data.sections.RECORDS.title, '养殖记录')
})

test('每块先露几条，“查看全部”打开同一页的那一块，回来不重读', async () => {
  const photo = i => ({ photo_id: 'p' + i, asset_id: 'b' + i, capture_date: '2026-11-' + String(28 - i % 3).padStart(2, '0') })
  const more = { '/units/u1/photos': { items: Array.from({ length: 30 }, (_, i) => photo(i)), next_cursor: 'c1' }, '/units/u1/photos?cursor=c1': { items: Array.from({ length: 5 }, (_, i) => photo(30 + i)), next_cursor: null },
    '/units/u1/records': { cycles: [], events: { items: Array.from({ length: 30 }, (_, i) => ({ record_id: 'r' + i, event_type: 'FEED', feed_kg: 5, business_date: '2026-11-20' })), next_cursor: 'e1' } },
    '/units/u1/documents': { reports: Array.from({ length: 5 }, (_, i) => ({ report_id: 'q' + i, asset_id: 'x' + i, title: '报告' + i, updated_at: '2026-11-0' + (i + 1) + 'T00:00:00Z' })), lab_documents: DOCS.lab_documents } }
  const { page, calls, wxCalls } = load(pond(more))
  page.onLoad({ unit_id: 'u1' })
  await page.onShow()
  for (let i = 0; i < 20; i++) await tick()
  const { PHOTOS, RECORDS } = page.data.sections, downloads = () => wxCalls.filter(c => c.name === 'downloadFile').length
  assert.deepEqual([PHOTOS.items.length, PHOTOS.all, RECORDS.items.length, RECORDS.all], [9, true, 5, true])
  assert.equal(downloads(), 9, '只下画出来的')
  page.openAll({ currentTarget: { dataset: { code: 'DOCUMENTS', group: 'REPORT' } } })
  assert.equal(wxCalls.at(-1).options.url, '/insurer/unit/index?unit_id=u1&section=DOCUMENTS&group=REPORT')
  const before = calls.length
  page.onHide(); await page.onShow(); assert.equal(calls.length, before)

  const all = load(pond(more))
  all.page.onLoad({ unit_id: 'u1', section: 'PHOTOS' })
  await all.page.onShow(); await all.page.onReachBottom()
  assert.deepEqual(all.calls, ['/units/u1', '/units/u1/photos', '/units/u1/photos?cursor=c1'])
  const sent = [], setData = all.page.setData
  all.page.setData = function (patch) { sent.push(...Object.keys(patch)); return setData.call(this, patch) }
  for (let i = 0; i < 80; i++) await tick()
  assert.equal(all.page.data.list.items.filter(item => item.url).length, 35)
  assert.ok(sent.every(key => /^list\.items\[\d+\]\.(url|failed)$/.test(key)), '下好一张只动自己那一格')

  const docs = load(pond(more))
  docs.page.onLoad({ unit_id: 'u1', section: 'DOCUMENTS', group: 'REPORT' })
  await docs.page.onShow()
  assert.deepEqual(docs.page.data.list.items.map(item => item.title), ['报告4', '报告3', '报告2', '报告1', '报告0'])
  await docs.page.openDocument({ currentTarget: { dataset: { id: 'q3' } } })
  assert.equal(docs.wxCalls.find(c => c.name === 'openDocument').options.filePath, 'wxfile://tmp/x3')
})
