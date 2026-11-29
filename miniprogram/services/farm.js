const { createSession } = require('./session')
const { createAdminAuth, modeOf, platformUser } = require('./admin-auth')
const { createApi } = require('./api')
const { createQueue, uuid } = require('./queue')
const { createFiles } = require('./files')
const { releaseSyncedVideos } = require('./koi-fish')
const { createPhotoCapture } = require('./photos')
const { permissionState, visibleTabs, isScreenViewer, businessTypeOf } = require('./permissions')
const { createFeedSources } = require('./feed-sources')
const { createAlertCenter } = require('./alert-center')
const { createKnowledgeMedia } = require('./knowledge-media')
const labels = require('./labels')
const { groups: photoGroups } = require('./photo-dates')
const {feedLabel,displayError, ...displayLabels} = labels
let config
try { config = require('../config') } catch (_) { config = require('../config.example') }
const session = createSession(wx, config.localTest === true ? config.storageNamespace : undefined, () => config)
const api = createApi(wx, () => config, session, () => {
  const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
  const page = pages[pages.length - 1]
  return loginRoot(page)
})
const adminAuth = createAdminAuth(wx, () => config, session, () => loginRoot())
const files = createFiles(wx, api, session, () => config)
const queue = createQueue(wx, session, api, files.upload)
const feedSources = createFeedSources(session, queue)
const capture = createPhotoCapture(wx, session, files, queue)
const alerts = createAlertCenter(wx, session, api)
const knowledgeMedia = createKnowledgeMedia({ config: () => config, session, platform: wx })
// 已同步的鱼视频删掉本机文件（app 回到前台时调用）。
function releaseVideos() { return releaseSyncedVideos(queue, wx) }
function permissions() { return session.companyReady() ? permissionState(session.load('bootstrap',{})) : {} }
function sessionExpired(error, scope) { const current = session.snapshot(); return error.status === 401 && current.generation === scope.generation + 1 && !current.userId && !current.organizationId && !current.token }
function requireAction(code) { if (!permissions()[code]) throw new Error('当前账号没有这项操作权限，请联系公司管理人员') }
async function capturePhotos(options) { requireAction('photos.submit'); return capture(options) }
function items(result) { return Array.isArray(result) ? result : result && result.items || [] }
let loginNotice = null
// 保险公司人员的首页（分包 insurer）：会话里标着保险人员时，回“登录根”一律回这里，不落到“我的公司”页。
const INSURER_HOME = '/insurer/home/index'
function loginRoot(page, e) {
  const { userId, organizationId, generation, insurer } = session.snapshot()
  if (userId && insurer) { loginNotice = null; return wx.reLaunch({ url: INSURER_HOME }) }
  loginNotice = e ? { userId, organizationId, generation, message: displayError(e) } : null
  const resume = page && typeof page.alertLoginPath === 'function' ? page.alertLoginPath() : ''
  return wx.reLaunch({ url: resume || '/pages/login/index' })
}
function takeLoginNotice() {
  const notice = loginNotice; loginNotice = null
  const scope = session.snapshot()
  return notice && notice.userId === scope.userId && notice.organizationId === scope.organizationId && notice.generation === scope.generation ? notice.message : ''
}
function error(page, e) {
  page.setData({ loading: false, error: displayError(e) })
  if (e.reason_code === 'AUTH_REQUIRED' && e.status !== 401) {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
    if (page.route === 'pages/login/index' && pages.length === 1 && pages[0] === page) return
    loginRoot(page, e)
  }
}
function route(url) { const tabs = ['/pages/home/index', '/pages/ponds/index', '/pages/gallery/index', '/pages/user/index']; if (!tabs.includes(url)) return wx.navigateTo({ url }); const scope=session.snapshot(),ready=!!scope.organizationId&&session.companyReady(scope),bootstrap=ready?session.load('bootstrap',{}):{}; if (!visibleTabs(permissions(),ready,bootstrap.capabilities||{},isScreenViewer(bootstrap),businessTypeOf(bootstrap)).some(item=>item.pagePath===url)) return wx.showToast({title:'当前账号没有此项权限，请联系公司管理员',icon:'none'}); return wx.switchTab({ url }) }
function requireCompany(page) { const s = session.snapshot(); const key = modeOf(s)+':'+s.userId+':'+s.organizationId; if (!page._farmInitial) page._farmInitial = JSON.parse(JSON.stringify(page.data)); if (page._farmContext !== key) { page.setData(JSON.parse(JSON.stringify(page._farmInitial))); page._farmContext = key } page.setData({ session: session.publicSnapshot(), permissions: permissions(), ...displayLabels }); if (!s.userId || !s.organizationId || !session.companyReady(s)) { loginRoot(page); return false } return true }
function selectedUnit() { return session.load('unit', null) }
function setUnit(unit) { session.save('unit', unit) }
// 公司类型：只认 'AQUACULTURE' | 'KOI'，读不到按水产公司。
function businessType() { return businessTypeOf(session.load('bootstrap', {})) }
function isKoi() { return businessType() === 'KOI' }
// 按公司类型取叫法：锦鲤公司叫“鱼池”，水产公司叫“塘”。
function words() { return { unit: isKoi() ? '鱼池' : '塘' } }
function tab(page, index) { const bar=page.getTabBar&&page.getTabBar(); if(bar){bar.setData({selected:index});if(typeof bar.refreshNavigation==='function')bar.refreshNavigation()} }
const photoDownloads = []
let photoDownloadsActive = 0
function pumpPhotoDownloads() {
  while (photoDownloadsActive < 4 && photoDownloads.length) {
    const job = photoDownloads.shift()
    if (!job.active()) continue
    photoDownloadsActive++
    files.download(job.photo.asset_id, { scope: job.scope, active: job.active }).then(path => {
      if (job.active()) job.update({ photo_id: job.photo.photo_id, thumbnail_url: path, preview_error: '' })
    }).catch(error => {
      if ((!job.active() && !sessionExpired(error, job.scope)) || error.reason_code === 'CONTEXT_CHANGED') return
      if (error.status === 401 || error.status === 403 && error.reason_code !== 'MEDIA_ACCESS_INVALID') job.fail(error)
      else if (job.active()) job.update({ photo_id: job.photo.photo_id, thumbnail_url: '', preview_error: displayError(error) })
    }).finally(() => { photoDownloadsActive--; pumpPhotoDownloads() })
  }
}
function photoItems(result, page, scope = session.snapshot(), sequence = page && page.sequence) {
  const photos = items(result).map(photo => ({ ...photo, thumbnail_url: '', preview_error: '' }))
  if (page) {
    const active = () => !page.hidden && page.sequence === sequence && session.snapshot().generation === scope.generation
    for (const photo of photos) {
      if (!photo.asset_id || photo.assignment_state === 'RETRACTED' || photo.effect_status === 'VOIDED') continue
      photoDownloads.push({ photo, scope, active, fail: error => page.photoError(error, scope.generation, sequence), update: patch => {
        if (!active() || !page.data.photos.some(row => row.photo_id === patch.photo_id)) return
        const updated = page.data.photos.map(row => row.photo_id === patch.photo_id ? { ...row, ...patch } : row)
        page.setData({ photos: updated, photoGroups: photoGroups(updated) })
      } })
    }
    pumpPhotoDownloads()
  }
  return photos
}
function mediaUrl(url) { if (!url) return ''; if (url.startsWith('/')) return config.apiBaseUrl.match(/^https?:\/\/[^/]+/)[0] + url; return url }
function query(values) { return '?' + Object.keys(values).filter(k => values[k] !== '' && values[k] !== undefined).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(values[k])).join('&') }
let adminRestore = null
async function ensureAdminSession() {
  const scope = session.snapshot()
  if (modeOf(scope) !== 'IAM_COOKIE') return session.publicSnapshot()
  if (session.authReady(scope) && (!scope.organizationId || session.companyReady(scope))) return session.publicSnapshot()
  if (adminRestore && adminRestore.generation === scope.generation) return adminRestore.promise
  const promise = (async () => {
    try {
      const verified = await adminAuth.restore(session.adminCredentials(scope))
      if (!session.matches(scope)) throw Object.assign(new Error('账号或公司已切换'), { reason_code: 'CONTEXT_CHANGED' })
      session.restoreAdmin(verified, scope)
      const restored = session.snapshot()
      if (restored.organizationId) {
        const bootstrap = await api.get('/bootstrap')
        if (!session.matches(restored)) throw Object.assign(new Error('账号或公司已切换'), { reason_code: 'CONTEXT_CHANGED' })
        session.save('bootstrap', bootstrap)
      }
      return session.publicSnapshot()
    } catch (error) {
      if (session.matches(scope) && (error.status === 401 || error.reason_code === 'ADMIN_PLATFORM_REQUIRED')) session.logout()
      throw error
    }
  })()
  adminRestore = { generation: scope.generation, promise }
  try { return await promise } finally { if (adminRestore && adminRestore.promise === promise) adminRestore = null }
}
async function refreshPlatform() {
  await ensureAdminSession()
  const scope = session.snapshot()
  if (modeOf(scope) !== 'IAM_COOKIE' || !session.authReady(scope)) throw Object.assign(new Error('请先登录平台超级管理员'), { reason_code: 'AUTH_REQUIRED' })
  const adminUser = await adminAuth.requestAdmin('/me')
  if (!session.matches(scope)) throw Object.assign(new Error('账号或公司已切换'), { reason_code: 'CONTEXT_CHANGED' })
  if (!platformUser(adminUser) || adminUser.user_id !== scope.adminUserId) {
    try { await adminAuth.logout(session.adminCredentials(scope)) } catch (_) {}
    if (session.matches(scope)) session.logout()
    throw Object.assign(new Error('此入口仅支持平台超级管理员'), { reason_code: 'ADMIN_PLATFORM_REQUIRED', status: 403 })
  }
  return adminUser
}
async function requirePlatform(page) {
  try { const adminUser = await refreshPlatform(); const scope = session.snapshot(); if (modeOf(scope) !== 'IAM_COOKIE' || !session.authReady(scope) || scope.adminUserId !== adminUser.user_id) throw Object.assign(new Error('账号或公司已切换'), { reason_code: 'CONTEXT_CHANGED' }); if (page) page.setData({ session: session.publicSnapshot() }); return true }
  catch (e) { if (page) error(page, e); return false }
}
async function refreshAdminSession() {
  const scope = session.snapshot()
  if (modeOf(scope) !== 'IAM_COOKIE') throw new Error('请先登录管理员')
  try {
    const verified = await adminAuth.refresh(session.adminCredentials(scope))
    if (!session.matches(scope)) throw Object.assign(new Error('账号或公司已切换'), { reason_code: 'CONTEXT_CHANGED' })
    session.restoreAdmin(verified, scope)
    const refreshed = session.snapshot()
    if (refreshed.organizationId) { const bootstrap = await api.get('/bootstrap'); if (session.matches(refreshed)) session.save('bootstrap', bootstrap) }
    return session.publicSnapshot()
  } catch (e) { if (session.matches(scope)) session.logout(); throw e }
}
async function enterPlatformCompany(company) {
  const adminUser = await refreshPlatform(), before = session.snapshot()
  if (modeOf(before) !== 'IAM_COOKIE' || !session.authReady(before) || before.adminUserId !== adminUser.user_id) throw Object.assign(new Error('账号或公司已切换'), { reason_code: 'CONTEXT_CHANGED' })
  if (!company || typeof company.organization_id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(company.organization_id)) throw new Error('请先选择有效公司')
  session.clearCompany()
  const scope = session.snapshot()
  const result = await api.post('/auth/company-context', { organization_id: company.organization_id }, { company: false })
  if (!session.matches(scope)) throw Object.assign(new Error('账号或公司已切换'), { reason_code: 'CONTEXT_CHANGED' })
  session.select(result, company)
  const selected = session.snapshot(), bootstrap = await api.get('/bootstrap')
  if (!session.matches(selected)) throw Object.assign(new Error('账号或公司已切换'), { reason_code: 'CONTEXT_CHANGED' })
  session.save('bootstrap', bootstrap)
  return session.publicSnapshot()
}
async function logout() {
  const scope = session.snapshot()
  let serverExitSucceeded = false, remoteError = null
  try {
    if (scope.userId) {
      if (modeOf(scope) === 'IAM_COOKIE') await adminAuth.logout(session.adminCredentials(scope))
      else await api.post('/auth/logout', {}, { company: false })
      serverExitSucceeded = true
    }
  } catch (error) { remoteError = error }
  adminAuth.clearChallenge()
  if (!session.matches(scope) && session.snapshot().userId) throw Object.assign(new Error('账号已切换，未退出新账号'), { reason_code: 'CONTEXT_CHANGED', localExitSucceeded: false, serverExitSucceeded })
  const localExitSucceeded = session.logout()
  if (!localExitSucceeded) throw Object.assign(new Error('本机退出尚未保存，重开可能恢复原账号；请恢复本机存储后重试'), { reason_code: 'LOCAL_LOGOUT_UNCONFIRMED', localExitSucceeded: false, serverExitSucceeded })
  if (remoteError) throw Object.assign(remoteError, { localExitSucceeded: true, serverExitSucceeded: false })
  return { localExitSucceeded: true, serverExitSucceeded }
}
module.exports = { config, session, api, knowledgeMedia, adminAuth, ensureAdminSession, refreshAdminSession, refreshPlatform, requirePlatform, enterPlatformCompany, logout, alerts, queue, releaseVideos, feedSources, files, uuid, items, error, loginRoot, takeLoginNotice, route, requireCompany, selectedUnit, setUnit, tab, businessType, isKoi, words, query, mediaUrl, photoItems, capturePhotos, permissions, sessionExpired, requireAction, permissionState, labels, displayLabels,displayError }
