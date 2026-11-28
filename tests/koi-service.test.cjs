// 锦鲤鱼池看板的显示换算（纯函数，无需小程序运行时）。
const test = require('node:test')
const assert = require('node:assert/strict')
const { tileView, levelView, boardView, recallPoolFrom, api, sortPools, filterPools, poolStatus, groupAlertText, POOL_SEARCH_THRESHOLD, riskView } = require('../miniprogram/services/koi.js')

const pick = v => ({ valueText: v.valueText, pillText: v.pillText, tone: v.tone, hint: v.hint })

test('levelView 档位到文字和色调', () => {
  assert.deepEqual(levelView('GREAT'), { text: '优秀', tone: 'ok' })
  assert.deepEqual(levelView('OK'), { text: '正常', tone: 'info' })
  assert.deepEqual(levelView('WARN'), { text: '注意', tone: 'warn' })
  assert.deepEqual(levelView('DANGER'), { text: '危险', tone: 'crit' })
  assert.deepEqual(levelView(null), { text: '', tone: 'muted' })
})

test('tileView 各种状态', () => {
  assert.deepEqual(pick(tileView({ key:'do', name:'溶解氧', unit:'mg/L', state:'OK', level:'OK', value_text:'6.8', source:'PROBE' })),
    { valueText:'6.8', pillText:'正常', tone:'info', hint:'' })
  assert.deepEqual(pick(tileView({ key:'cyano', name:'蓝绿藻', unit:'cells/mL', state:'NOT_CONNECTED', state_text:'未接入', level:null })),
    { valueText:'—', pillText:'未接入', tone:'muted', hint:'' })
  assert.equal(tileView({ key:'ec', state:'OK', level:null, value_text:'410' }).pillText, '不评级')
  assert.equal(tileView({ key:'nitrite', state:'OK', level:'GREAT', value_text:'0.03', source:'MANUAL' }).hint, '手工')
  const t = tileView({ key:'do', name:'溶解氧', unit:'mg/L', state:'STALE', state_text:'数据已停更', level:null, value_text:'6.1' })
  assert.deepEqual([t.key, t.name, t.unit, t.valueText, t.pillText], ['do', '溶解氧', 'mg/L', '—', '数据已停更'])
})

test('recallPool 记的鱼池没了就取第一个', () => {
  assert.equal(recallPoolFrom('gone', [{ unit_id:'a' }, { unit_id:'b' }]), 'a')
  assert.equal(recallPoolFrom('b', [{ unit_id:'a' }, { unit_id:'b' }]), 'b')
  assert.equal(recallPoolFrom('x', []), null)
  assert.equal(recallPoolFrom(null, [{ unit_id:'a' }]), 'a')
})

test('boardView 分组、摘要、提示', () => {
  const v = boardView({
    summary: { date:'2026-11-26', text:'水质平稳。', source:'AI', generated_at:'2026-11-26T07:30:00+08:00' },
    notices: [{ key:'kh', level:'DANGER', text:'KH 40 mg/L，偏离建议范围，pH 可能不稳。' }, { key:'temp', level:'OK', text:'低温期，少喂或停喂。' }],
    groups: [{ key:'core', title:'核心指标', items:[{ key:'do', name:'溶解氧', state:'OK', level:'OK', value_text:'6.8' }] },
      { key:'manual', title:'手工测试', items:[] }],
  })
  assert.deepEqual(v.groups.map(g => [g.key, g.title, g.hint, g.tiles.length]), [['core', '核心指标', '探头自动监测', 1], ['manual', '手工测试', '试剂盒测完填数', 0]])
  assert.equal(v.groups[0].tiles[0].pillText, '正常')
  assert.equal(v.summary.text, '水质平稳。')
  assert.equal(v.summary.ai, true)
  assert.equal(v.summary.timeText, '07:30')
  // 低温（越冬）提示是 OK 级，不算故障，用蓝色；WARN/DANGER 才用警示色
  assert.deepEqual(v.notices.map(n => [n.key, n.tone]), [['kh', 'crit'], ['temp', 'info']])
  assert.equal(boardView({ notices: [{ key: 'gh', level: 'WARN', text: 'x' }] }).notices[0].tone, 'warn')
  assert.equal(boardView({ summary:{ text:'规则摘要', source:'RULE' }, groups:[] }).summary.ai, false)
  const empty = boardView({})
  assert.equal(empty.summary, null)
  assert.deepEqual(empty.groups, [])
  assert.deepEqual(empty.notices, [])
})

