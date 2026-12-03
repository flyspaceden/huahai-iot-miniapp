// 品种病虫害知识：读取 GET /knowledge/species 与 /knowledge/species/{key}，整理成列表页、详情页直接可用的数据。
// 开关关时即使后端多给了用量等字段也不放进页面（同 pathogen.js 的 drugView）。
const CROP_DISCLAIMER = '以上用药为参考建议，不构成植保处方。用药前请核对农药标签，按标签登记的作物、用量和安全间隔期使用，并咨询当地植保技术人员。因用药产生的后果由使用者自行承担，平台不承担法律责任。'
const FISH_DISCLAIMER = '以上用药为参考建议，不构成诊疗处方。用药前请核对药品说明书，并咨询执业兽医；处方药须凭执业兽医处方使用。因用药产生的后果由使用者自行承担，平台不承担法律责任。'
// 品种 key 固定，顺序即显示顺序；fish 走现有 /knowledge，不请求品种详情接口。
const KEYS = ['fish', 'tilapia', 'lychee', 'longan', 'cherry_tomato', 'agarwood']
const DETAIL_KEYS = KEYS.slice(1)
const CROP_TYPES = { CHEMICAL: '化学农药', BIOLOGICAL: '生物农药', BOTANICAL: '植物源农药', MINERAL: '矿物源农药' }
const FISH_TYPES = { CHEMICAL: '化学药', TCM: '中药', VACCINE: '疫苗', DISINFECTANT: '消毒剂' }
const CROP_STATUS = { REGISTERED: '有登记药物', NO_REGISTERED_DRUG: '未查到登记药物' }
const FISH_STATUS = { APPROVED_DRUGS: '有国家批准用药', VACCINE_PREVENTION: '以预防为主', NO_APPROVED_DRUG: '暂无国家批准的针对性药物', NOT_IN_FISH: '食品安全风险，不在鱼体用药' }
const KIND_NAMES = { DISEASE: '病害', PEST: '虫害' }
// SCOPED（只对部分作物类别禁用）显示后端给的名录原文范围 range；RESTRICTED 有 range 也用原文
const BANNED_SCOPE = { ALL: '全面禁止使用', RESTRICTED: '禁止在蔬菜、瓜果、茶叶、菌类、中草药材上使用。' }
// 开关开时才放的字段
const CROP_DETAIL = ['dose', 'method', 'phi', 'max_uses', 'notes']
const FISH_DETAIL = ['dose', 'course', 'withdrawal', 'not_for', 'notes']
const list = value => Array.isArray(value) ? value : []
const str = value => typeof value === 'string' ? value : ''
const strings = value => list(value).filter(item => typeof item === 'string' && item)
const text = value => Array.isArray(value) ? strings(value).join('、') : str(value)
// 只显示来源标题；locator 含长文件名和校验值，不给现场人员看。
const basisText = basis => list(basis).map(item => item && typeof item.title === 'string' ? item.title : '').filter(Boolean)
const isCrop = guide => !!(guide && guide.species && guide.species.group === 'CROP')
const entriesOf = guide => list(guide && guide.entries).filter(item => item && typeof item.id === 'string' && item.id && item.name)

// 品种清单；旧后端没有这个接口（404）时返回 null。
async function list_(api) {
  let result
  try { result = await api.get('/knowledge/species') } catch (error) { if (error && error.status === 404) return null; throw error }
  const known = list(result && result.items).filter(item => item && KEYS.includes(item.key) && typeof item.name === 'string' && item.name)
  const items = KEYS.map(key => known.find(item => item.key === key)).filter(Boolean)
  return { items, detailEnabled: !!(result && result.detail_enabled === true) }
}

// 品种详情资料；key 不在固定清单里时不发请求。
function fetch(api, key) {
  if (!DETAIL_KEYS.includes(key)) return Promise.reject(Object.assign(new Error('没有找到这个品种的资料'), { status: 404 }))
  return api.get('/knowledge/species/' + encodeURIComponent(key))
}

// 列表：作物按 kind（病害 / 虫害）分类，罗非鱼按 category；作物副标题用别名或学名。
function listView(guide) {
  const crop = isCrop(guide), names = {}
  const categories = list(guide && guide.categories).filter(item => item && item.id && item.name)
  categories.forEach(item => { names[item.id] = item.name })
  const entries = entriesOf(guide).map(item => {
    const categoryId = str(crop ? item.kind : item.category)
    const image = list(item.images).find(img => img && typeof img.file === 'string') || null
    return { id: item.id, name: String(item.name), sub: crop ? strings(item.aliases).join('、') || str(item.latin) : str(item.latin),
      categoryId, categoryName: names[categoryId] || (crop ? KIND_NAMES[categoryId] || '' : ''), thumb: image ? str(image.thumb) || image.file : '' }
  })
  return { categories: [{ id: 'all', name: '全部' }, ...categories], entries }
}

