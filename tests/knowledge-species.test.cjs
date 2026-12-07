// 知识页按品种选择 + 作物 / 罗非鱼通用详情页。后端接口用模拟返回（按约定 C）。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')

const ROOT = path.join(__dirname, '../miniprogram')
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
const CROP_DISCLAIMER = '以上用药为参考建议，不构成植保处方。用药前请核对农药标签，按标签登记的作物、用量和安全间隔期使用，并咨询当地植保技术人员。因用药产生的后果由使用者自行承担，平台不承担法律责任。'
const FISH_DISCLAIMER = '以上用药为参考建议，不构成诊疗处方。用药前请核对药品说明书，并咨询执业兽医；处方药须凭执业兽医处方使用。因用药产生的后果由使用者自行承担，平台不承担法律责任。'
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const notFound = () => Object.assign(new Error('资源不存在或当前不可访问'), { status: 404, reason_code: 'RESOURCE_NOT_FOUND' })
const src = (id, title) => ({ id, title, locator: 'p.1' })

// 现有 /knowledge：饲料知识 + 鱼类通用病原库
const knowledge = () => ({ items: [{ id: 'protein', title: '蛋白质', facts: ['事实甲'] }], version: 'k1', pathogens: { version: 'p1', detail_enabled: false,
  drug_guide: { version: 'g1', reviewed_on: '2026-11-28', mingbaizhi_edition: '2025', disclaimer: FISH_DISCLAIMER, banned: [] },
  categories: [{ id: 'parasite', name: '寄生虫' }],
  entries: [{ id: 'trichodina', name: '车轮虫', latin: 'Trichodina', category: 'parasite', hosts: '草鱼', signs: '黏液多', images: [], treatment: { status: 'APPROVED_DRUGS', drugs: [] } }] } })
const speciesList = (keys = ['fish', 'tilapia', 'lychee', 'longan', 'cherry_tomato', 'agarwood']) => {
  const names = { fish: '鱼类通用', tilapia: '罗非鱼', lychee: '荔枝', longan: '龙眼', cherry_tomato: '圣女果', agarwood: '沉香' }
  return { detail_enabled: false, items: keys.map(key => ({ key, name: names[key], group: ['fish', 'tilapia'].includes(key) ? 'AQUATIC' : 'CROP', source: key === 'fish' ? 'PATHOGEN' : 'SPECIES', count: 3 })) }
}
const cropDrug = (detail, extra = {}) => ({ name: '50%烯酰吗啉可湿性粉剂', type: 'CHEMICAL', registered_crop: '荔枝树', target: '霜疫霉病', group_basis: '', basis: [src('icama', '中国农药信息网登记数据')],
  ...(detail ? { dose: '1500-2000倍液', method: '喷雾', phi: '10天', max_uses: '3次', notes: '轮换用药' } : {}), ...extra })
