// 锦鲤病害知识：列表分组、详情页用药裁剪（永远没有休药期）、上报提示、风险来源行、权限与旧后端。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')

const ROOT = path.join(__dirname, '../miniprogram')
const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve() }
const DISCLAIMER = '以上用药为参考建议，不构成诊疗处方。用药前请核对药品说明书，并咨询执业兽医；处方药须凭执业兽医处方使用。因用药产生的后果由使用者自行承担，平台不承担法律责任。'
const DRUG_NOTE = '锦鲤为观赏鱼，此处不列休药期；以上药物参考的是国家批准的水产养殖用兽药。'
const WARN = '原文：无鳞鱼禁用。德系（少鳞、无鳞）锦鲤请勿使用。'
const OFF_HINT = '用法用量和疗程请按药品说明书执行，并咨询执业兽医。'

const basis = [{ id: 'mbz', title: '水产养殖用药明白纸', locator: '1号' }]
const drug = (detail, extra = {}) => ({ name: '敌百虫溶液', type: 'CHEMICAL', prescription: true, applies_to: '鲤、草鱼等', indication: '用于：指环虫病', basis, koi_warning: WARN,
  ...(detail ? { dose: '按说明书', course: '1次', withdrawal: '500度日', not_for: '鳜', notes: '晴天用' } : {}), ...extra })
// 后端即使多给了 withdrawal / dose（旧版本或误配），页面也要自己裁掉。
function payload(detail, { leakDose = false } = {}) {
  return {
    version: '2026.11.28-k1', detail_enabled: detail,
    categories: [{ id: 'virus', name: '病毒' }, { id: 'parasite', name: '寄生虫' }, { id: 'fungus', name: '真菌' }],
    drug_guide: { version: 'g1', reviewed_on: '2026-11-28', mingbaizhi_edition: '2025', disclaimer: DISCLAIMER, koi_note: DRUG_NOTE,
      banned: [{ name: '孔雀石绿', basis: [{ id: 'moa-250', title: '农业农村部公告第250号', locator: '' }] }] },
    entries: [
      { id: 'dactylogyrus', name: '指环虫', latin: 'Dactylogyrus', category: 'parasite', hosts: '鲤、草鱼', signs: '鳃丝肿胀，黏液增多。鱼浮头。', confirmation: '剪鳃镜检',
        images: [{ file: 'dactylogyrus-1.webp', thumb: 'dactylogyrus-1-thumb.webp', caption: '镜下', credit: '张三', license: 'CC BY 4.0', source_url: 'https://example.org/a' }],
        actions: ['先隔离病鱼', '检查水质'], koi_note: '锦鲤鳃部受损后易继发细菌感染。',
        treatment: { status: 'APPROVED_DRUGS', summary: '有国家批准药物', prevention: ['新鱼检疫'], basis,
          drugs: [drug(detail, leakDose ? { withdrawal: '500度日', dose: '漏给的剂量' } : { withdrawal: '500度日' })] } },
      { id: 'khv', name: '锦鲤疱疹病毒病', latin: 'KHV', category: 'virus', hosts: '鲤、锦鲤', signs: '鳃出血坏死', confirmation: 'PCR', images: [], actions: ['停止并池'],
        reportable: { text: '疑似时请先报告当地水产技术推广或动物疫病防控机构。', basis: [{ id: 'gb', title: '一类动物疫病名录', locator: 'x' }] },
        treatment: { status: 'NO_APPROVED_DRUG', summary: '暂无国家批准的针对性药物', prevention: ['控制水温'], basis: [], drugs: [] } },
    ],
  }
}