function cropDrug(drug, detail) {
  // warning：常显提醒（如沉香“林木”大类登记的药），不属于开关裁剪字段，开关关时也显示
  const view = { name: str(drug.name), typeName: CROP_TYPES[drug.type] || '', warning: str(drug.warning), registered_crop: str(drug.registered_crop), target: str(drug.target), group_basis: str(drug.group_basis), basis: basisText(drug.basis) }
  if (detail) CROP_DETAIL.forEach(key => { if (typeof drug[key] === 'string' && drug[key]) view[key] = drug[key] })
  return view
}
function fishDrug(drug, detail) {
  const view = { name: str(drug.name), typeName: FISH_TYPES[drug.type] || '', prescription: drug.prescription === true, applies_to: str(drug.applies_to), indication: str(drug.indication).replace(/^用于[：:]?/, ''), basis: basisText(drug.basis) }
  if (detail) FISH_DETAIL.forEach(key => { if (typeof drug[key] === 'string' && drug[key]) view[key] = drug[key] })
  return view
}

// 详情：作物和罗非鱼条目整理成同一套字段；kind 决定页面显示哪套用药字段。
function detailView(guide, id) {
  const entry = entriesOf(guide).find(item => item.id === id)
  if (!entry) return null
  const crop = isCrop(guide), detail = guide.detail_enabled === true, drugGuide = guide.drug_guide || {}, treatment = entry.treatment || {}
  const drugs = list(treatment.drugs).filter(Boolean)
  const notice = crop ? entry.quarantine : entry.reportable
  const categories = {}
  list(guide.categories).forEach(item => { if (item && item.id) categories[item.id] = item.name })
  return {
    kind: crop ? 'CROP' : 'AQUATIC',
    speciesName: str(guide.species && guide.species.name),
    entry: { id: entry.id, name: String(entry.name), latin: str(entry.latin), aliases: strings(entry.aliases).join('、'),
      kindName: crop ? KIND_NAMES[entry.kind] || '' : str(categories[entry.category]),
      parts: str(entry.parts), period: str(entry.period), hosts: text(entry.hosts),
      signs: Array.isArray(entry.signs) ? strings(entry.signs) : [], signsText: Array.isArray(entry.signs) ? '' : text(entry.signs),
      conditions: crop ? strings(entry.conditions) : [], confirmation: str(entry.confirmation), actions: strings(entry.actions), note: crop ? '' : str(entry.tilapia_note) },
    notice: notice && typeof notice.text === 'string' && notice.text ? { title: crop ? '检疫提示' : '疫病上报', text: notice.text, basis: basisText(notice.basis) } : null,
    images: list(entry.images).filter(image => image && typeof image.file === 'string').map(image => ({ file: image.file, caption: str(image.caption), credit: str(image.credit), license: str(image.license) || (str(image.credit) ? '未注明' : ''), source_url: str(image.source_url), url: '', failed: false })),
    detailEnabled: detail,
    status: str(treatment.status),
    statusName: crop ? CROP_STATUS[treatment.status] || '' : treatment.status === 'VACCINE_PREVENTION' && drugs.some(drug => drug.type === 'VACCINE') ? '有国家批准疫苗' : FISH_STATUS[treatment.status] || '',
    summary: str(treatment.summary),
    drugs: drugs.map(drug => crop ? cropDrug(drug, detail) : fishDrug(drug, detail)),
    prevention: strings(treatment.prevention),
    banned: list(drugGuide.banned).filter(item => item && item.name).map(item => ({ name: str(item.name), scope: crop ? (item.scope !== 'ALL' && str(item.range)) || BANNED_SCOPE[item.scope] || '' : '', basis: basisText(item.basis).join('；') })),
    // 作物：edition 是《禁限用农药名录》说明，放到禁限用卡片（bannedNote）；用药参考只留登记数据 + 核对日。罗非鱼：edition 为明白纸版次。
    guide: { version: str(drugGuide.version), reviewed_on: str(drugGuide.reviewed_on), edition: crop ? '' : str(drugGuide.mingbaizhi_edition) },
    bannedNote: crop ? str(drugGuide.edition) : '',
    // 条目出处 + 用药出处合并去重，页面只渲染一组（wx:key 不重复）
    sources: [...new Set([...basisText(entry.sources), ...basisText(treatment.basis)])],
    disclaimer: str(drugGuide.disclaimer) || (crop ? CROP_DISCLAIMER : FISH_DISCLAIMER),
  }
}

module.exports = { list: list_, fetch, listView, detailView, KEYS, DETAIL_KEYS, CROP_DISCLAIMER, FISH_DISCLAIMER }