// 作物详情：detail 决定后端是否给详细字段；leak 模拟后端开关关却多给了字段
function lychee({ detail = false, leak = false } = {}) {
  return { species: { key: 'lychee', name: '荔枝', latin: 'Litchi chinensis', group: 'CROP', crop_class: 'FRUIT' }, version: '2026.12.02-c1', detail_enabled: detail,
    categories: [{ id: 'DISEASE', name: '病害' }, { id: 'PEST', name: '虫害' }],
    drug_guide: { version: '2026.12.02-c1', reviewed_on: '2026-12-02', edition: '禁限用农药名录（2022）', disclaimer: CROP_DISCLAIMER,
      banned: [{ name: '甲胺磷', scope: 'ALL', basis: [src('moa-ban', '禁限用农药名录')] }, { name: '乐果', scope: 'RESTRICTED', basis: [src('moa-ban', '禁限用农药名录')] },
        { name: '氟虫腈', scope: 'SCOPED', range: '禁止在所有农作物上使用（玉米等部分旱田种子包衣除外）。', basis: [src('moa-ban', '禁限用农药名录')] }] },
    entries: [
      { id: 'litchi-downy-blight', name: '霜疫霉病', aliases: ['荔枝霜霉病', '疫霉病'], latin: 'Peronophythora litchii', kind: 'DISEASE', category: 'OOMYCETE', parts: '果实、花穗', period: '花期至成熟期', conditions: ['高温多雨', '果园郁闭'], signs: '果皮出现褐色病斑，长白色霉层', confirmation: '湿度大时病斑上有白色霉层',
        actions: ['清园', '雨后及时喷药'], quarantine: { text: '属检疫性有害生物，发现后向当地植保植检机构报告', basis: [src('quar', '全国农业植物检疫性有害生物名单')] },
        images: [{ file: 'crop-litchi-downy-1.webp', thumb: 'crop-litchi-downy-1-thumb.webp', kind: 'SYMPTOM', caption: '病果', credit: '张三', license: 'CC BY 4.0', source_url: 'https://example.org/a' }],
        treatment: { status: 'REGISTERED', summary: '以登记药物为主', basis: [src('icama', '中国农药信息网登记数据')], drugs: [
          cropDrug(detail, leak ? { dose: '漏给的用量', phi: '漏给的间隔期', method: '漏给', max_uses: '漏给', notes: '漏给' } : {}),
          { ...cropDrug(detail), name: '80%代森锰锌可湿性粉剂', registered_crop: '果树', group_basis: '按果树大类登记，见登记证说明', type: 'CHEMICAL' }] },
        sources: [src('icama', '中国农药信息网登记数据'), src('gd', '广东省农科院荔枝病虫害防治技术')] },
      { id: 'litchi-stink-bug', name: '荔枝蝽', latin: 'Tessaratoma papillosa', kind: 'PEST', category: 'INSECT', parts: '嫩梢、花穗', period: '3-5月', conditions: [], signs: '吸食汁液致落花落果', confirmation: '树上见成虫若虫',
        actions: ['人工捕捉'], images: [], treatment: { status: 'NO_REGISTERED_DRUG', summary: '未查到登记在荔枝上的药物；以农艺、物理和生物措施为主。', basis: [], drugs: [] }, sources: [] },
    ] }
}
const tilDrug = (detail, extra = {}) => ({ name: '氟苯尼考粉', type: 'CHEMICAL', prescription: true, applies_to: '淡水养殖鱼类', indication: '用于：链球菌病', basis: [src('mbz', '水产养殖用药明白纸')],
  ...(detail ? { dose: '按说明书', course: '3-5天', withdrawal: '375度日', not_for: '无', notes: '拌饵' } : {}), ...extra })
function tilapia({ detail = false, leak = false } = {}) {
  return { species: { key: 'tilapia', name: '罗非鱼', group: 'AQUATIC' }, version: '2026.12.02-t1', detail_enabled: detail,
    categories: [{ id: 'parasite', name: '寄生虫' }, { id: 'bacteria', name: '细菌' }, { id: 'virus', name: '病毒' }],
    drug_guide: { version: 'g1', reviewed_on: '2026-12-02', mingbaizhi_edition: '2025', disclaimer: FISH_DISCLAIMER, banned: [{ name: '孔雀石绿', basis: [src('moa-250', '农业农村部公告第250号')] }] },
    entries: [
      { id: 'streptococcus', name: '链球菌病', latin: 'Streptococcus agalactiae', category: 'bacteria', hosts: '罗非鱼', signs: '眼球突出，打转', confirmation: '细菌分离鉴定', images: [], actions: ['降低投喂'], tilapia_note: '高温季节高发。',
        treatment: { status: 'APPROVED_DRUGS', summary: '有国家批准药物', prevention: ['控制密度'], basis: [src('mbz', '水产养殖用药明白纸')], drugs: [tilDrug(detail, leak ? { dose: '漏给', withdrawal: '漏给' } : {})] } },
      { id: 'tilv', name: '罗非鱼湖病毒病', latin: 'TiLV', category: 'virus', hosts: '罗非鱼', signs: '体色发黑', confirmation: 'PCR', images: [], actions: ['隔离'],
        reportable: { text: '属二类动物疫病，疑似时请报告当地动物疫病防控机构。', basis: [src('moa-573', '农业农村部公告第573号')] },
        treatment: { status: 'NO_APPROVED_DRUG', summary: '暂无国家批准的针对性药物', prevention: ['引种检疫'], basis: [], drugs: [] }, sources: [src('woah', 'WOAH 手册')] },
    ] }
}