function harness({ response, permissions = { 'iot.knowledge.read': true }, get, load } = {}) {
  const current = { userId: 'u1', organizationId: 'A', generation: 1 }, routes = [], loads = [], calls = []
  const f = {
    session: { snapshot: () => ({ ...current }), matches: s => s.generation === current.generation && s.organizationId === current.organizationId },
    permissions: () => permissions, requireCompany: () => true, route: url => routes.push(url),
    error: (p, error) => p.setData({ error: error.message }),
    api: { get: get || (async url => { calls.push(url); return structuredClone(response) }) },
    knowledgeMedia: { load: (file, scope) => { loads.push([file, scope.organizationId]); return load ? load(file) : Promise.resolve('/tmp/' + file) } },
  }
  return { f, current, routes, loads, calls }
}
function mount(rel, f, wx = {}) {
  let def; const filename = path.join(ROOT, rel)
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx, console, require: name => name.endsWith('/farm') ? f : require(path.resolve(path.dirname(filename), name)) })
  const p = def
  p.data = structuredClone(p.data)
  p.setData = values => { for (const [key, value] of Object.entries(values)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let t = p.data; for (const part of parts.slice(0, -1)) t = t[part]; t[parts.at(-1)] = value } }
  return p
}
const listPage = (f, wx) => mount('koi/disease/index.js', f, wx)
const detailPage = (f, wx) => mount('koi/disease/detail/index.js', f, wx)

test('1 列表：按分类顺序分组、空组不出、缩略图走 knowledgeMedia.load、点行进详情', async () => {
  const h = harness({ response: payload(false) }), p = listPage(h.f)
  await p.onShow(); await flush()
  assert.deepEqual(h.calls, ['/koi/disease-knowledge'])
  assert.deepEqual(p.data.groups.map(g => [g.id, g.name, g.items.map(i => i.id)]), [['virus', '病毒', ['khv']], ['parasite', '寄生虫', ['dactylogyrus']]])
  const row = p.data.groups[1].items[0]
  assert.equal(row.sign, '鳃丝肿胀，黏液增多')
  assert.equal(row.thumb, 'dactylogyrus-1-thumb.webp'); assert.equal(row.thumbUrl, '/tmp/dactylogyrus-1-thumb.webp')
  assert.deepEqual(h.loads, [['dactylogyrus-1-thumb.webp', 'A']])
  assert.equal(p.data.disclaimer, DISCLAIMER)
  p.open({ currentTarget: { dataset: { id: 'dactylogyrus' } } })
  p.open({ currentTarget: { dataset: { id: 'nope' } } })
  assert.deepEqual(h.routes, ['/koi/disease/detail/index?id=dactylogyrus'])
  const wxml = fs.readFileSync(path.join(ROOT, 'koi/disease/index.wxml'), 'utf8')
  assert.match(wxml, /病害知识/)
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'koi/disease/index.json'), 'utf8')).navigationBarTitleText, 'AI病害模型')
})

test('2 详情（开关关）：没有 dose / withdrawal；koiWarning、koi_note、reportable 显示', async () => {
  const h = harness({ response: payload(false, { leakDose: true }) }), p = detailPage(h.f, { setNavigationBarTitle() {} })
  p.onLoad({ id: 'dactylogyrus' }); await p.onShow(); await flush()
  const d = p.data.drugs[0]
  assert.equal(d.name, '敌百虫溶液'); assert.equal(d.indication, '指环虫病'); assert.equal(d.koiWarning, WARN); assert.equal(d.typeName, '化学药'); assert.equal(d.prescription, true)
  for (const key of ['dose', 'course', 'withdrawal', 'not_for', 'notes']) assert.equal(key in d, false, key)
  assert.equal(p.data.drugNote, DRUG_NOTE); assert.equal(p.data.detailEnabled, false)
  assert.deepEqual(p.data.entry.actions, ['先隔离病鱼', '检查水质']); assert.equal(p.data.entry.koiNote, '锦鲤鳃部受损后易继发细菌感染。')
  assert.equal(p.data.entry.reportable, null)
  assert.equal(p.data.images[0].url, '/tmp/dactylogyrus-1.webp'); assert.equal(p.data.bannedOpen, false); assert.equal(p.data.banned[0].basis, '农业农村部公告第250号')
  const wxml = fs.readFileSync(path.join(ROOT, 'koi/disease/detail/index.wxml'), 'utf8')
  assert(wxml.includes(OFF_HINT)); assert(!/休药期：|withdrawal/.test(wxml)); assert(wxml.includes('koiWarning'))

  const k = harness({ response: payload(false) }), q = detailPage(k.f, {})
  q.onLoad({ id: 'khv' }); await q.onShow(); await flush()
  assert.equal(q.data.entry.reportable.text, '疑似时请先报告当地水产技术推广或动物疫病防控机构。')
  assert.deepEqual(q.data.entry.reportable.basis, ['一类动物疫病名录'])
  assert.equal(q.data.statusName, '暂无国家批准的针对性药物'); assert.equal(q.data.error, '')
})

