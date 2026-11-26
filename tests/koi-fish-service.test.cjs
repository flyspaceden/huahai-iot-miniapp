// 鱼档案接口封装（方法 + 路径）和列表显示换算。
const test = require('node:test')
const assert = require('node:assert/strict')
const fish = require('../miniprogram/services/koi-fish.js')

// 只记下发出的方法、路径和请求体的假 f。
function fake() {
  const sent = []
  const query = values => '?' + Object.keys(values).filter(k => values[k] !== '' && values[k] !== undefined).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(values[k])).join('&')
  return { sent, query, uuid: () => 'uuid-1', api: { get: path => { sent.push(['GET', path]); return Promise.resolve({}) }, post: (path, body) => { sent.push(['POST', path, body]); return Promise.resolve({}) } } }
}

test('每个接口的方法和路径', async () => {
  const f = fake(), a = fish.api
  await a.options(f)
  await a.list(f, { status: 'GONE', unitId: 'u 1', q: 'K-0' })
  await a.list(f, {})
  await a.create(f, { code: 'K-1' })
  await a.detail(f, 'f/1')
  await a.updateProfile(f, 'f1', { code: 'K-1' })
  await a.move(f, 'f1', { unit_id: 'u2' })
  await a.setStatus(f, 'f1', { status: 'SOLD' })
  await a.addShow(f, 'f1', { show_name: '全日本' })
  await a.voidShow(f, 's1', 'c1')
  await a.voidPhoto(f, 'p1', 'c2')
  await a.setLength(f, 'p1', { length_cm: 48 })
  await a.deleteFish(f, 'f1', { command_id: 'c3', confirm_code: 'K-1' })
  assert.deepEqual(f.sent.map(x => x[0] + ' ' + x[1]), [
    'GET /koi/fish-options',
    'GET /koi/fish?status=GONE&unit_id=u%201&q=K-0',
    'GET /koi/fish',
    'POST /koi/fish',
    'GET /koi/fish/f%2F1',
    'POST /koi/fish/f1/profile',
    'POST /koi/fish/f1/moves',
    'POST /koi/fish/f1/status',
    'POST /koi/fish/f1/shows',
    'POST /koi/fish-shows/s1/voids',
    'POST /koi/fish-photos/p1/voids',
    'POST /koi/fish-photos/p1/length',
    'POST /koi/fish/f1/deletion',
  ])
  assert.deepEqual(f.sent[9][2], { command_id: 'c1' })
  assert.deepEqual(f.sent[10][2], { command_id: 'c2' })
  assert.deepEqual(f.sent[12][2], { command_id: 'c3', confirm_code: 'K-1' })
  assert.equal(fish.photoPath('f/1'), '/koi/fish/f%2F1/photos')
  assert.equal(fish.MAX_PHOTO_BYTES, 20000000)
})

test('fishLine：四种缺项组合和停用鱼池', () => {
  const full = { birth_year: 2025, sex: 'FEMALE', unit_name: '1号锦鲤池', unit_active: true, latest_length_cm: 48 }
  assert.equal(fish.fishLine(full), '2025 年生 · 雌 · 1号锦鲤池 · 体长 48 cm')
  assert.equal(fish.fishLine({ ...full, birth_year: null }), '雌 · 1号锦鲤池 · 体长 48 cm')
  assert.equal(fish.fishLine({ ...full, sex: null, latest_length_cm: null }), '2025 年生 · 1号锦鲤池')
  assert.equal(fish.fishLine({ unit_name: '2号池', unit_active: true, sex: 'MALE', latest_length_cm: 30.5 }), '雄 · 2号池 · 体长 30.5 cm')
  assert.equal(fish.fishLine({ ...full, unit_active: false }), '2025 年生 · 雌 · 1号锦鲤池（已停用） · 体长 48 cm')
})

test('fishTitle、thumbOf、photoCaption', () => {
  assert.equal(fish.fishTitle({ code: 'K-012', variety_label: '紅白' }), 'K-012 · 紅白')
  assert.equal(fish.thumbOf({ asset_id: 'a1', thumb_asset_id: 't1' }), 't1')
  assert.equal(fish.thumbOf({ asset_id: 'a1', thumb_asset_id: null }), 'a1')
  // 2026-10-31T20:00Z 是北京时间 11 月 1 日
  assert.deepEqual(fish.photoCaption({ taken_at: '2026-10-31T20:00:00Z', length_cm: 48 }), { date: '2026/11', note: '48 cm' })
  assert.deepEqual(fish.photoCaption({ taken_at: '2026-03-02T08:00:00+08:00', length_cm: null }), { date: '2026/03', note: '' })
})

test('list 带鱼池、品种、分批参数；0 也带上，空值和非法值不带', async () => {
  const f = fake(), a = fish.api
  await a.list(f, { status: 'KEEPING', unitId: 'p1', variety: 'KOHAKU', q: 'K', offset: 0, limit: 50 })
  await a.list(f, { status: 'ALL', offset: 50, limit: 50 })
  await a.list(f, { variety: '', offset: -1, limit: 0 })
  assert.deepEqual(f.sent.map(x => x[1]), [
    '/koi/fish?status=KEEPING&unit_id=p1&variety=KOHAKU&q=K&offset=0&limit=50',
    '/koi/fish?status=ALL&offset=50&limit=50',
    '/koi/fish',
  ])
})

test('鱼列表的鱼池按公司记住；记下的鱼池不在选项里时回到全部并清掉记忆', () => {
  const stored = new Map()
  globalThis.wx = { getStorageSync: k => stored.get(k), setStorageSync: (k, v) => stored.set(k, v) }
  try {
    fish.rememberFishPool('org-a', 'p2')
    fish.rememberFishPool('org-b', 'p9')
    assert.equal(stored.get('koi:fish-pool:org-a'), 'p2')
    assert.equal(fish.savedFishPool('org-a'), 'p2')
    assert.equal(fish.savedFishPool('org-c'), '')
    assert.equal(fish.checkFishPool('org-a', 'p2', [{ unit_id: 'p1' }, { unit_id: 'p2' }]), 'p2')
    assert.equal(stored.get('koi:fish-pool:org-a'), 'p2')
    assert.equal(fish.checkFishPool('org-a', 'p2', [{ unit_id: 'p1' }]), '')
    assert.equal(fish.savedFishPool('org-a'), '')
    assert.equal(fish.savedFishPool('org-b'), 'p9')
    assert.equal(fish.checkFishPool('org-a', '', [{ unit_id: 'p1' }]), '')
  } finally { delete globalThis.wx }
})