function harness({ routes: table, permissions = { 'iot.knowledge.read': true }, stored, load } = {}) {
  const current = { userId: 'u1', organizationId: 'A', generation: 1 }, routes = [], loads = [], calls = [], storage = new Map(stored ? [['knowledge_species', stored]] : [])
  const responses = { '/knowledge': knowledge, '/knowledge/species': () => { throw notFound() }, ...table }
  const f = {
    session: { snapshot: () => ({ ...current }) },
    permissions: () => permissions, requireCompany: () => true, route: url => routes.push(url),
    error: (p, error) => p.setData({ error: error.message }),
    api: { get: async url => { calls.push(url); const handler = responses[url]; if (!handler) throw notFound(); const value = await handler(); return structuredClone(value) } },
    knowledgeMedia: { load: (file, scope) => { loads.push([file, scope.organizationId]); return load ? load(file) : Promise.resolve('/tmp/' + file) } },
  }
  const wx = { getStorageSync: key => storage.has(key) ? storage.get(key) : '', setStorageSync: (key, value) => storage.set(key, value), setNavigationBarTitle() {}, previewImage: value => previews.push(value) }
  const previews = []
  return { f, wx, current, routes, loads, calls, storage, previews, responses }
}
function mount(rel, f, wx = {}) {
  let def; const filename = path.join(ROOT, rel)
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx, console, require: name => name.endsWith('/farm') ? f : require(path.resolve(path.dirname(filename), name)) })
  const p = def
  p.data = structuredClone(p.data)
  p.setData = values => { for (const [key, value] of Object.entries(values)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let t = p.data; for (const part of parts.slice(0, -1)) t = t[part]; t[parts.at(-1)] = value } }
  return p
}
const listPage = h => mount('pages/knowledge/index.js', h.f, h.wx)
const detailPage = h => mount('pages/knowledge/species.js', h.f, h.wx)
const tap = (key, value) => ({ currentTarget: { dataset: { [key]: value } } })

test('旧后端没有品种接口时不显示品种选择，病害列表照常', async () => {
  const h = harness(), p = listPage(h)
  await p.onShow(); await flush()
  assert.equal(p.data.error, ''); assert.equal(p.data.showSpecies, false); assert.equal(p.data.species, 'fish')
  assert.equal(p.data.tab, 'pathogens'); assert.deepEqual(p.data.filtered.map(item => item.id), ['trichodina'])
  p.openPathogen(tap('id', 'trichodina')); assert.deepEqual(h.routes, ['/pages/knowledge/pathogen?id=trichodina'])
  // 只有鱼类通用一项时也不显示
  const only = harness({ routes: { '/knowledge/species': () => speciesList(['fish']) } }), q = listPage(only)
  await q.onShow(); await flush()
  assert.equal(q.data.showSpecies, false); assert.deepEqual(q.data.filtered.map(item => item.id), ['trichodina'])
  // 标题改为“养殖种植知识”
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'pages/knowledge/index.json'), 'utf8')).navigationBarTitleText, '养殖种植知识')
  assert.match(fs.readFileSync(path.join(ROOT, 'pages/knowledge/index.wxml'), 'utf8'), /养殖种植知识/)
  assert(JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).pages.join(',').includes('pages/knowledge/pathogen,pages/knowledge/species'))
})

