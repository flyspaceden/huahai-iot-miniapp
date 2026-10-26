const { createSession } = require('./session')
const { createApi } = require('./api')
const { createQueue, uuid } = require('./queue')
const { createFiles } = require('./files')
const { createPhotoCapture } = require('./photos')
const { permissionState } = require('./permissions')
const { createFeedSources } = require('./feed-sources')
const { createAlertCenter } = require('./alert-center')
const labels = require('./labels')
const {feedLabel,displayError, ...displayLabels} = labels
let config
try { config = require('../config') } catch (_) { config = require('../config.example') }
const session = createSession(wx, config.localTest === true ? config.storageNamespace : undefined)
const api = createApi(wx, () => config, session, () => wx.reLaunch({ url: '/pages/login/index' }))
const files = createFiles(wx, api, session, () => config)
const queue = createQueue(wx, session, api, files.upload)
const feedSources = createFeedSources(session, queue)
const capture = createPhotoCapture(wx, session, files, queue)
const alerts = createAlertCenter(wx, session, api)
function permissions() { return session.snapshot().organizationId ? permissionState(session.load('bootstrap',{})) : {} }
function sessionExpired(error, scope) { const current = session.snapshot(); return error.status === 401 && current.generation === scope.generation + 1 && !current.userId && !current.organizationId && !current.token }
function requireAction(code) { if (!permissions()[code]) throw new Error('当前账号没有这项操作权限，请联系公司管理人员') }
async function capturePhotos(options) { requireAction('photos.submit'); return capture(options) }
function items(result) { return Array.isArray(result) ? result : result && result.items || [] }
function error(page, e) { page.setData({ loading: false, error: displayError(e) }); if (e.reason_code === 'AUTH_REQUIRED' && e.status !== 401) wx.navigateTo({ url: '/pages/login/index' }) }
function route(url) { const tabs = ['/pages/home/index', '/pages/daily/context/index', '/pages/gallery/index', '/pages/user/index']; return tabs.includes(url) ? wx.switchTab({ url }) : wx.navigateTo({ url }) }
function requireCompany(page) { const s = session.snapshot(); const key = s.userId+':'+s.organizationId; if (!page._farmInitial) page._farmInitial = JSON.parse(JSON.stringify(page.data)); if (page._farmContext !== key) { page.setData(JSON.parse(JSON.stringify(page._farmInitial))); page._farmContext = key } page.setData({ session: s, permissions: permissions(), ...displayLabels }); if (!s.userId || !s.organizationId) { wx.navigateTo({ url: '/pages/login/index' }); return false } return true }
function selectedUnit() { return session.load('unit', null) }
function setUnit(unit) { session.save('unit', unit) }
function tab(page, index) { if (page.getTabBar && page.getTabBar()) page.getTabBar().setData({ selected: index }) }
async function photoItems(result) { const scope = session.snapshot(); const photos = await Promise.all(items(result).map(async photo => { if (photo.assignment_state === 'RETRACTED') return photo; try { const signed = await api.post('/media/'+photo.asset_id+'/access-url', {purpose:'VIEW'}); return {...photo,thumbnail_url:mediaUrl(signed.url)} } catch (e) { if (e.reason_code === 'CONTEXT_CHANGED' || e.status === 401 || e.status === 403) throw e; return {...photo,preview_error:displayError(e)} } })); if (session.snapshot().generation !== scope.generation) throw Object.assign(new Error('公司已切换，照片列表已丢弃'),{reason_code:'CONTEXT_CHANGED'}); return photos }
function mediaUrl(url) { if (!url) return ''; if (url.startsWith('/')) return config.apiBaseUrl.match(/^https?:\/\/[^/]+/)[0] + url; return url }
function query(values) { return '?' + Object.keys(values).filter(k => values[k] !== '' && values[k] !== undefined).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(values[k])).join('&') }
module.exports = { config, session, api, alerts, queue, feedSources, files, uuid, items, error, route, requireCompany, selectedUnit, setUnit, tab, query, mediaUrl, photoItems, capturePhotos, permissions, sessionExpired, requireAction, permissionState, labels, displayLabels,displayError }
