const assert = require('node:assert/strict'), test = require('node:test'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const clock = require('../miniprogram/services/record-time')
const filename = path.resolve(__dirname, '../miniprogram/components/time-only-picker/index.js')
function component(properties = {}) {
  let definition
  class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : ['2026-10-21T22:30:00Z'])) } }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Date: FixedDate, Component: value => { definition = value }, require: name => require(path.resolve(path.dirname(filename), name)) }, { filename })
  const c = { ...definition.methods, properties: { value: '03:30', timeZone: 'Asia/Shanghai', disabled: false, ...properties }, data: structuredClone(definition.data), events: [], setData(value) { Object.assign(this.data, value) }, triggerEvent(name, detail) { this.events.push({ name, detail: structuredClone(detail) }) } }
  definition.lifetimes.attached.call(c)
  return { c, definition, props(value) { const changed = Object.keys(value).filter(key => value[key] !== c.properties[key]); Object.assign(c.properties, value); for (const [names, observer] of Object.entries(definition.observers)) if (names.split(',').some(key => changed.includes(key))) observer.call(c) } }
}
test('所有日期/时分控件注册大字轮面板，四个页面时分保持原字段与北京时间', () => {
  const root = path.resolve(__dirname, '../miniprogram')
  for (const name of ['date-only-picker', 'time-only-picker', 'record-time']) {
    const config = require(path.join(root, 'components', name, 'index.json')), wxml = fs.readFileSync(path.join(root, 'components', name, 'index.wxml'), 'utf8')
    assert.equal(config.usingComponents['large-wheel-picker'], '/components/large-wheel-picker/index'); assert(!/<picker\b/.test(wxml)); assert(wxml.includes('context-key=')); assert(wxml.includes('trigger-label='))
  }
  for (const name of ['alertBaselineEdit', 'alertSimulation']) {
    const wxml = fs.readFileSync(path.join(root, 'pages', name, 'index.wxml'), 'utf8'), tags = wxml.match(/<time-only-picker\b[^>]*>/g)
    assert.equal(tags.length, 2)
    for (const field of ['startTime', 'endTime']) { const tag = tags.find(row => row.includes('data-field="' + field + '"')); assert(tag.includes('value="{{' + field + '}}"')); assert(tag.includes('bindchange="input"')); assert(tag.includes('time-zone="Asia/Shanghai"')); assert(tag.includes('disabled=')); assert(tag.includes('pending')); assert(tag.includes('saving')) }
  }
})
test('打开和滚动不提交；取消后重开读原值，显式确认只发HH:mm', () => {
  const { c } = component(); c.open(); assert.deepEqual(Array.from(c.data.timeIndexes), [3, 30]); c.columnChange({ detail: { column: 0, value: 4 } }); assert.equal(c.events.length, 0); c.cancel(); c.confirm({ detail: { value: [4, 30] } }); assert.equal(c.events.length, 0)
  c.open(); assert.deepEqual(Array.from(c.data.timeIndexes), [3, 30]); c.confirm({ detail: { value: [4, 31] } }); assert.deepEqual(c.events, [{ name: 'change', detail: { value: '04:31' } }]); c.confirm({ detail: { value: [4, 31] } }); assert.equal(c.events.length, 1)
})
test('未修改时分由原父逻辑保留完整ISO、秒、小数和偏移', () => {
  const raw = '2026-10-22T03:30:17.123456+08:00', { c } = component()
  c.triggerEvent = (name, detail) => { assert.equal(name, 'change'); assert.equal(clock.replaceTime(raw, detail.value, 'Asia/Shanghai'), raw) }
  c.open(); c.confirm({ detail: { value: [3, 30] } })
})
test('父时区拒绝夏令时缺口后，重开仍读父属性，不保留被拒绝草稿', () => {
  const raw = '2026-03-08T00:30:17-05:00', { c } = component({ value: '00:30', timeZone: 'America/New_York' })
  c.triggerEvent = (name, detail) => assert.throws(() => clock.replaceTime(raw, detail.value, 'America/New_York'), /跳过/)
  c.open(); c.confirm({ detail: { value: [2, 30] } }); c.open(); assert.deepEqual(Array.from(c.data.timeIndexes), [0, 30])
})
test('禁用、值/时区变更、隐藏及销毁使晚确认失效', () => {
  for (const props of [{ disabled: true }, { value: '05:00' }, { timeZone: 'America/New_York' }]) { const h = component(); h.c.open(); h.props(props); h.c.confirm({ detail: { value: [4, 30] } }); assert.equal(h.c.events.length, 0) }
  for (const kind of ['hide', 'detach']) { const { c, definition } = component(); c.open(); (kind === 'hide' ? definition.pageLifetimes.hide : definition.lifetimes.detached).call(c); c.confirm({ detail: { value: [4, 30] } }); assert.equal(c.events.length, 0) }
})
test('不同原始瞬间即使显示相同时分，旧弹层也不能套到新记录', () => {
  const h = component({ contextKey: '2026-10-22T03:30:17+08:00' }); h.c.open()
  h.props({ contextKey: '2026-10-23T03:30:17+08:00' }); h.c.confirm({ detail: { value: [4, 30] } }); assert.equal(h.c.events.length, 0)
  const wxml = fs.readFileSync(path.resolve(__dirname, '../miniprogram/components/record-time/index.wxml'), 'utf8')
  assert(/<time-only-picker[^>]*context-key="\{\{value\+'\|'\+timeZone\}\}"/.test(wxml))
})
test('越界、缺列、非整数不提交，错误原值不可选', () => {
  for (const value of [null, [], new Array(2), Object.assign(new Array(2), { 0: 3 }), [24, 0], [-1, 30], [3, 60], [3, '30'], [3, 1.5], [3, 30, 0]]) { const { c } = component(); c.open(); c.confirm({ detail: { value } }); assert.equal(c.events.length, 0); assert(c.data.error) }
  for (const value of ['24:00', '03:60', '3:30', 'bad']) { const { c } = component({ value }); assert.equal(c.data.canPick, false); c.open(); c.confirm({ detail: { value: [3, 30] } }); assert.equal(c.events.length, 0) }
})
test('空值仅预定位所示时区当前时分，取消仍空，未知时区不猜', () => {
  for (const [timeZone, expected] of [['Asia/Shanghai', [6, 30]], ['America/New_York', [18, 30]]]) { const { c } = component({ value: '', timeZone }); assert.deepEqual(Array.from(c.data.timeIndexes), expected); c.open(); c.cancel(); assert.equal(c.properties.value, ''); assert.equal(c.events.length, 0) }
  const { c } = component({ value: '', timeZone: 'Mars/Unknown' }); assert.equal(c.data.canPick, false); assert.equal(c.events.length, 0)
})