test('选荔枝后读取 /knowledge/species/lychee 并按病害、虫害筛选', async () => {
  const h = harness({ routes: { '/knowledge/species': () => speciesList(), '/knowledge/species/lychee': () => lychee() } }), p = listPage(h)
  await p.onShow(); await flush()
  assert.equal(p.data.showSpecies, true)
  assert.deepEqual(p.data.speciesOptions.map(item => item.key), ['fish', 'tilapia', 'lychee', 'longan', 'cherry_tomato', 'agarwood'])
  await p.selectSpecies(tap('key', 'lychee')); await flush()
  assert(h.calls.includes('/knowledge/species/lychee'))
  assert.equal(h.storage.get('knowledge_species'), 'lychee')
  assert.deepEqual(p.data.categories.map(item => item.id), ['all', 'DISEASE', 'PEST'])
  assert.deepEqual(p.data.filtered.map(item => [item.id, item.sub, item.categoryName]), [['litchi-downy-blight', '荔枝霜霉病、疫霉病', '病害'], ['litchi-stink-bug', 'Tessaratoma papillosa', '虫害']])
  p.selectCategory(tap('id', 'PEST')); assert.deepEqual(p.data.filtered.map(item => item.id), ['litchi-stink-bug'])
  p.selectCategory(tap('id', 'DISEASE')); assert.deepEqual(p.data.filtered.map(item => item.id), ['litchi-downy-blight'])
  p.selectCategory(tap('id', 'all')); p.inputQuery({ detail: { value: '霜霉' } }); assert.deepEqual(p.data.filtered.map(item => item.id), ['litchi-downy-blight'])
  // 缩略图走 knowledgeMedia
  assert.deepEqual(h.loads, [['crop-litchi-downy-1-thumb.webp', 'A']])
  p.openSpecies(tap('id', 'litchi-downy-blight')); p.openSpecies(tap('id', 'nope'))
  assert.deepEqual(h.routes, ['/pages/knowledge/species?species=lychee&id=litchi-downy-blight'])
  // 切回鱼类通用：用现有数据，不再请求品种接口
  const before = h.calls.length
  await p.selectSpecies(tap('key', 'fish')); await flush()
  assert.equal(h.calls.length, before); assert.deepEqual(p.data.filtered.map(item => item.id), ['trichodina']); assert.equal(p.data.categories[1].id, 'parasite')
  p.openPathogen(tap('id', 'trichodina')); assert.equal(h.routes.at(-1), '/pages/knowledge/pathogen?id=trichodina')
})

test('记住上次选的品种；存的品种不存在时回到鱼类通用', async () => {
  const h = harness({ stored: 'lychee', routes: { '/knowledge/species': () => speciesList(), '/knowledge/species/lychee': () => lychee() } }), p = listPage(h)
  await p.onShow(); await flush()
  assert.equal(p.data.species, 'lychee'); assert.deepEqual(p.data.filtered.map(item => item.id), ['litchi-downy-blight', 'litchi-stink-bug'])
  const gone = harness({ stored: 'durian', routes: { '/knowledge/species': () => speciesList() } }), q = listPage(gone)
  await q.onShow(); await flush()
  assert.equal(q.data.species, 'fish'); assert.deepEqual(q.data.filtered.map(item => item.id), ['trichodina'])
  assert(!gone.calls.some(url => url.startsWith('/knowledge/species/')))
  // 旧后端：存了荔枝也只显示鱼类通用
  const old = harness({ stored: 'lychee' }), r = listPage(old)
  await r.onShow(); await flush()
  assert.equal(r.data.species, 'fish'); assert.equal(r.data.showSpecies, false); assert.deepEqual(r.data.filtered.map(item => item.id), ['trichodina'])
})

