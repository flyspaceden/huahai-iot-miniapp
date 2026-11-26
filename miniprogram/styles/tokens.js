// 画布（canvas 2d）读不到 CSS 变量，只能在 JS 里用颜色值：这里与 app.wxss 的同名令牌逐一对应，
// 由 tests/design-components.test.cjs 校验两边一致，改色时只需两处同改。
module.exports = {
  accent: '#0E8586',
  crit: '#D3261C',
  warn: '#B86E00',
  ok: '#13805B',
  'ok-weak': '#E3F0EB',
  info: '#1B4F8C',
  'info-weak': '#E1ECF9',
  'warn-weak': '#F6EDE0',
  'crit-weak': '#FBE9E8',
  'crit-strong': '#A81E15',
  muted: '#5A6A75',
  line: '#E2E7EA',
}