test('api 路径（公司前缀由 api.js 自动加）', async () => {
  const calls = []
  const f = { uuid: () => 'cmd-1', query: values => '?' + Object.keys(values).map(k => k + '=' + encodeURIComponent(values[k])).join('&'),
    api: { get: async p => { calls.push(['GET', p]); return { items: [] } }, post: async (p, body) => { calls.push(['POST', p, body]); return {} } } }
  await api.pools(f)
  await api.board(f, 'u1')
  await api.indicator(f, 'u1', 'do', '7d')
  await api.submitManual(f, 'u1', { command_id:'c', indicator:'kh', value:80, measured_at:'t' })
  await api.manualList(f, 'u1', 'kh')
  await api.voidManual(f, 'r1')
  assert.deepEqual(calls.map(c => c[0] + ' ' + c[1]), [
    'GET /koi/pools', 'GET /units/u1/koi/board', 'GET /units/u1/koi/indicators/do?range=7d',
    'POST /units/u1/koi/manual-readings', 'GET /units/u1/koi/manual-readings?indicator=kh&limit=20', 'POST /koi/manual-readings/r1/voids'])
  assert.equal(calls[3][2].indicator, 'kh')
  assert.ok(calls[5][2].command_id)
})

test('“正常”蓝色 pill 对比度够（AA 4.5:1），令牌两处一致', () => {
  const lum = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  const css = require('node:fs').readFileSync(`${__dirname}/../miniprogram/app.wxss`, 'utf8')
  const tok = n => css.match(new RegExp(`--${n}:(#[0-9A-Fa-f]{6})`))[1]
  assert.ok(ratio(tok('info'), tok('info-weak')) >= 4.5)
  // 提示条文字和底色（14px 正文）都要 ≥4.5:1
  assert.ok(ratio(tok('warn-strong'), tok('warn-weak')) >= 4.5)
  assert.ok(ratio(tok('crit-strong'), tok('crit-weak')) >= 4.5)
  const wxss = require('node:fs').readFileSync(`${__dirname}/../miniprogram/components/koi-home/index.wxss`, 'utf8')
  assert.doesNotMatch(wxss, /#[0-9A-Fa-f]{3,8}\b|rgba?\(/)
  assert.match(wxss, /\.koi-notice-warn\{background:var\(--warn-weak\);color:var\(--warn-strong\)\}/)
  assert.match(wxss, /\.koi-notice-crit\{background:var\(--crit-weak\);color:var\(--crit-strong\)\}/)
  assert.match(wxss, /\.koi-notice-info\{background:var\(--info-weak\);color:var\(--info\)\}/)
  assert.match(css, /\.pill-info\{background:var\(--info-weak\);color:var\(--info\)\}/)
  const tokens = require('../miniprogram/styles/tokens')
  assert.equal(tokens.info, tok('info'))
  assert.equal(tokens['info-weak'], tok('info-weak'))
  for (const n of ['warn-weak', 'crit-weak', 'crit-strong']) assert.equal(tokens[n], tok(n))
})

test('摘要还没有时的说明：核心指标没有探头读数时说要接上探头，有探头读数时照常说还没生成', () => {
  const core = source => ({ key: 'core', title: '核心指标', items: [{ key: 'do', name: '溶解氧', state: source ? 'OK' : 'NOT_CONNECTED', level: source ? 'OK' : null, source }] })
  assert.equal(boardView({ summary: null, groups: [core(null)] }).summaryHint, '每天 6 点后生成，接上探头才有')
  assert.equal(boardView({ summary: null, groups: [core('MANUAL')] }).summaryHint, '每天 6 点后生成，接上探头才有')
  assert.equal(boardView({ summary: null, groups: [core('PROBE')] }).summaryHint, '今天的摘要还没生成')
  assert.equal(boardView({ summary: { text: '水质平稳。', source: 'RULE' }, groups: [core(null)] }).summaryHint, '')
})

test('sortPools：危险>注意>正常，同档保持原顺序，不改原数组', () => {
  const list = [
    { unit_id: 'a', warn: 0, danger: 0 }, { unit_id: 'b', warn: 2, danger: 0 }, { unit_id: 'c', warn: 0, danger: 1 },
    { unit_id: 'd', warn: 0, danger: 0 }, { unit_id: 'e', warn: 5, danger: 2 }, { unit_id: 'f', warn: 1, danger: 0 }]
  const copy = JSON.parse(JSON.stringify(list))
  assert.deepEqual(sortPools(list).map(p => p.unit_id), ['c', 'e', 'b', 'f', 'a', 'd'])
  assert.deepEqual(list, copy)
  assert.notEqual(sortPools(list), list)
  assert.deepEqual(sortPools(null), [])
})

test('poolStatus / filterPools', () => {
  assert.deepEqual(poolStatus({ warn: 3, danger: 2 }), { text: '2 项危险', tone: 'crit' })
  assert.deepEqual(poolStatus({ warn: 3, danger: 0 }), { text: '3 项注意', tone: 'warn' })
  assert.deepEqual(poolStatus({}), { text: '正常', tone: 'muted' })
  const pools = [{ name: 'A区一号' }, { name: 'b区二号' }, { name: 'B区三号' }]
  assert.deepEqual(filterPools(pools, '  b区 ').map(p => p.name), ['b区二号', 'B区三号'])
  assert.deepEqual(filterPools(pools, '').length, 3)
  assert.deepEqual(filterPools(pools, '四号'), [])
  assert.equal(POOL_SEARCH_THRESHOLD, 8)
})

test('groupAlertText：危险、注意、两者都有、都没有', () => {
  const t = tone => ({ tone })
  assert.equal(groupAlertText([t('crit'), t('crit'), t('info')]), '2 项危险')
  assert.equal(groupAlertText([t('warn'), t('ok')]), '1 项注意')
  assert.equal(groupAlertText([t('crit'), t('warn'), t('warn')]), '1 项危险 · 2 项注意')
  assert.equal(groupAlertText([t('ok'), t('info'), t('muted')]), '')
  assert.equal(groupAlertText([]), '')
  assert.equal(groupAlertText(undefined), '')
})

// ---- 病害风险提示 ----
const NOTE = '根据水质条件给出的环境线索，不是诊断。'
const w = (entry, name) => ({ entry, name, text: '水温 20℃ 处于高发温度段，同时溶解氧（注意）', reasons: [{ key: 'do', level: 'WARN' }] })

test('riskView：5 条需留意只显示 3 条，其余记在 moreWatch；有需留意时季节提醒说“另外 N 种”', () => {
  const v = riskView({ version: 1, watch: [w('khv', '锦鲤疱疹病毒病'), w('gill', '烂鳃病'), w('a', 'A'), w('b', 'B'), w('c', 'C')], season: [{ entry: 'ich', name: '小瓜虫' }, { entry: 'd', name: 'D' }], temp_text: '20', note: NOTE }, true)
  assert.deepEqual(v.watch.map(x => x.entry), ['khv', 'gill', 'a'])
  assert.deepEqual({ ...v.watch[0] }, { entry: 'khv', name: '锦鲤疱疹病毒病', text: '水温 20℃ 处于高发温度段，同时溶解氧（注意）' })
  assert.equal(v.moreWatch, 2)
  assert.deepEqual(v.rest.map(x => x.entry), ['b', 'c'])
  assert.equal(v.seasonText, '当前水温处于另外 2 种病害的高发温度段')
  assert.equal(v.has, true)
})

test('riskView：只有季节提醒时 seasonText 带水温', () => {
  const v = riskView({ watch: [], season: [{ entry: 'ich', name: '小瓜虫' }, { entry: 'd', name: 'D' }, { entry: 'e', name: 'E' }], temp_text: '20', note: NOTE }, false)
  assert.equal(v.seasonText, '当前水温 20℃，处于 3 种病害的高发温度段')
  assert.deepEqual(v.season.map(x => ({ ...x })), [{ entry: 'ich', name: '小瓜虫' }, { entry: 'd', name: 'D' }, { entry: 'e', name: 'E' }])
  assert.equal(v.watch.length, 0)
  assert.equal(v.moreWatch, 0)
  assert.equal(v.has, true)
})

test('riskView：缺失 / null / 非对象 → 全空、has 为假', () => {
  for (const x of [null, undefined, 'x', 3, []]) {
    const v = riskView(x, true)
    assert.deepEqual(v, { watch: [], rest: [], moreWatch: 0, season: [], seasonText: '', note: '', has: false })
  }
  const none = riskView({ watch: [], season: [], temp_text: null, note: NOTE }, true)
  assert.equal(none.has, false)
  assert.equal(none.seasonText, '')
})

test('riskView：note 原样透传', () => {
  assert.equal(riskView({ watch: [w('khv', 'K')], season: [], temp_text: '20', note: NOTE }, true).note, NOTE)
  assert.equal(riskView({ watch: [w('khv', 'K')], season: [] }, true).note, '')
})