test('详情页：开关关时不显示用量和安全间隔期，即使接口返回了', async () => {
  const h = harness({ routes: { '/knowledge/species/lychee': () => lychee({ leak: true }) } }), p = detailPage(h)
  p.onLoad({ species: 'lychee', id: 'litchi-downy-blight' }); await p.onShow(); await flush()
  assert.deepEqual(h.calls, ['/knowledge/species/lychee'])
  assert.equal(p.data.kind, 'CROP'); assert.equal(p.data.entry.name, '霜疫霉病'); assert.equal(p.data.entry.kindName, '病害')
  assert.deepEqual(p.data.entry.conditions, ['高温多雨', '果园郁闭']); assert.equal(p.data.entry.confirmation, '湿度大时病斑上有白色霉层'); assert.deepEqual(p.data.entry.actions, ['清园', '雨后及时喷药'])
  assert.equal(p.data.notice.text, '属检疫性有害生物，发现后向当地植保植检机构报告')
  const d = p.data.drugs[0]
  assert.equal(d.name, '50%烯酰吗啉可湿性粉剂'); assert.equal(d.registered_crop, '荔枝树'); assert.equal(d.target, '霜疫霉病'); assert.equal(d.typeName, '化学农药')
  for (const key of ['dose', 'method', 'phi', 'max_uses', 'notes']) assert.equal(key in d, false, key)
  assert.equal(p.data.detailEnabled, false)
  assert.deepEqual(p.data.banned.map(item => item.name), ['甲胺磷', '乐果', '氟虫腈'])
  // SCOPED 显示名录原文范围；RESTRICTED、ALL 显示固定说明
  assert.deepEqual(p.data.banned.map(item => item.scope), ['全面禁止使用', '禁止在蔬菜、瓜果、茶叶、菌类、中草药材上使用。', '禁止在所有农作物上使用（玉米等部分旱田种子包衣除外）。'])
  assert.deepEqual(p.data.sources, ['中国农药信息网登记数据', '广东省农科院荔枝病虫害防治技术'])
  assert.equal(p.data.disclaimer, CROP_DISCLAIMER)
  assert.equal(p.data.images[0].url, '/tmp/crop-litchi-downy-1.webp')
  p.preview(tap('index', 0)); assert.equal(h.previews[0].current, '/tmp/crop-litchi-downy-1.webp')
})

test('详情页：开关开时显示用量、施用方法、安全间隔期、每季最多次数', async () => {
  const h = harness({ routes: { '/knowledge/species/lychee': () => lychee({ detail: true }) } }), p = detailPage(h)
  p.onLoad({ species: 'lychee', id: 'litchi-downy-blight' }); await p.onShow(); await flush()
  const d = p.data.drugs[0]
  assert.equal(p.data.detailEnabled, true)
  assert.equal(d.dose, '1500-2000倍液'); assert.equal(d.method, '喷雾'); assert.equal(d.phi, '10天'); assert.equal(d.max_uses, '3次'); assert.equal(d.notes, '轮换用药')
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/knowledge/species.wxml'), 'utf8')
  for (const word of ['安全间隔期', '每季最多使用次数', '施用方法', '按大类登记：', '原文适用对象：', '未查到登记药物', '暂无国家批准的针对性药物', '图片待补']) assert(wxml.includes(word), word)
})

test('详情页：按大类登记的药显示归组依据', async () => {
  const h = harness({ routes: { '/knowledge/species/lychee': () => lychee() } }), p = detailPage(h)
  p.onLoad({ species: 'lychee', id: 'litchi-downy-blight' }); await p.onShow(); await flush()
  assert.equal(p.data.drugs[0].group_basis, '')
  assert.equal(p.data.drugs[1].group_basis, '按果树大类登记，见登记证说明'); assert.equal(p.data.drugs[1].registered_crop, '果树')
})

test('详情页：药名下常显 warning，开关关时也显示', async () => {
  const warning = '登记作物为林木，标签未规定沉香叶、沉香药材的安全间隔期；采叶、采香前请咨询当地植保或林业部门。'
  for (const detail of [false, true]) {
    const withWarning = () => { const g = lychee({ detail }); g.entries[0].treatment.drugs[1].warning = warning; return g }
    const h = harness({ routes: { '/knowledge/species/lychee': withWarning } }), p = detailPage(h)
    p.onLoad({ species: 'lychee', id: 'litchi-downy-blight' }); await p.onShow(); await flush()
    assert.equal(p.data.detailEnabled, detail)
    assert.equal(p.data.drugs[1].warning, warning); assert.equal(p.data.drugs[0].warning, '')
  }
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/knowledge/species.wxml'), 'utf8')
  const drugBlock = wxml.slice(wxml.indexOf('pathogen-drug-name">{{item.name}}'), wxml.indexOf('登记作物：'))
  assert(drugBlock.includes('wx:if="{{item.warning}}"') && drugBlock.includes('{{item.warning}}'))
  assert(!/detailEnabled[^}]*item\.warning|item\.warning[^}]*detailEnabled/.test(wxml))
})

