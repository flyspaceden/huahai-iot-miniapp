// 点数、资料整理的历史任务：每批 20 条，新的在前；刷新时停在原处。
const { createList, listQuery, blank } = require('../../services/list-view')
const STATES = [['QUEUED', '等待'], ['RUNNING', '处理中'], ['SUCCEEDED', '已完成'], ['FAILED', '失败']].map(([value, label]) => ({ value, label }))
const pad = n => String(n).padStart(2, '0')
function timeText(value) { const at = new Date(value); return Number.isFinite(at.getTime()) ? at.getFullYear() + '-' + pad(at.getMonth() + 1) + '-' + pad(at.getDate()) + ' ' + pad(at.getHours()) + ':' + pad(at.getMinutes()) : '' }
const view = ({ job_id, name, state, error_code, created_at, result }) => ({ job_id, name: name || '', state, error_code: error_code === undefined ? null : error_code, time: timeText(created_at), count: result && result.count !== undefined ? result.count : null })

// 同一账号公司沿用原来的列表；expired(error, scope, current) 返回 true 表示登录过期或没权限，页面已自己收拾
function jobList(page, f, path) {
  const scope = f.session.snapshot(), key = scope.userId + ':' + scope.organizationId
  if (page.list && page.listKey === key) return page.list
  if (page.list) page.list.stop()
  page.listKey = key
  return page.list = createList(page, 'list', {
    name: '任务', id: 'job_id', view, scope: () => f.session.snapshot().generation, errorText: f.displayError,
    filters: [{ key: 'state', label: '状态', kind: 'tabs', options: STATES }],
    load: async query => {
      if (!query.offset) page.jobsSequence = (page.jobsSequence || 0) + 1
      const asked = f.session.snapshot(), sequence = page.jobsSequence
      try { return await f.api.get(path + '?' + listQuery(query)) }
      catch (error) { page.expired(error, asked, sequence === page.jobsSequence); throw error }
    },
  })
}
function closeJobs(page) { page.jobsSequence = (page.jobsSequence || 0) + 1; if (page.list) page.list.stop(); page.list = null }
module.exports = { jobList, closeJobs, blank }
