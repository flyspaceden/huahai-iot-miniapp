// 土壤养分（氮磷钾）化验值：卡片显示用的纯函数和组件
const assert = require('node:assert/strict'), test = require('node:test')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const { nutrientView } = require('../miniprogram/services/soil-nutrients')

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

test('化验值卡片：三项、分级、提示、依据', () => {
  const v = nutrientView(NUTRIENTS)
  assert.deepEqual(v.cells.map(c => [c.element, c.valueText, c.gradeLabel, c.tone]),
    [['氮', '85', '四级偏低', 'warn'], ['磷', '22.5', '二级较丰富', 'ok'], ['钾', '未检', '', 'muted']])
  assert.equal(v.dateText, '采样日期 2026-12-01')
  assert.equal(v.basisText, '依据：全国第二次土壤普查养分分级')
  assert.ok(v.lines.includes('氮偏低，建议补充氮肥，具体用量请农技人员确定'))
  assert.ok(!JSON.stringify(v).includes('国家标准'))
  assert.equal(v.institution, '示例检测中心'); assert.equal(v.assetId, NUTRIENTS.asset_id); assert.equal(v.empty, '')
})

test('没有化验数据和超过一年', () => {
  assert.equal(nutrientView({ available: false, items: [] }).empty, '还没有化验数据')
  assert.equal(nutrientView(null).empty, '还没有化验数据')
  assert.equal(nutrientView({ ...NUTRIENTS, stale: true }).dateText, '采样日期 2026-12-01（已超过一年）')
  assert.equal(nutrientView({ ...NUTRIENTS, sampled_on: null }).dateText, '采样日期未填')
})

test('卡片组件：点“查看化验单”把原件标识交给页面', () => {
  const dir = path.join(__dirname, '../miniprogram/components/soil-nutrients'); let def
  vm.runInNewContext(fs.readFileSync(path.join(dir, 'index.js'), 'utf8'), { Component: x => def = x })
  const events = [], self = { properties: { value: nutrientView(NUTRIENTS) }, triggerEvent: (name, detail) => events.push([name, detail]) }
  def.methods.open.call(self)
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [['open', { assetId: NUTRIENTS.asset_id }]])
  const wxml = fs.readFileSync(path.join(dir, 'index.wxml'), 'utf8')
  for (const text of ['土壤养分（氮磷钾）', '化验值', '查看化验单', '结论']) assert.ok(wxml.includes(text), text)
})


// 看化验单：按文件头 4 个字节判断 PDF 还是图片，不看扩展名
const { openLabFile } = require('../miniprogram/services/lab-file')
const fakeWx = head => {
  const calls = []
  return { calls, getFileSystemManager: () => ({ readFile: o => { calls.push(['readFile', o.filePath, o.position, o.length]); if (head === null) o.fail({ errMsg: 'readFile:fail' }); else o.success({ data: Uint8Array.from(Buffer.from(head, 'latin1')).buffer }) } }),
    openDocument: o => { calls.push(['openDocument', o.filePath, o.fileType, o.showMenu]); o.success() },
    previewImage: o => { calls.push(['previewImage', o.urls[0]]); o.success() } }
}

test('看化验单：文件头是 %PDF 用文档打开并指定 pdf', async () => {
  const w = fakeWx('%PDF'); await openLabFile('/tmp/wxfile-a', w)
  assert.deepEqual(w.calls, [['readFile', '/tmp/wxfile-a', 0, 4], ['openDocument', '/tmp/wxfile-a', 'pdf', false]])
})

test('看化验单：图片字节即使临时文件没有扩展名也用图片预览', async () => {
  const w = fakeWx('\x89PNG'); await openLabFile('/tmp/wxfile-b', w)
  assert.deepEqual(w.calls.at(-1), ['previewImage', '/tmp/wxfile-b'])
  assert.ok(!w.calls.some(c => c[0] === 'openDocument'))
})

test('看化验单：读不了文件头时提示“化验单暂时无法打开”', async () => {
  const w = fakeWx(null)
  await assert.rejects(openLabFile('/tmp/wxfile-c', w), /化验单暂时无法打开/)
  assert.ok(!w.calls.some(c => c[0] !== 'readFile'))
})