test('详情页：未登记药物、没有图片时不报错', async () => {
  const h = harness({ routes: { '/knowledge/species/lychee': () => lychee() } }), p = detailPage(h)
  p.onLoad({ species: 'lychee', id: 'litchi-stink-bug' }); await p.onShow(); await flush()
  assert.equal(p.data.error, ''); assert.equal(p.data.entry.name, '荔枝蝽'); assert.equal(p.data.entry.kindName, '虫害')
  assert.deepEqual(p.data.images, []); assert.deepEqual(p.data.drugs, []); assert.equal(p.data.notice, null)
  assert.equal(p.data.status, 'NO_REGISTERED_DRUG'); assert.equal(p.data.statusName, '未查到登记药物')
  assert.deepEqual(h.loads, [])
  // 图片下载失败：保持占位
  const bad = harness({ routes: { '/knowledge/species/lychee': () => lychee() }, load: async () => { throw new Error('断网') } }), q = detailPage(bad)
  q.onLoad({ species: 'lychee', id: 'litchi-downy-blight' }); await q.onShow(); await flush()
  assert.equal(q.data.images[0].failed, true); assert.equal(q.data.images[0].url, ''); assert.equal(q.data.error, '')
  q.preview(tap('index', 0)); assert.equal(bad.previews.length, 0)
  // 非法品种、找不到条目：给出提示，不请求非法地址
  const wrong = harness(), r = detailPage(wrong)
  r.onLoad({ species: '../fish', id: 'x' }); await r.onShow(); await flush()
  assert.deepEqual(wrong.calls, []); assert.match(r.data.error, /没有找到/)
})

test('罗非鱼详情页：固定显示原文适用对象，开关开时有休药期', async () => {
  const off = harness({ routes: { '/knowledge/species/tilapia': () => tilapia({ leak: true }) } }), p = detailPage(off)
  p.onLoad({ species: 'tilapia', id: 'streptococcus' }); await p.onShow(); await flush()
  const d = p.data.drugs[0]
  assert.equal(p.data.kind, 'AQUATIC'); assert.equal(d.applies_to, '淡水养殖鱼类'); assert.equal(d.indication, '链球菌病'); assert.equal(d.prescription, true); assert.equal(d.typeName, '化学药')
  for (const key of ['dose', 'course', 'withdrawal', 'not_for', 'notes']) assert.equal(key in d, false, key)
  assert.equal(p.data.entry.note, '高温季节高发。'); assert.equal(p.data.entry.hosts, '罗非鱼'); assert.equal(p.data.disclaimer, FISH_DISCLAIMER)
  assert.deepEqual(p.data.prevention, ['控制密度']); assert.equal(p.data.banned[0].name, '孔雀石绿')
  assert.match(fs.readFileSync(path.join(ROOT, 'pages/knowledge/species.wxml'), 'utf8'), /原文适用对象：\{\{item\.applies_to\}\}/)
  const on = harness({ routes: { '/knowledge/species/tilapia': () => tilapia({ detail: true }) } }), q = detailPage(on)
  q.onLoad({ species: 'tilapia', id: 'streptococcus' }); await q.onShow(); await flush()
  assert.equal(q.data.drugs[0].withdrawal, '375度日'); assert.equal(q.data.drugs[0].dose, '按说明书'); assert.equal(q.data.drugs[0].course, '3-5天')
  q.onLoad({ species: 'tilapia', id: 'tilv' }); await q.onShow(); await flush()
  assert.equal(q.data.statusName, '暂无国家批准的针对性药物'); assert.equal(q.data.notice.text, '属二类动物疫病，疑似时请报告当地动物疫病防控机构。')
  assert.deepEqual(q.data.notice.basis, ['农业农村部公告第573号'])
})

