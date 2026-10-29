const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const clock = require('../miniprogram/services/record-time')
const raw = '2026-10-16T08:30:27.123456+08:00'
const rejects = (fn, code) => assert.throws(fn, error => error.reason_code === code)

const shanghai = clock.inspect(raw, 'Asia/Shanghai', { deviceTimeZone: 'America/New_York' })
assert.equal(shanghai.date, '2026-10-16'); assert.equal(shanghai.time, '08:30'); assert.equal(shanghai.basis, 'STATION'); assert(shanghai.zoneLabel.includes('北京时间')); assert.equal(shanghai.zone, 'Asia/Shanghai')
assert.equal(clock.replaceDate(raw, '2026-10-16', 'Asia/Shanghai'), raw)
assert.equal(clock.replaceTime(raw, '08:30', 'Asia/Shanghai'), raw)
assert.equal(clock.advanced(raw), raw)
assert.equal(clock.replaceDate(raw, '2026-10-17', 'Asia/Shanghai'), '2026-10-17T00:30:27.123456Z', 'change date preserves local hour/minute/second/fraction')
assert.equal(clock.replaceTime(raw, '00:05', 'Asia/Shanghai'), '2026-10-15T16:05:27.123456Z', 'change hour/minute preserves date and original precision across UTC midnight')
assert.equal(clock.replaceTime('2026-10-16T08:30:27+08:00', '00:00', 'Asia/Shanghai'), '2026-10-15T16:00:27Z')
const phone = clock.inspect(raw, '', { deviceTimeZone: 'America/New_York' })
assert.equal(phone.basis, 'PHONE'); assert.equal(phone.date, '2026-10-15'); assert.equal(phone.time, '20:30'); assert(phone.zoneLabel.includes('手机时间'))
assert.equal(clock.replaceTime(raw, '21:00', '', { deviceTimeZone: 'America/New_York' }), '2026-10-16T01:00:27.123456Z')
assert.equal(clock.inspect('2026-10-16T00:00:00Z', 'Asia/Kathmandu').time, '05:45')
assert.equal(clock.replaceTime('2026-10-16T00:00:00Z', '06:00', 'Asia/Kathmandu'), '2026-10-16T00:15:00Z')
assert.equal(clock.inspect('2026-10-16T16:00:00Z', 'Asia/Shanghai').time, '00:00')

rejects(() => clock.replaceDate('2026-03-07T02:30:17-05:00', '2026-03-08', 'America/New_York'), 'TIME_LOCAL_GAP')
rejects(() => clock.replaceTime('2026-03-08T00:30:17-05:00', '02:30', 'America/New_York'), 'TIME_LOCAL_GAP')
rejects(() => clock.replaceTime('2026-11-01T00:30:17-04:00', '01:30', 'America/New_York'), 'TIME_LOCAL_AMBIGUOUS')
const knownFold = '2026-11-01T01:30:17.250-04:00'
assert.equal(clock.replaceTime(knownFold, '01:30', 'America/New_York'), knownFold, 'unchanged explicit instant is never guessed or rewritten')
assert.equal(clock.advanced('2026-11-01T01:30:17-04:00'), '2026-11-01T01:30:17-04:00')
assert.equal(clock.advanced('2026-11-01T01:30:17-05:00'), '2026-11-01T01:30:17-05:00')
rejects(() => clock.replaceDate('2026-03-28T01:30:00Z', '2026-03-29', 'Europe/London'), 'TIME_LOCAL_GAP')
rejects(() => clock.replaceDate('2026-10-24T01:30:00+01:00', '2026-10-25', 'Europe/London'), 'TIME_LOCAL_AMBIGUOUS')
rejects(() => clock.replaceDate('2026-04-04T01:45:00+11:00', '2026-04-05', 'Australia/Lord_Howe'), 'TIME_LOCAL_AMBIGUOUS')
rejects(() => clock.replaceDate('2026-10-03T02:15:00+10:30', '2026-10-04', 'Australia/Lord_Howe'), 'TIME_LOCAL_GAP')
rejects(() => clock.replaceDate('2011-12-29T12:00:00-10:00', '2011-12-30', 'Pacific/Apia'), 'TIME_LOCAL_GAP')

