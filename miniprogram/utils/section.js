function normalizeSectionSegment(value = '') {
  return (value || '')
    .toString()
    .trim()
    .replace(/\s+/g, '')
    .slice(0, 30)
}

function generateSectionId(speciesName = '', groupLabel = '') {
  const speciesPart =
    normalizeSectionSegment(speciesName) || 'species'
  const groupPart = normalizeSectionSegment(groupLabel) || 'section'
  const randomSuffix = Math.random().toString(36).slice(-4)
  return `${speciesPart}${groupPart}${randomSuffix}`
}

module.exports = {
  generateSectionId
}