test('切换公司或离开页面后，迟到的响应不写入页面', async () => {
  // 列表：选荔枝的请求未回来时切换公司
  const wait = deferred()
  const h = harness({ routes: { '/knowledge/species': () => speciesList(), '/knowledge/species/lychee': () => wait.promise } }), p = listPage(h)
  await p.onShow(); await flush()
  const pending = p.selectSpecies(tap('key', 'lychee'))
  h.current.organizationId = 'B'; h.current.generation++
  wait.resolve(lychee()); await pending; await flush()
  assert(!p.data.filtered.some(item => item.id === 'litchi-downy-blight'))
  // 列表：连点两个品种，先发的后回，不覆盖
  const slow = deferred()
  const h2 = harness({ routes: { '/knowledge/species': () => speciesList(), '/knowledge/species/lychee': () => slow.promise, '/knowledge/species/tilapia': () => tilapia() } }), p2 = listPage(h2)
  await p2.onShow(); await flush()
  const first = p2.selectSpecies(tap('key', 'lychee')); await p2.selectSpecies(tap('key', 'tilapia')); slow.resolve(lychee()); await first; await flush()
  assert.equal(p2.data.species, 'tilapia'); assert.deepEqual(p2.data.filtered.map(item => item.id), ['streptococcus', 'tilv'])
  // 详情：离开页面后才回来
  const late = deferred()
  const d = harness({ routes: { '/knowledge/species/lychee': () => late.promise } }), q = detailPage(d)
  q.onLoad({ species: 'lychee', id: 'litchi-downy-blight' }); const loading = q.onShow(); q.onHide()
  late.resolve(lychee()); await loading; await flush()
  assert.equal(q.data.entry, null)
  // 没有权限：沿用“暂无知识权限”
  const denied = harness({ permissions: {} }), r = detailPage(denied), s = listPage(denied)
  r.onLoad({ species: 'lychee', id: 'x' }); await r.onShow(); await s.onShow(); await flush()
  assert.equal(r.data.denied, true); assert.equal(s.data.denied, true); assert.deepEqual(denied.calls, [])
  assert.match(fs.readFileSync(path.join(ROOT, 'pages/knowledge/species.wxml'), 'utf8'), /暂无知识资料查看权限/)
})

// 真实资料里的 drug_guide.edition（《禁限用农药名录》说明，346 字）
const REAL_EDITION = '农业农村部农产品质量安全监管司《禁限用农药名录》（2026年制，2026年8月5日发布）：禁止使用的农药60种（与农业农村部公告第1039号公布的国家禁用农药品种一致），限制使用的农药20种。本表列全部60种禁用农药，以及限制使用农药中与本平台作物有关的6种：乙酰甲胺磷、丁硫克百威、乐果（禁止在蔬菜、瓜果、茶叶、菌类、中草药材上使用），毒死蜱、三唑磷（禁止在蔬菜上使用），氟虫腈（禁止在所有农作物上使用，玉米等部分旱田种子包衣除外）；各品种只显示适用于该品种的条目。其余限制使用品种或限定在花生、茶树、水稻上禁用，或限定用途、不直接施用于农作物（检疫熏蒸、储粮、土壤熏蒸、杀鼠），不涉及本平台作物，未列入本表，详见名录原文。沉香按2025年版《中国药典》一部收载的药材“沉香”归入中草药材。'

test('作物详情：禁限用名录说明放在禁限用卡片里，用药参考只留登记数据和核对日', async () => {
  const withEdition = () => { const g = lychee(); g.drug_guide.edition = REAL_EDITION; return g }
  const h = harness({ routes: { '/knowledge/species/lychee': withEdition } }), p = detailPage(h)
  p.onLoad({ species: 'lychee', id: 'litchi-downy-blight' }); await p.onShow(); await flush()
  assert.equal(p.data.bannedNote, REAL_EDITION)
  assert.equal(p.data.guide.edition, ''); assert.equal(p.data.guide.reviewed_on, '2026-12-02')
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/knowledge/species.wxml'), 'utf8')
  const treatment = wxml.slice(wxml.indexOf('pathogen-treatment'), wxml.indexOf('pathogen-banned'))
  const cropBlock = treatment.slice(treatment.indexOf("kind === 'CROP'}}"), treatment.indexOf('<block wx:else>'))
  assert(cropBlock.includes('依据中国农药信息网登记数据　核对日：{{guide.reviewed_on}}'))
  assert(!cropBlock.includes('guide.edition') && !treatment.includes('bannedNote'))
  const banned = wxml.slice(wxml.indexOf('pathogen-banned'), wxml.indexOf('pathogen-h">出处'))
  assert(banned.includes('{{bannedNote}}'))
  // 罗非鱼：明白纸版次仍在用药参考里，不出禁限用说明
  const t = harness({ routes: { '/knowledge/species/tilapia': () => tilapia() } }), q = detailPage(t)
  q.onLoad({ species: 'tilapia', id: 'streptococcus' }); await q.onShow(); await flush()
  assert.equal(q.data.guide.edition, '2025'); assert.equal(q.data.bannedNote, '')
})