assert.equal(clock.inspect(raw, 'Mars/Unknown').canPick, false)
assert.equal(clock.inspect(raw, 'Asia/Shanghai', { intl: null }).canPick, false)
assert.equal(clock.inspect(raw, '', { intl: null }).basis, 'PHONE')
assert.equal(clock.inspect(raw, 'Asia/Shanghai', { intl: null }).value, raw)
assert(clock.inspect(raw, 'Asia/Shanghai', { intl: null }).warning.includes('原时间已保留'))
rejects(() => clock.replaceDate(raw, '2026-10-17', 'Asia/Shanghai', { intl: null }), 'TIME_ZONE_UNAVAILABLE')
const noParts = { DateTimeFormat: function () { return { resolvedOptions: () => ({ timeZone: 'UTC' }) } } }
assert.equal(clock.inspect(raw, 'Asia/Shanghai', { intl: noParts }).canPick, false)
for (const invalid of ['2026-02-30T08:30:00+08:00', '2026-10-16T08:30:00', '2026-10-16T24:00:00Z', '2026-10-16T08:30:00+25:00', '', 'not a time']) rejects(() => clock.advanced(invalid), 'TIME_VALUE_INVALID')
rejects(() => clock.replaceDate(raw, '2026-02-30', 'Asia/Shanghai'), 'TIME_DATE_INVALID')
rejects(() => clock.replaceTime(raw, '24:00', 'Asia/Shanghai'), 'TIME_CLOCK_INVALID')

