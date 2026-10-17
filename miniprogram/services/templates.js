function visibleFields(template, eventType) { return (template && template.fields || []).filter(field => !(field.event_types || []).length || field.event_types.includes(eventType)) }
function groupedFields(template, fields) {
  const sections = (template && template.sections || []).filter((name, index, all) => all.indexOf(name) === index)
  const groups = sections.map(name => ({ name, fields: fields.filter(field => field.section === name) }))
  groups.push({ name: '', fields: fields.filter(field => !sections.includes(field.section)) })
  return groups.flatMap(group => group.fields.map((field, index) => ({ ...field, sectionHeading: index === 0 ? group.name : '' })))
}
function validateFields(fields, values) {
  const result={}
  for (const field of fields) {
    if(field.compute)continue
    const value=values[field.key]
    if (value === undefined || value === null || value === '') { if(field.required)throw new Error('请填写'+field.label); continue }
    if(field.value_type==='BOOLEAN'){ if(typeof value!=='boolean')throw new Error(field.label+'请选择是或否'); result[field.key]=value }
    else if(field.value_type==='NUMBER'){if(!/^-?\d+(?:\.\d+)?$/.test(String(value)))throw new Error(field.label+'须为有效数字');result[field.key]=String(value)}
    else if(field.value_type==='DATE'){if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value))||(!Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value))throw new Error(field.label+'须为有效日期');result[field.key]=String(value)}
    else result[field.key]=String(value)
  }
  return result
}
module.exports={visibleFields,groupedFields,validateFields}