test('3 详情（开关开）：有 dose，后端即使返回 withdrawal 也不进页面数据', async () => {
  const h = harness({ response: payload(true) }), p = detailPage(h.f, {})
  p.onLoad({ id: 'dactylogyrus' }); await p.onShow(); await flush()
  const d = p.data.drugs[0]
  assert.equal(d.dose, '按说明书'); assert.equal(d.course, '1次'); assert.equal(d.not_for, '鳜'); assert.equal(d.notes, '晴天用'); assert.equal(d.koiWarning, WARN)
  assert.equal('withdrawal' in d, false)
  assert(!JSON.stringify(p.data).includes('500度日'))
})

test('4 带 risk 参数：页面数据里有来源行', async () => {
  const h = harness({ response: payload(false) }), p = detailPage(h.f, {})
  p.onLoad({ id: 'khv', risk: encodeURIComponent('水温 20℃ 处于高发温度段') }); await p.onShow(); await flush()
  assert.equal(p.data.riskLine, '来自鱼池风险提示：水温 20℃ 处于高发温度段')
  const plain = harness({ response: payload(false) }), q = detailPage(plain.f, {})
  q.onLoad({ id: 'khv' }); await q.onShow(); await flush()
  assert.equal(q.data.riskLine, '')
})

test('5 没有知识权限：不请求接口，denied 为真', async () => {
  for (const mountPage of [listPage, detailPage]) {
    const h = harness({ response: payload(false), permissions: {} }), p = mountPage(h.f, {})
    p.onLoad && p.onLoad({ id: 'khv' }); await p.onShow(); await flush()
    assert.equal(p.data.denied, true); assert.deepEqual(h.calls, []); assert.deepEqual(h.loads, [])
  }
  const wxml = fs.readFileSync(path.join(ROOT, 'koi/disease/detail/index.wxml'), 'utf8')
  assert(wxml.includes('暂无知识资料查看权限'))
})

test('6 接口抛错（旧后端 404）：显示“病害知识暂不可用”，不抛出；可重试', async () => {
  const notFound = async () => { throw Object.assign(new Error('资源不存在或当前不可访问'), { status: 404, reason_code: 'REQUEST_FAILED' }) }
  for (const mountPage of [listPage, detailPage]) {
    const h = harness({ get: notFound }), p = mountPage(h.f, {})
    p.onLoad && p.onLoad({ id: 'khv' }); await p.onShow(); await flush()
    assert.equal(p.data.error, '病害知识暂不可用'); assert.equal(p.data.loading, false)
  }
  const wxml = fs.readFileSync(path.join(ROOT, 'koi/disease/index.wxml'), 'utf8')
  assert.match(wxml, /bindtap="reload"/)
})

test('7 id 找不到：显示“没有找到这条病害资料”', async () => {
  const h = harness({ response: payload(false) }), p = detailPage(h.f, {})
  p.onLoad({ id: 'missing' }); await p.onShow(); await flush()
  assert.equal(p.data.missing, true); assert.equal(p.data.entry, null); assert.equal(p.data.error, '')
  assert(fs.readFileSync(path.join(ROOT, 'koi/disease/detail/index.wxml'), 'utf8').includes('没有找到这条病害资料'))
})

test('8 账号 / 公司切换后丢弃旧结果', async () => {
  let release; const h = harness({ get: () => new Promise(resolve => { release = resolve }) }), p = listPage(h.f, {})
  const pending = p.onShow()
  h.current.organizationId = 'B'; h.current.generation = 2
  release(payload(false)); await pending; await flush()
  assert.equal(p.data.groups.length, 0); assert.equal(p.data.loaded, false); assert.deepEqual(h.loads, [])
})