const componentPath = path.join(__dirname, '../miniprogram/components/record-time')
function component(properties = {}, helper = clock) {
  let definition
  class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : ['2026-10-20T04:05:06.789Z'])) } }
  vm.runInNewContext(fs.readFileSync(path.join(componentPath, 'index.js'), 'utf8'), { Component: value => { definition = value }, require: name => name.endsWith('/record-time') ? helper : require(path.resolve(componentPath, name)), Date: FixedDate })
  const instance = { properties: { value: raw, timeZone: 'Asia/Shanghai', stationName: '一号基地', disabled: false, ...properties }, data: structuredClone(definition.data), events: [], updates: [],
    setData(values) {
      assert(!Object.prototype.hasOwnProperty.call(values, 'value'), 'value observer must never write its own property and loop')
      this.updates.push(values)
      for (const [key, value] of Object.entries(values)) {
        const column = /^dateRange\[(\d+)\]$/.exec(key)
        if (column) this.data.dateRange[+column[1]] = value
        else this.data[key] = value
      }
    },
    triggerEvent(name, detail) { this.events.push({ name, value: detail.value }) } }
  Object.assign(instance, definition.methods); definition.lifetimes.attached.call(instance)
  return { instance, definition }
}
{
  const { instance: c, definition } = component()
  assert.equal(c.events.length, 0); assert.equal(c.data.date, '2026-10-16')
  c.dateOpen(); c.dateChange({ detail: { value: [2025, 9, 15] } }); c.timeChange({ detail: { value: '08:30' } }); assert.equal(c.events.length, 0)
  assert.equal(c.currentValue, raw, 'same displayed Shanghai day confirms without native date-string parsing or changing offset/fraction')
  c.dateOpen(); c.dateChange({ detail: { value: [2025, 9, 16] } }); c.timeChange({ detail: { value: '00:10' } })
  assert.equal(c.events[0].value, '2026-10-17T00:30:27.123456Z'); assert.equal(c.events[1].value, '2026-10-16T16:10:27.123456Z')
  c.now(); assert.equal(c.events.at(-1).value, '2026-10-20T04:05:06.789Z')
  const count = c.events.length; c.properties.value = '2026-10-21T10:20:30+08:00'; c.properties.timeZone = 'America/New_York'; definition.observers['value,timeZone'].call(c)
  assert.equal(c.events.length, count, 'property and timezone changes never emit or alter the instant')
  assert.equal(c.currentValue, c.properties.value); assert.equal(c.data.advancedDraft, c.properties.value)
}
{
  const { instance: c } = component({ value: '2024-01-31T08:30:27.123456+08:00' })
  const initial = c.currentValue, yearColumn = c.data.dateRange[0]
  assert.equal(yearColumn.length, 9999); assert.equal(yearColumn[0], '0001年'); assert.equal(yearColumn.at(-1), '9999年')
  c.dateOpen(); c.dateColumnChange({ detail: { column: 1, value: 1 } })
  assert.equal(c.data.dateRange[2].length, 29); assert.deepEqual(Array.from(c.data.dateIndexes), [2023, 1, 28])
  c.dateColumnChange({ detail: { column: 0, value: 2024 } })
  assert.equal(c.data.dateRange[2].length, 28); assert.deepEqual(Array.from(c.data.dateIndexes), [2024, 1, 27])
  assert.equal(c.currentValue, initial); assert.equal(c.events.length, 0, 'rolling any column only edits picker draft')
  c.dateCancel(); assert.deepEqual(Array.from(c.data.dateIndexes), [2023, 0, 30]); assert.equal(c.data.dateRange[2].length, 31)
  c.dateOpen(); c.dateColumnChange({ detail: { column: 1, value: 1 } }); c.dateChange({ detail: { value: Array.from(c.data.dateIndexes) } })
  assert.equal(c.currentValue, '2024-02-29T00:30:27.123456Z'); assert.equal(c.events.length, 1)
  assert.equal(c.data.dateRange[0], yearColumn, 'year text is reused rather than retransmitted')
  for (const update of c.updates) {
    assert(!Object.keys(update).some(key => key === 'dateRange' || /^dateRange\[[01]\]$/.test(key)), 'setData never resends year/month columns')
    assert(Buffer.byteLength(JSON.stringify(update)) < 2000, 'each interaction only sends small view/day/index changes')
  }
}
{
  const { instance: c } = component({ value: '2000-02-29T12:00:00Z', timeZone: 'UTC' })
  for (const [year, expectedDays] of [[1900, 28], [2000, 29], [1, 28], [9999, 28]]) {
    c.dateOpen(); c.dateColumnChange({ detail: { column: 0, value: year - 1 } })
    assert.equal(c.data.dateRange[2].length, expectedDays, 'Gregorian month length including 0–99 years must use UTC calendar')
  }
  c.dateChange({ detail: { value: [9998, 1, 27] } }); assert.equal(c.currentValue, '9999-02-28T12:00:00Z')
  c.dateOpen(); c.dateChange({ detail: { value: [0, 1, 27] } }); assert.equal(c.currentValue, '0001-02-28T12:00:00Z')
}
{
  const { instance: c } = component()
  for (const value of [null, [], '2026-10-16', [2025, 9], [2025, 9, 15, 0], [-1, 9, 15], [9999, 9, 15], [2025, -1, 15], [2025, 12, 15], [2025, 9, -1], [2025, 9, 31], [2025, 1, 28], [2025.5, 9, 15], [2025, '9', 15], [2025, 9, NaN]]) {
    c.dateOpen(); c.dateChange({ detail: { value } }); assert.equal(c.currentValue, raw); assert.equal(c.events.length, 0); assert(c.data.error)
  }
  const indexes = JSON.stringify(c.data.dateIndexes)
  for (const detail of [{ column: -1, value: 0 }, { column: 3, value: 0 }, { column: 1.5, value: 0 }, { column: 0, value: 9999 }, { column: 1, value: 12 }, { column: 2, value: 31 }, { column: 0, value: -1 }, { column: 0, value: '2025' }, {}]) {
    c.dateOpen(); c.dateColumnChange({ detail }); assert.equal(JSON.stringify(c.data.dateIndexes), indexes); assert.equal(c.currentValue, raw); assert.equal(c.events.length, 0)
  }
}
{
  const { instance: c, definition } = component()
  c.dateOpen(); c.dateColumnChange({ detail: { column: 1, value: 10 } })
  c.properties.timeZone = 'America/New_York'; definition.observers['value,timeZone'].call(c)
  assert.deepEqual(Array.from(c.data.dateIndexes), [2025, 9, 14]); assert.equal(c.events.length, 0)
  c.dateChange({ detail: { value: [2025, 10, 15] } }); assert.equal(c.currentValue, raw); assert.equal(c.events.length, 0, 'old open picker cannot change new display context')
  c.dateOpen(); c.dateColumnChange({ detail: { column: 2, value: 13 } })
  c.properties.value = '2027-02-10T08:30:00+08:00'; definition.observers['value,timeZone'].call(c)
  assert.deepEqual(Array.from(c.data.dateIndexes), [2026, 1, 8]); assert.equal(c.data.dateRange[2].length, 28)
  c.dateColumnChange({ detail: { column: 1, value: 3 } }); c.dateChange({ detail: { value: [2025, 9, 13] } })
  assert.equal(c.currentValue, c.properties.value); assert.equal(c.events.length, 0)
  c.dateCancel(); c.dateOpen(); c.dateChange({ detail: { value: Array.from(c.data.dateIndexes) } })
  assert.equal(c.currentValue, c.properties.value); assert.equal(c.events.length, 0)
}
{
  const { instance: c, definition } = component()
  c.dateChange({ detail: { value: [2025, 9, 16] } }); assert.equal(c.events.length, 0, 'an unopened picker cannot send a change')
  c.dateOpen(); c.dateColumnChange({ detail: { column: 2, value: 16 } })
  c.properties.value = '2027-02-10T08:30:00+08:00'; definition.observers['value,timeZone'].call(c)
  c.properties.value = raw; definition.observers['value,timeZone'].call(c)
  c.dateChange({ detail: { value: [2025, 9, 16] } })
  assert.equal(c.currentValue, raw); assert.equal(c.events.length, 0, 'A→B→A values cannot revive an old picker generation')
  c.dateOpen(); c.properties.timeZone = 'America/New_York'; definition.observers['value,timeZone'].call(c)
  c.properties.timeZone = 'Asia/Shanghai'; definition.observers['value,timeZone'].call(c)
  c.dateChange({ detail: { value: [2025, 9, 16] } }); assert.equal(c.currentValue, raw); assert.equal(c.events.length, 0, 'A→B→A timezone also invalidates the old popup')
  c.dateOpen(); c.dateColumnChange({ detail: { column: 2, value: 16 } }); c.dateCancel()
  c.dateChange({ detail: { value: [2025, 9, 16] } }); assert.equal(c.currentValue, raw); assert.equal(c.events.length, 0, 'late confirmation after cancel is discarded')
  c.dateOpen(); c.dateChange({ detail: { value: [2025, 9, 15] } }); assert.equal(c.currentValue, raw); assert.equal(c.events.length, 0)
}
{
  const { instance: c } = component({ value: '2026-03-07T02:30:17-05:00', timeZone: 'America/New_York' })
  c.dateOpen(); c.dateChange({ detail: { value: [2025, 2, 7] } })
  assert.equal(c.currentValue, '2026-03-07T02:30:17-05:00'); assert.equal(c.events.length, 0); assert(c.data.error.includes('跳过'))
  assert.deepEqual(Array.from(c.data.dateIndexes), [2025, 2, 6])
}
{
  const draft = JSON.parse(JSON.stringify({ occurred_at: raw, time_zone: 'Asia/Shanghai' }))
  const { instance: restored, definition } = component({ value: draft.occurred_at, timeZone: draft.time_zone })
  assert.equal(restored.currentValue, raw); assert.equal(restored.events.length, 0, 'offline draft recreation preserves the original timestamp without a write')
  restored.properties.timeZone = 'America/New_York'; definition.observers['value,timeZone'].call(restored)
  assert.equal(restored.currentValue, raw); assert.equal(restored.data.date, '2026-10-15'); assert.equal(restored.events.length, 0, 'changing display context never shifts the draft instant')
}
{
  const { instance: c } = component({ disabled: true }), before = JSON.stringify(c.data)
  c.dateOpen(); c.dateColumnChange({ detail: { column: 1, value: 1 } }); c.dateCancel(); c.dateChange({ detail: { value: [2025, 9, 16] } }); c.timeChange({ detail: { value: '11:00' } }); c.now(); c.toggleAdvanced(); c.advancedInput({ detail: { value: '2026-10-20T04:00:00Z' } }); c.applyAdvanced(); c.commit('2026-10-20T04:00:00Z')
  assert.equal(JSON.stringify(c.data), before); assert.equal(c.events.length, 0)
}
{
  const { instance: c } = component({ value: '2026-03-08T00:30:17-05:00', timeZone: 'America/New_York' })
  c.timeChange({ detail: { value: '02:30' } }); assert.equal(c.events.length, 0); assert(c.data.error.includes('跳过')); assert.equal(c.data.advancedOpen, true)
  c.advancedInput({ detail: { value: '2026-03-08T03:30:17-04:00' } }); c.applyAdvanced(); assert.equal(c.events[0].value, '2026-03-08T03:30:17-04:00')
  c.advancedInput({ detail: { value: '2026-03-08 03:30' } }); c.applyAdvanced(); assert.equal(c.events.length, 1); assert(c.data.error)
}
{
  const fallback = { ...clock, inspect: (value, zone) => clock.inspect(value, zone, { intl: null }) }
  const { instance: c } = component({}, fallback)
  assert.equal(c.data.canPick, false); assert.equal(c.data.advancedOpen, true); assert.equal(c.currentValue, raw); assert.equal(c.events.length, 0)
  c.advancedInput({ detail: { value: '2026-11-01T01:30:17-05:00' } }); c.applyAdvanced(); assert.equal(c.events[0].value, '2026-11-01T01:30:17-05:00')
}
const wxml = fs.readFileSync(path.join(componentPath, 'index.wxml'), 'utf8')
assert(!wxml.includes('mode="date"'), 'native date mode parses YYYY-MM-DD through the phone timezone')
assert(/<large-wheel-picker[^>]*range="{{dateRange}}"[^>]*value="{{dateIndexes}}"[^>]*bindopen="dateOpen"[^>]*bindcolumnchange="dateColumnChange"[^>]*bindchange="dateChange"[^>]*bindcancel="dateCancel"/.test(wxml))
assert(/<time-only-picker[^>]*value="{{time}}"[^>]*bindchange="timeChange"/.test(wxml))
for (const tag of wxml.matchAll(/<(button|large-wheel-picker|time-only-picker|input)\b([^>]*)>/g)) {
  assert(tag[2].includes('disabled="{{disabled}}"'), tag[1] + ' must follow disabled')
  assert(tag[2].includes("disabled ? 'time-disabled' : ''"), tag[1] + ' must show its disabled class')
  if (['large-wheel-picker','time-only-picker'].includes(tag[1])) {
    assert(tag[2].includes('aria-role="button"'), 'date/time picker must expose an accessible action')
    assert(tag[2].includes('aria-disabled="{{disabled}}"'), 'accessible action must follow disabled')
    assert(/aria-label="[^"\n]*\{\{(?:date|time)\}\}[^"\n]*\{\{zoneLabel\}\}/.test(tag[2]), 'picker name must include its displayed value and timezone')
  }
}
const css = fs.readFileSync(path.join(componentPath, 'index.wxss'), 'utf8')
for (const rule of css.matchAll(/([^{}]+)\{/g)) for (const selector of rule[1].split(',')) {
  assert(/^\.[\w-]+(?:::(?:before|after))?$/.test(selector.trim()), 'component selectors must be classes: ' + selector)
}
for (const control of ['time-picker', 'time-button', 'time-input']) {
  const declaration = new RegExp('\\.' + control + '\\{([^}]+)\\}').exec(css)[1]
  assert(+/min-height:(\d+)px/.exec(declaration)[1] >= 48, control + ' must keep a 48px touch target at 320px width and above')
}
const advancedStart = wxml.indexOf('wx:if="{{advancedOpen}}"')
assert(advancedStart < wxml.indexOf('当前填写：{{display}}'))
assert(advancedStart < wxml.indexOf('完整时间须带时区'))
assert(wxml.includes('实际发生时间'))
assert(/wx:if="\{\{basis==='PHONE'\}\}"[^>]*>未确定基地，按手机时区填写/.test(wxml))
assert(/<button[^>]*size="mini"[^>]*bindtap="now"/.test(wxml))
assert(/<button[^>]*size="mini"[^>]*bindtap="toggleAdvanced"/.test(wxml))
assert.equal(JSON.parse(fs.readFileSync(path.join(componentPath, 'index.json'), 'utf8')).component, true)

{
  for(const [zone,name] of [['Asia/Shanghai','北京时间'],['America/New_York','纽约时间'],['Asia/Hong_Kong','香港时间'],['UTC','协调世界时']])assert.equal(clock.zoneLabel(zone),name)
  for(const zone of ['Invalid/Zone','Etc/GMT+5','UNKNOWN','',null])assert.equal(clock.zoneLabel(zone),'时区未识别')
  assert.match(clock.zoneLabel('Europe/Paris'),/[\u3400-\u9fff]/)
  const rawView=clock.inspect(raw,'Asia/Kathmandu');assert.equal(rawView.zone,'Asia/Kathmandu');assert(!rawView.zoneLabel.includes('Asia/'));assert.equal(rawView.value,raw)
  let definition;const folder=path.resolve(__dirname,'../miniprogram/components/timezone-label')
  vm.runInNewContext(fs.readFileSync(path.join(folder,'index.js'),'utf8'),{Component:value=>{definition=value},require:()=>clock})
  assert.equal(definition.properties.value.type,null,'官方PropertyType=null支持包括null的原始时区；不得让SDK按String强制转换')
  assert.equal(definition.properties.value.value,null,'未传入时保留null，不创造时区或原标识')
  const nullInstance={properties:{value:null},data:{},setData(patch){Object.assign(this.data,patch)},triggerEvent(){throw Error('空时区标签不得发业务事件')}}
  for(const [key,method] of Object.entries(definition.methods))nullInstance[key]=method.bind(nullInstance)
  definition.lifetimes.attached.call(nullInstance);assert.equal(nullInstance.data.label,'时区未识别');assert.equal(nullInstance.properties.value,null)
  nullInstance.properties.value='Asia/Shanghai';definition.observers.value.call(nullInstance);assert.equal(nullInstance.data.label,'北京时间');assert.equal(nullInstance.properties.value,'Asia/Shanghai')
  nullInstance.properties.value=null;definition.observers.value.call(nullInstance);assert.equal(nullInstance.data.label,'时区未识别');assert.equal(nullInstance.properties.value,null)
  const photoHistory=fs.readFileSync(path.resolve(__dirname,'../miniprogram/pages/gallery/detail/index.wxml'),'utf8');assert(!photoHistory.includes('时区 <timezone-label'),'历史行不得重复显示时区 时区未识别')
  const instance={properties:{value:'Asia/Shanghai'},data:{},setData(patch){Object.assign(this.data,patch)},triggerEvent(){throw Error('只读标签不能发出业务事件')}}
  for(const [key,method] of Object.entries(definition.methods))instance[key]=method.bind(instance)
  definition.lifetimes.attached.call(instance);assert.equal(instance.data.label,'北京时间');assert.equal(instance.properties.value,'Asia/Shanghai')
  instance.properties.value='America/New_York';definition.observers.value.call(instance);assert.equal(instance.data.label,'纽约时间');assert.equal(instance.properties.value,'America/New_York')
  instance.properties.value='Invalid/Zone';definition.observers.value.call(instance);assert.equal(instance.data.label,'时区未识别')
  const app=require('../miniprogram/app.json');assert.equal(app.usingComponents['timezone-label'],'/components/timezone-label/index')
  for(const filename of fs.readdirSync(path.resolve(__dirname,'../miniprogram/pages'),{recursive:true}).filter(name=>name.endsWith('.wxml'))){
    const markup=fs.readFileSync(path.resolve(__dirname,'../miniprogram/pages',filename),'utf8');let textDepth=0
    for(const token of markup.matchAll(/<(text|\/text|timezone-label)\b[^>]*>/g)){
      if(token[1]==='/text')textDepth--;else if(token[1]==='text'&&!token[0].endsWith('/>'))textDepth++
      if(token[1]==='timezone-label')assert.equal(textDepth,0,filename+'：时区自定义组件不得放在text父节点中')
    }
  }
  const stageXml=fs.readFileSync(path.resolve(__dirname,'../miniprogram/pages/sourceStages/index.wxml'),'utf8');assert(stageXml.includes('<block wx:if="{{value.timezone}}">'));assert.equal((stageXml.match(/time-zone="\{\{value.timezone\}\}"/g)||[]).length,3)
}
console.log('PASS: station/phone timezones, UTC midnight, unchanged seconds/fractions, offline/context restore, DST hour/half-hour/day gaps and overlaps, unsupported Intl, explicit offsets, component events/observer safety/now/disabled')
