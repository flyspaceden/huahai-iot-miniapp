// 我的塘页面：卡片展示、表单校验、经离线队列保存、拍照带塘。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')

function load(farm) {
  let definition
  global.Page = def => { definition = def }
  global.wx = { showToast() {}, navigateTo() {}, stopPullDownRefresh() {} }
  const target = path.resolve(__dirname, '../miniprogram/pages/ponds/index.js')
  const original = Module._load
  Module._load = function (request, parent, ...rest) {
    if (request === '../../services/farm') return farm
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

function farmStub(board) {
  const added = [], photos = [], saved = {}
  return {
    added, photos, saved,
    tab() {}, requireCompany: () => true, permissions: () => ({ 'production.feed': true }),
    displayError: e => e.message,
    session: { snapshot: () => ({ userId: 'me', organizationId: 'org1', generation: 1 }), load: (key, fallback) => (key in saved ? saved[key] : key === 'bootstrap' ? { species: [{ species_id: 'sp1', name: '草鱼' }] } : fallback), save: (key, value) => { saved[key] = value } },
    queue: { add: item => { added.push(item); return item }, synchronize: async () => {}, list: () => [], subscribe: () => () => {} },
    api: { get: async () => board },
    capturePhotos: async options => { photos.push(options) },
  }
}

const pick = (page, values) => page.changeList({ currentTarget: { dataset: { list: 'cards' } }, detail: { type: 'pick', values } })

const board = { items: [
  { unit_id: 'u1', name: '1号塘', responsible: true, today: { feed_kg: '25.000', mortality_count: null },
    cycle: { cycle_id: 'c1', species: '草鱼', days: 20, opening_balance: true, stock: { count: '2000', weight_kg: '250.0', basis: 'ESTIMATED' } } },
  { unit_id: 'u2', name: '2号塘', responsible: false, today: { feed_kg: null, mortality_count: null }, cycle: null },
] }

test('卡片：估算存量带“约”，默认只看我负责的塘', async () => {
  const page = load(farmStub(board))
  await page.onShow()
  assert.equal(page.data.cards.items.length, 1)
  assert.equal(page.data.cards.items[0].stock, '约 2,000 尾 / 250 公斤')
  assert.equal(page.data.cards.items[0].today, '今天：喂料 25 公斤 · 死鱼 —')
  pick(page, { show: '' })
  assert.equal(page.data.cards.items.length, 2)
  assert.equal(page.data.cards.items[1].line, '空塘，未在养')
  assert.equal(page.data.cards.bar.tabs.length, 1, '塘少时也能切回“我负责的”')
})

test('塘多时分批画；“今天没喂”喂完就离开，已往下看的条数和条件都留着；没画出来的塘也能记', async () => {
  const many = { items: Array.from({ length: 45 }, (_, i) => ({ unit_id: 'u' + (45 - i), station_id: i % 2 ? 'a' : 'b', name: (45 - i) + '号塘', responsible: false, today: { feed_kg: null }, cycle: { cycle_id: 'c' + (45 - i), days: 3 } })) }
  const farm = farmStub(many), page = load(farm)
  farm.saved.bootstrap = { stations: [{ station_id: 'a', name: '东基地' }, { station_id: 'b', name: '西基地' }] }
  await page.onShow()
  assert.deepEqual(page.data.cards.items.map(c => c.name).slice(0, 3), ['1号塘', '2号塘', '3号塘'])
  assert.equal(page.data.cards.items.length, 20)
  assert.deepEqual(page.data.cards.bar.groups[0].options.map(o => o.label), ['东基地', '西基地'])
  pick(page, { show: 'unfed' }); page.onReachBottom()
  assert.equal(page.data.cards.items.length, 40)
  page.openSheet({ currentTarget: { dataset: { kind: 'FEED', unit: 'u45' } } })
  assert.equal(page.data.sheet.name, '45号塘')
  page.input({ currentTarget: { dataset: { field: 'feed' } }, detail: { value: '膨化料' } })
  page.input({ currentTarget: { dataset: { field: 'kg' } }, detail: { value: '5' } })
  many.items[44].today.feed_kg = '5.000'
  await page.save()
  assert.equal(page.data.cards.items.length, 40)
  assert.equal(page.data.cards.items[0].name, '2号塘')
  assert.equal(page.data.cards.bar.total, '44 口')
})

test('喂料只填饲料和公斤，经离线队列保存并记住上次用量', async () => {
  const farm = farmStub(board)
  const page = load(farm)
  await page.onShow()
  page.openSheet({ currentTarget: { dataset: { kind: 'FEED', unit: 'u1' } } })
  page.input({ currentTarget: { dataset: { field: 'feed' } }, detail: { value: '膨化料' } })
  page.input({ currentTarget: { dataset: { field: 'kg' } }, detail: { value: '18.5' } })
  await page.save()
  assert.equal(farm.added.length, 1)
  assert.equal(farm.added[0].path, '/production/events')
  assert.deepEqual(farm.added[0].payload.feed_items, [{ feed_name: '膨化料', quantity_kg: '18.5' }])
  assert.equal(farm.added[0].payload.cycle_id, 'c1')
  assert.match(farm.added[0].payload.occurred_at, /\+08:00$/)
  assert.deepEqual(farm.saved['pond-last-feed:u1'], { name: '膨化料', kg: '18.5' })
  page.openSheet({ currentTarget: { dataset: { kind: 'FEED', unit: 'u1' } } })
  assert.equal(page.data.form.feed, '膨化料')
  assert.equal(page.data.form.kg, '18.5')
})

test('漏填时直接提示，不进队列', async () => {
  const farm = farmStub(board)
  const page = load(farm)
  await page.onShow()
  page.openSheet({ currentTarget: { dataset: { kind: 'MORTALITY', unit: 'u1' } } })
  await page.save()
  assert.equal(page.data.sheetError, '尾数和重量至少填一个')
  assert.equal(farm.added.length, 0)
})

test('期初建账标估算并带日期和规格', async () => {
  const farm = farmStub(board)
  const page = load(farm)
  await page.onShow()
  page.openSheet({ currentTarget: { dataset: { kind: 'OPENING', unit: 'u2' } } })
  page.input({ currentTarget: { dataset: { field: 'count' } }, detail: { value: '3000' } })
  page.input({ currentTarget: { dataset: { field: 'size' } }, detail: { value: '5' } })
  page.dayChange({ detail: { value: '2026-09-10' } })
  await page.save()
  assert.deepEqual(farm.added[0].payload, {
    event_type: 'STOCK', unit_id: 'u2', species_id: 'sp1', occurred_at: '2026-09-10T08:00:00+08:00',
    opening_balance: true, measurement_basis: 'ESTIMATED', count: '3000', fish_per_jin: '5',
  })
})

test('拍照带上这口塘', async () => {
  const farm = farmStub(board)
  const page = load(farm)
  await page.photo({ currentTarget: { dataset: { unit: 'u1' } } })
  assert.deepEqual(farm.photos, [{ source: 'camera', category: 'NORMAL', unitId: 'u1' }])
})

test('过期响应：先发的慢读取晚到时不能盖掉后发的结果', async () => {
  const farm = farmStub(board)
  const gates = []
  farm.api.get = () => new Promise(resolve => gates.push(resolve))
  const page = load(farm)
  const first = page.reload()
  const second = page.reload()
  gates[1]({ items: [board.items[1]] })
  await second
  gates[0](board)
  await first
  assert.deepEqual(page.data.cards.items.map(c => c.unit_id), ['u2'], '旧读取晚到不覆盖')
  assert.notEqual(page.data.cards.foot.state, 'loading')
  // 旧读取失败晚到：也不能把错误盖到新结果上
  const rejects = []
  farm.api.get = () => new Promise((resolve, reject) => { gates.push(resolve); rejects.push(reject) })
  const third = page.reload(), fourth = page.reload()
  gates[3]({ items: [board.items[1]] }); await fourth
  rejects[0](new Error('网络超时')); await third
  assert.equal(page.data.error, '')
  assert.deepEqual(page.data.cards.items.map(c => c.unit_id), ['u2'])
})
