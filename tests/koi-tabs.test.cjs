// 锦鲤公司底部菜单是“鱼池”“我的鱼”“我的”；水产公司菜单与改动前完全一样。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { visibleTabs, businessTypeOf } = require('../miniprogram/services/permissions.js')

const ALL = { 'photos.read': true, 'structure.unit.read': true }
const CAPS = {}

test('水产公司的菜单不变', () => {
  const before = visibleTabs(ALL, true, CAPS, false)
  assert.deepEqual(visibleTabs(ALL, true, CAPS, false, 'AQUACULTURE'), before)
  assert.deepEqual(before.map(t => t.text), ['工作台', '我的塘', '照片', '我的'])
})

test('水产公司四项与改动前逐项相同（水产不变）', () => {
  assert.deepEqual(visibleTabs(ALL, true, CAPS, false, 'AQUACULTURE'), [
    { id: 0, pagePath: '/pages/home/index', text: '工作台' },
    { id: 1, pagePath: '/pages/ponds/index', text: '我的塘' },
    { id: 2, pagePath: '/pages/gallery/index', text: '照片' },
    { id: 3, pagePath: '/pages/user/index', text: '我的' },
  ])
})

test('锦鲤公司是鱼池、我的鱼、我的', () => {
  assert.deepEqual(visibleTabs(ALL, true, CAPS, false, 'KOI').map(t => [t.id, t.text]), [[0, '鱼池'], [2, '我的鱼'], [3, '我的']])
  assert.deepEqual(visibleTabs(ALL, true, CAPS, false, 'KOI').map(t => t.icon), ['koi-pool', 'koi-fish', '3'])
  assert.equal(visibleTabs(ALL, true, CAPS, false, 'KOI')[1].pagePath, '/pages/gallery/index')
})

test('类型缺失或不认识按水产处理', () => {
  assert.equal(businessTypeOf({}), 'AQUACULTURE')
  assert.equal(businessTypeOf(undefined), 'AQUACULTURE')
  assert.equal(businessTypeOf({ organization: { business_type: 'PIG' } }), 'AQUACULTURE')
  assert.equal(businessTypeOf({ organization: { business_type: 'KOI' } }), 'KOI')
})

test('底栏按公司类型取菜单，图标用 item.icon，有水波图标', () => {
  const dir = path.join(__dirname, '../miniprogram')
  const bar = fs.readFileSync(path.join(dir, 'custom-tab-bar/index.js'), 'utf8')
  assert.match(bar, /businessTypeOf\(bootstrap\)/)
  const wxml = fs.readFileSync(path.join(dir, 'custom-tab-bar/index.wxml'), 'utf8')
  assert.match(wxml, /nav-\{\{item\.icon \|\| item\.id\}\}/)
  const wxss = fs.readFileSync(path.join(dir, 'custom-tab-bar/index.wxss'), 'utf8')
  assert.match(wxss, /\.nav-koi-pool/)
  assert.match(wxss, /\.nav-koi-fish/)
  const farm = fs.readFileSync(path.join(dir, 'services/farm.js'), 'utf8')
  assert.match(farm, /isScreenViewer\(bootstrap\),businessTypeOf\(bootstrap\)\)/)
})

test('没有 photos.read 的锦鲤成员看不到“我的鱼”', () => {
  assert.deepEqual(visibleTabs({ 'structure.unit.read': true }, true, CAPS, false, 'KOI').map(t => t.text), ['鱼池', '我的'])
  assert.deepEqual(visibleTabs({ 'photos.submit': true }, true, CAPS, false, 'KOI').map(t => t.text), ['鱼池', '我的'])
})

test('锦鲤公司只看大屏或还没进公司时也看不到“我的鱼”', () => {
  assert.deepEqual(visibleTabs(ALL, true, CAPS, true, 'KOI').map(t => t.text), ['鱼池', '我的'])
  assert.deepEqual(visibleTabs(ALL, false, CAPS, false, 'KOI').map(t => t.text), ['鱼池', '我的'])
})