test('详情页“出处”：条目出处和用药出处合并去重，页面只渲染一组', async () => {
  const dup = () => { const g = lychee(); g.entries[0].treatment.basis = [src('icama', '中国农药信息网登记数据'), src('gd', '广东省农科院荔枝病虫害防治技术'), src('x', '新出处')]; return g }
  const h = harness({ routes: { '/knowledge/species/lychee': dup } }), p = detailPage(h)
  p.onLoad({ species: 'lychee', id: 'litchi-downy-blight' }); await p.onShow(); await flush()
  assert.deepEqual(p.data.sources, ['中国农药信息网登记数据', '广东省农科院荔枝病虫害防治技术', '新出处'])
  assert.equal(new Set(p.data.sources).size, p.data.sources.length)
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/knowledge/species.wxml'), 'utf8')
  const card = wxml.slice(wxml.indexOf('pathogen-h">出处'))
  assert.equal((card.match(/wx:for=/g) || []).length, 1); assert(card.includes('wx:for="{{sources}}"'))
})

test('罗非鱼详情页读取中、读取失败时底部是鱼药免责声明；作物页是作物那句', async () => {
  const pathogenJs = fs.readFileSync(path.join(ROOT, 'pages/knowledge/pathogen.js'), 'utf8')
  assert(pathogenJs.includes(FISH_DISCLAIMER))
  const wait = deferred()
  const h = harness({ routes: { '/knowledge/species/tilapia': () => wait.promise } }), p = detailPage(h)
  p.onLoad({ species: 'tilapia', id: 'streptococcus' }); assert.equal(p.data.disclaimer, FISH_DISCLAIMER)
  const loading = p.onShow(); await flush()
  assert.equal(p.data.loading, true); assert.equal(p.data.disclaimer, FISH_DISCLAIMER)
  wait.reject(new Error('断网')); await loading; await flush()
  assert.equal(p.data.error, '断网'); assert.equal(p.data.disclaimer, FISH_DISCLAIMER)
  const c = harness({ routes: { '/knowledge/species/lychee': () => { throw new Error('断网') } } }), q = detailPage(c)
  q.onLoad({ species: 'lychee', id: 'litchi-downy-blight' }); await q.onShow(); await flush()
  assert.equal(q.data.error, '断网'); assert.equal(q.data.disclaimer, CROP_DISCLAIMER)
})

test('详情页：图片没有作者时不显示“作者/授权”那一行', async () => {
  const noCredit = () => { const g = lychee(); g.entries[0].images = [{ file: 'crop-litchi-downy-1.webp', thumb: 'crop-litchi-downy-1-thumb.webp', kind: 'SYMPTOM', caption: '病叶', credit: '', license: '', source_url: '' }]; return g }
  const h = harness({ routes: { '/knowledge/species/lychee': noCredit } }), p = detailPage(h)
  p.onLoad({ species: 'lychee', id: 'litchi-downy-blight' }); await p.onShow(); await flush()
  assert.equal(p.data.images[0].credit, ''); assert.equal(p.data.images[0].license, ''); assert.equal(p.data.images[0].caption, '病叶')
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/knowledge/species.wxml'), 'utf8')
  assert(wxml.includes('<view wx:if="{{images[current].credit}}">作者：'))
  // 有作者但没写授权时仍显示“未注明”
  const g = lychee(); g.entries[0].images[0].license = ''
  const h2 = harness({ routes: { '/knowledge/species/lychee': () => g } }), q = detailPage(h2)
  q.onLoad({ species: 'lychee', id: 'litchi-downy-blight' }); await q.onShow(); await flush()
  assert.equal(q.data.images[0].credit, '张三'); assert.equal(q.data.images[0].license, '未注明')
})
