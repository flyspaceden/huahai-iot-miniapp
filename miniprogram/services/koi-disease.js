// 锦鲤病害知识：读取 GET /koi/disease-knowledge，整理成列表页、详情页直接可用的数据。
// 用药一律不放休药期；开关关时即使后端多给了剂量等字段也不放进页面。
const DISCLAIMER = '以上用药为参考建议，不构成诊疗处方。用药前请核对药品说明书，并咨询执业兽医；处方药须凭执业兽医处方使用。因用药产生的后果由使用者自行承担，平台不承担法律责任。'
const DRUG_NOTE = '锦鲤为观赏鱼，此处不列休药期；以上药物参考的是国家批准的水产养殖用兽药。'
const TYPE_NAMES = { CHEMICAL: '化学药', TCM: '中药', VACCINE: '疫苗', DISINFECTANT: '消毒剂' }
const STATUS_NAMES = { APPROVED_DRUGS: '有国家批准用药', VACCINE_PREVENTION: '以预防为主', NO_APPROVED_DRUG: '暂无国家批准的针对性药物', NOT_IN_FISH: '食品安全风险，不在鱼体用药' }
// 开关开时才放的字段；withdrawal 不在其中，任何时候都不放。
const DETAIL_FIELDS = ['dose', 'course', 'not_for', 'notes']
const list = value => Array.isArray(value) ? value : []
const str = value => typeof value === 'string' ? value : ''
const strings = value => list(value).filter(item => typeof item === 'string' && item)
// 宿主、症状后端是字符串，兼容数组。
const text = value => Array.isArray(value) ? strings(value).join('、') : str(value)
// 只显示来源标题；locator 含长文件名和校验值，不给养殖户看。
const basisText = basis => list(basis).map(item => item && typeof item.title === 'string' ? item.title : '').filter(Boolean)

const fetch = f => f.api.get('/koi/disease-knowledge')

// 列表一行只放一句症状：取第一句。
function firstSign(signs) {
  if (Array.isArray(signs)) return strings(signs)[0] || ''
  return str(signs).split(/[。；;]/).map(part => part.trim()).find(Boolean) || ''
}
const entriesOf = guide => list(guide && guide.entries).filter(item => item && typeof item.id === 'string' && item.id && item.name)

function listView(guide) {
  const entries = entriesOf(guide)
  const categories = list(guide && guide.categories).filter(item => item && item.id && item.name)
  const row = item => {
    const image = list(item.images).find(img => img && typeof img.file === 'string') || null
    return { id: item.id, name: String(item.name), sign: firstSign(item.signs), thumb: image ? str(image.thumb) || image.file : '' }
  }
  const groups = categories.map(c => ({ id: c.id, name: c.name, items: entries.filter(item => item.category === c.id).map(row) }))
  // 分类表里没有的条目不丢，放到“其他”。
  const known = new Set(categories.map(c => c.id)), rest = entries.filter(item => !known.has(item.category)).map(row)
  if (rest.length) groups.push({ id: 'other', name: '其他', items: rest })
  return groups.filter(g => g.items.length)
}

function drugView(drug, detail) {
  const view = { name: str(drug.name), typeName: TYPE_NAMES[drug.type] || '', prescription: drug.prescription === true, applies_to: str(drug.applies_to),
    indication: str(drug.indication).replace(/^用于[：:]?/, ''), koiWarning: str(drug.koi_warning), basis: basisText(drug.basis) }
  if (detail) DETAIL_FIELDS.forEach(key => { if (typeof drug[key] === 'string' && drug[key]) view[key] = drug[key] })
  return view
}

function entryView(guide, id) {
  const entry = entriesOf(guide).find(item => item.id === id)
  if (!entry) return null
  const detail = guide.detail_enabled === true, drugGuide = guide.drug_guide || {}, treatment = entry.treatment || {}
  const drugs = list(treatment.drugs).filter(Boolean)
  const reportable = entry.reportable && typeof entry.reportable.text === 'string' && entry.reportable.text ? { text: entry.reportable.text, basis: basisText(entry.reportable.basis) } : null
  return {
    entry: { id: entry.id, name: String(entry.name), latin: str(entry.latin), hosts: text(entry.hosts),
      signs: Array.isArray(entry.signs) ? strings(entry.signs) : [], signsText: Array.isArray(entry.signs) ? '' : text(entry.signs),
      confirmation: str(entry.confirmation), actions: strings(entry.actions), koiNote: str(entry.koi_note), reportable },
    images: list(entry.images).filter(image => image && typeof image.file === 'string').map(image => ({ file: image.file, caption: str(image.caption), credit: str(image.credit) || '未注明', license: str(image.license) || '未注明', source_url: str(image.source_url), url: '', failed: false })),
    detailEnabled: detail,
    status: str(treatment.status),
    // 以预防为主的病：有疫苗写“有国家批准疫苗”，没有就照常。
    statusName: treatment.status === 'VACCINE_PREVENTION' && drugs.some(drug => drug.type === 'VACCINE') ? '有国家批准疫苗' : STATUS_NAMES[treatment.status] || '',
    summary: str(treatment.summary),
    drugs: drugs.map(drug => drugView(drug, detail)),
    prevention: strings(treatment.prevention),
    basis: basisText(treatment.basis),
    banned: list(drugGuide.banned).filter(Boolean).map(item => ({ name: str(item.name), basis: basisText(item.basis).join('；') })),
    guide: { version: str(drugGuide.version), reviewed_on: str(drugGuide.reviewed_on), edition: str(drugGuide.mingbaizhi_edition) },
    drugNote: str(drugGuide.koi_note) || DRUG_NOTE,
    disclaimer: str(drugGuide.disclaimer) || DISCLAIMER,
  }
}

module.exports = { fetch, listView, entryView, DISCLAIMER, DRUG_NOTE }
