// 现场作业（记一笔）没填完的草稿：每口塘、每种作业各存一份，互不覆盖。
// 账号、公司、登录方式的隔离由 session.key 负责；这里只管同一家公司里放在哪、要不要存。
const { modeOf } = require('./admin-auth')

// 页面上这张表属于谁、哪口塘：登录方式、账号、公司、生产单元有一个变了，就不是同一张表。
function contextKey(scope, unit) { return [modeOf(scope), scope.userId, scope.organizationId, (unit || {}).unit_id].join(':') }

// “补记某一轮”和平时记一笔分开放，避免把补记旧轮次的内容带进当前这一轮。
// 用 v2 新名字：旧版本读到新草稿会恢复出来却清不掉，回退时不能互相影响。
function slot(unitId, cycleId, type) { return 'draft:event:v2:' + [unitId, cycleId || '', type].join(':') }

// 被服务端拒收、用户已经看过的那笔的编号；每口塘每种作业只记最后一笔。
function seen(unitId) { return 'event-rejected-seen:v1:' + unitId }

function empty(value) {
  if (value === undefined || value === null || value === '') return true
  if (typeof value !== 'object') return false
  return Object.keys(value).every(key => empty(value[key]))
}

// 真的填过东西才算草稿。只打开看了一眼的空表不存，否则下次打开会带着上次的旧时间。
function filled(form, files, blank, openedAt) {
  if (files.length || form.occurred_at !== openedAt) return true
  return Object.keys(form).some(key => !['event_type', 'occurred_at'].includes(key) && !empty(form[key]) && form[key] !== blank[key])
}

module.exports = { contextKey, slot, seen, filled }