test('9 路由注册在锦鲤分包；满宽按钮用两级类选择器', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const koi = app.subPackages.find(s => s.root === 'koi')
  assert(koi.pages.includes('disease/index')); assert(koi.pages.includes('disease/detail/index'))
  for (const [rel, root] of [['koi/disease/index', 'koi-disease'], ['koi/disease/detail/index', 'koi-disease-detail']]) {
    assert.match(fs.readFileSync(path.join(ROOT, rel + '.wxml'), 'utf8'), new RegExp('^(?:<hh-quota-bar/>\\n)?<view class="page ' + root + '">'))
    const css = fs.readFileSync(path.join(ROOT, rel + '.wxss'), 'utf8')
    assert(!/(^|[}\s,])button[.{:\[]/.test(css), '不应出现 button 标签选择器')
    assert.match(css, new RegExp('\\.' + root + ' \\.ui-feedback>\\.ui-action\\{flex:0 0 auto;width:auto;max-width:none;margin-left:0;margin-right:0\\}'))
  }
})

// AI 识别入口：get 按地址返回；配置失败或没有识别权限码时病害列表照常
function recognitionHarness({ permissions, config }) {
  const calls = []
  const h = harness({ permissions, get: async url => {
    calls.push(url)
    if (url === '/kb-recognition/config') { if (config instanceof Error) throw config; return structuredClone(config) }
    return structuredClone(payload(false))
  } })
  h.calls = calls
  return h
}
const RECOGNITION_PERMS = { 'iot.knowledge.read': true, 'kb_recognition.create': true }
const recognitionConfig = enabled => ({ enabled, max_images: 3, species: [{ key: 'koi', name: '锦鲤' }], caps: { create: true, review: false } })

test('10 拍照识别入口：开关开时跳发起页（固定锦鲤）和识别记录', async () => {
  const h = recognitionHarness({ permissions: RECOGNITION_PERMS, config: recognitionConfig(true) }), p = listPage(h.f, {})
  await p.onShow(); await flush()
  assert.deepEqual({ ...p.data.recognition }, { show: true, canCreate: true, canList: true, open: true })
  assert.equal(p.data.groups.length, 2)
  p.openRecognitionCreate(); assert.equal(h.routes.at(-1), '/recognition/create/index?species=koi')
  p.openRecognitionRecords(); assert.equal(h.routes.at(-1), '/recognition/records/index')
  const wxml = fs.readFileSync(path.join(ROOT, 'koi/disease/index.wxml'), 'utf8')
  assert(wxml.includes('拍照识别')); assert(wxml.includes('识别记录'))
})

test('11 开关关：不跳发起页，只提示暂未开放', async () => {
  const toasts = [], h = recognitionHarness({ permissions: RECOGNITION_PERMS, config: recognitionConfig(false) }), p = listPage(h.f, { showToast: x => toasts.push(x.title) })
  await p.onShow(); await flush()
  assert.equal(p.data.recognition.open, false)
  p.openRecognitionCreate()
  assert.deepEqual(h.routes, []); assert.deepEqual(toasts, ['AI 识别暂未开放'])
})

test('12 没有识别权限码不读配置；配置读取失败不影响病害列表', async () => {
  const none = recognitionHarness({ permissions: { 'iot.knowledge.read': true }, config: recognitionConfig(true) }), a = listPage(none.f, {})
  await a.onShow(); await flush()
  assert.deepEqual(none.calls, ['/koi/disease-knowledge']); assert.equal(a.data.recognition.show, false); assert.equal(a.data.groups.length, 2)
  const failing = recognitionHarness({ permissions: RECOGNITION_PERMS, config: new Error('x') }), b = listPage(failing.f, {})
  await b.onShow(); await flush()
  assert.equal(b.data.recognition.show, false); assert.equal(b.data.groups.length, 2); assert.equal(b.data.error, '')
})
