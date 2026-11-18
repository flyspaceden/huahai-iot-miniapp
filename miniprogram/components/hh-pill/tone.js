// 状态色调 -> 样式类；未知色调回落为中性灰。
const TONES = { crit: 'pill-crit', warn: 'pill-warn', ok: 'pill-ok' }
function pillClass(tone) { return TONES[tone] || 'pill-muted' }
module.exports = { pillClass }
