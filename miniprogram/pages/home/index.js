const { getLocationIfPermitted } = require('../../utils/location')
const { formatDayKey } = require('../../utils/date')
const storage = require('../../services/storage')
const weatherService = require('../../services/weather')
const cloud = require('../../services/cloud')

function compareDayKeys(a, b) {
  if (!a && !b) return 0
  if (!a) return -1
  if (!b) return 1
  if (a === b) return 0
  return a < b ? -1 : 1
}

function getDayContext(stats, dayKey) {
  if (!stats) return { quantityBefore: 0, remainingBefore: 0, dayStat: null }
  const dayStat = stats.dayStats ? stats.dayStats[dayKey] : null
  if (dayStat) {
    return {
      quantityBefore: dayStat.quantityBefore,
      remainingBefore: dayStat.remainingBefore !== undefined ? dayStat.remainingBefore : (stats.initialRemaining || 0),
      dayStat
    }
  }
  const keys = Object.keys(stats.dayStats || {}).sort(compareDayKeys)
  let deathsBefore = 0
  let remainingBefore = stats.initialRemaining || 0
  keys.forEach(k => {
    if (k < dayKey) {
      const stat = stats.dayStats[k] || {}
      deathsBefore += stat.deaths || 0
      if (stat.remainingAfter !== undefined) {
        remainingBefore = stat.remainingAfter
      }
    }
  })
  const quantityBefore = Math.max(0, (stats.entryQuantity || 0) - deathsBefore)
  return { quantityBefore, remainingBefore, dayStat: null }
}

const USER_WEATHER_CACHE_TTL = 30 * 60 * 1000 // 30分钟缓存

function formatCoordinate(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return ''
  const rounded = Math.round(num * 10000) / 10000
  return `${rounded}`
}

function stripCoordinateFromTitle(text) {
  if (text === undefined || text === null) return ''
  const raw = `${text}`.trim()
  if (!raw) return ''
  const cleaned = raw.replace(/（?经度[^）]*纬度[^）]*）?/g, '').trim()
  return cleaned || raw
}

function enrichWeatherWithLocation(weather, location) {
  if (!weather) return weather
  const titleSource = weather.titleBaseText || weather.titleText || weather.locationName || ''
  const strippedTitle = stripCoordinateFromTitle(titleSource)
  const titleBaseText = (strippedTitle || titleSource || weather.locationName || weather.titleText || '').trim()
  const titleText = titleBaseText || '今日天气'
  let latitude = typeof weather.latitude === 'number' ? weather.latitude : undefined
  let longitude = typeof weather.longitude === 'number' ? weather.longitude : undefined
  let latitudeText = weather.latitudeText || ''
  let longitudeText = weather.longitudeText || ''
  let coordinateText = weather.coordinateText || ''

  const hasLocation = location && typeof location.latitude === 'number' && typeof location.longitude === 'number'
  if (hasLocation) {
    const lat = Number(location.latitude)
    const lng = Number(location.longitude)
    if (Number.isFinite(lat)) {
      latitude = lat
      latitudeText = formatCoordinate(lat)
    }
    if (Number.isFinite(lng)) {
      longitude = lng
      longitudeText = formatCoordinate(lng)
    }
  }

  if (latitudeText && longitudeText) {
    coordinateText = `经度 ${longitudeText} · 纬度 ${latitudeText}`
  } else if (!coordinateText && Number.isFinite(latitude) && Number.isFinite(longitude)) {
    coordinateText = `经度 ${formatCoordinate(longitude)} · 纬度 ${formatCoordinate(latitude)}`
  }

  return {
    ...weather,
    latitude,
    longitude,
    latitudeText,
    longitudeText,
    coordinateText,
    titleText,
    titleBaseText
  }
}


function findFirstValue(obj, keys) {
  if (!obj || (typeof obj !== 'object' && !Array.isArray(obj))) return ''
  const normalizeKey = (key) => `${key}`.toLowerCase().replace(/[_\s]/g, '')
  const normalizedTargets = new Set(keys.map(normalizeKey))
  const queue = Array.isArray(obj) ? [...obj] : [obj]
  while (queue.length) {
    const current = queue.shift()
    if (!current) continue
    if (Array.isArray(current)) {
      queue.push(...current)
      continue
    }
    if (typeof current !== 'object') continue
    for (const key of Object.keys(current)) {
      const value = current[key]
      if (
        normalizedTargets.has(normalizeKey(key)) &&
        value !== undefined &&
        value !== null &&
        typeof value !== 'object'
      ) {
        const text = `${value}`.trim()
        if (text !== '') {
          return value
        }
      }
      if (typeof value === 'object' && value !== null) {
        if (Array.isArray(value)) {
          queue.push(...value)
        } else {
          queue.push(value)
        }
      }
    }
  }
  return ''
}

function extractLocationName(root, res) {
  const sources = []
  if (root && typeof root === 'object') sources.push(root)
  if (res && typeof res === 'object' && res !== root) sources.push(res)

  const pick = (keys) => {
    for (const source of sources) {
      const value = findFirstValue(source, keys)
      if (value) {
        const text = `${value}`.trim()
        if (text) return text
      }
    }
    return ''
  }

  const province = pick(['province', 'provincename'])
  const city = pick(['city', 'cityname', 'region'])
  const district = pick(['district', 'county', 'town', 'street', 'area', 'areaname'])
  const locationName = pick(['locationname', 'name'])
  const nation = pick(['country', 'nation'])

  const segments = []
  if (province) segments.push(province)
  if (city && city !== province) segments.push(city)
  if (district && district !== city && district !== province) segments.push(district)
  if (!segments.length && locationName) segments.push(locationName)
  if (!segments.length && nation) segments.push(nation)

  const combined = segments.join('')
  if (combined) return combined
  if (locationName) return locationName
  if (city) return city
  if (province) return province
  return nation || ''
}

function normalizeWeatherResponse(res) {
  if (!res) return null
  if (res.error) return null
  if (typeof res.status === 'number' && res.status !== 0) return null

  const root = res.weather || res.result || res.data || res
  if (!root || typeof root !== 'object') return null

  const observationCandidates = ['observation', 'observe', 'realtime', 'now', 'current', 'observeData', 'liveData']
  let observation = null
  for (const key of observationCandidates) {
    if (root[key] && typeof root[key] === 'object') {
      observation = root[key]
      break
    }
  }
  const forecastList = Array.isArray(root.forecast) ? root.forecast : Array.isArray(root.forecasts) ? root.forecasts : null
  const forecastItem = forecastList && forecastList.length ? forecastList[0] : null
  const hourlyList = Array.isArray(root.hourly) ? root.hourly : null
  const hourlyItem = hourlyList && hourlyList.length ? hourlyList[0] : null
  const indexesList = Array.isArray(root.indexes) ? root.indexes : null

  const source = observation || hourlyItem || forecastItem || root
  const secondarySource = observation && forecastItem ? forecastItem : null

  const rawTemp =
    findFirstValue(source, ['temperature', 'temp', 'tmp', 'degree', 'max', 'min', 'high', 'low', 'daytemp', 'nighttemp']) ||
    (secondarySource ? findFirstValue(secondarySource, ['temperature', 'temp', 'tmp', 'high', 'low', 'daytemp', 'nighttemp']) : '') ||
    (hourlyItem ? findFirstValue(hourlyItem, ['temperature', 'temp', 'tmp']) : '') ||
    findFirstValue(root, ['temperature', 'temp', 'tmp', 'degree'])
  const rawHumidity =
    findFirstValue(source, ['humidity', 'hum', 'rh', 'humidityfloat']) ||
    findFirstValue(root, ['humidity', 'hum', 'rh', 'humidityfloat'])
  const conditionRaw =
    findFirstValue(source, ['weather', 'text', 'condition', 'desc', 'weatherday', 'weathernight', 'weather_short']) ||
    findFirstValue(root, ['weather', 'text', 'condition', 'desc', 'weatherday', 'weathernight', 'weather_short']) ||
    (indexesList ? findFirstValue(indexesList, ['title', 'text']) : '')
  const locationRaw = extractLocationName(root, res)
  const updateRaw =
    findFirstValue(source, ['updateTime', 'time', 'observeTime', 'reporttime', 'uptime', 'update_time', 'lastUpdate']) ||
    findFirstValue(root, ['updateTime', 'time', 'observeTime', 'reporttime', 'uptime', 'update_time', 'lastUpdate'])

  const toText = (value) => {
    if (value === undefined || value === null) return ''
    return typeof value === 'number' ? `${value}` : `${value}`.trim()
  }

  const attachTemperatureUnit = (value) => {
    const text = toText(value)
    if (!text) return ''
    if (/°|℃|℉/.test(text)) return text
    const lower = text.toLowerCase()
    if (lower.endsWith('c') || lower.endsWith('f')) return text
    const num = parseFloat(text)
    if (!Number.isNaN(num)) {
      return `${Math.round(num * 10) / 10}°C`
    }
    return `${text}°C`
  }

  const formatHumidity = (value) => {
    const text = toText(value)
    if (!text) return ''
    if (/%/.test(text)) return text
    const num = Number(text)
    if (!Number.isNaN(num)) {
      if (num > 0 && num <= 1) {
        return `${Math.round(num * 100)}%`
      }
      if (num >= 0 && num <= 100) {
        return `${Math.round(num)}%`
      }
    }
    return `${text}%`
  }

  const temperatureText = attachTemperatureUnit(rawTemp)
  const humidityText = formatHumidity(rawHumidity)
  const conditionText = toText(conditionRaw)
  const locationText = toText(locationRaw)
  const effectiveLocation = locationText || '当前位置'
  const updateText = toText(updateRaw)

  if (!temperatureText && !humidityText && !conditionText) return null

  const detailParts = []
  if (conditionText) detailParts.push(conditionText)
  if (updateText) detailParts.push(`更新 ${updateText}`)

  const baseTitleText = `${effectiveLocation}今日天气`

  return {
    locationName: effectiveLocation,
    titleText: baseTitleText,
    titleBaseText: baseTitleText,
    temperatureText,
    humidityText,
    detailText: detailParts.join(' · '),
    conditionText,
    updateText,
    sourceType: res && res._type ? res._type : ''
  }
}

function buildWeatherSnapshot(normalized, recordedAt) {
  if (!normalized) return null
  return {
    temperature: normalized.temperatureText || '',
    humidity: normalized.humidityText || '',
    condition: normalized.conditionText || '',
    detail: normalized.detailText || '',
    locationName: normalized.locationName || '',
    recordedAt: recordedAt || Date.now()
  }
}

function buildContextSummary(context, batchSummary) {
  if (!context) return null
  const statusText = batchSummary && batchSummary.status
    ? ((batchSummary.status === 'completed' || batchSummary.status === 'inactive') ? '已完成' : (batchSummary.status === 'active' ? '养殖中' : batchSummary.status))
    : '未开批'
  return {
    speciesName: context.speciesName || '',
    groupName: context.groupName || '',
    unitName: context.unitName || '',
    unitId: context.unitId || '',
    role: context.role || '',
    batchId: batchSummary && batchSummary.batchId ? batchSummary.batchId : '',
    statusText
  }
}

Page({
  data: {
    activeContext: null,
    contextSummary: null
  },
  refreshBatchSummary() {
    const context = storage.getActiveContext()
    const batch = storage.getActiveBatch(context)
    if (!batch) {
      this._activeBatchId = ''
      this.setData({
        batchSummary: null,
        feedInfo: null,
        activeContext: context,
        contextSummary: buildContextSummary(context, null)
      })
      return
    }
    const todayKey = formatDayKey(new Date())
    const chickenAge = storage.calculateChickenAge(batch, todayKey)
    const feed = storage.getFeedForAge(chickenAge)
    const feedAmount = feed === '' || feed === null ? '' : Number(feed)
    const entryInfo = batch.entryInfo || {}
    const metrics = storage.computeBatchMetrics(batch.id)
    const dayContext = getDayContext(metrics, todayKey)
    const totalFeedToday = dayContext.dayStat && dayContext.dayStat.totalFeed !== undefined
      ? dayContext.dayStat.totalFeed
      : ((typeof feedAmount === 'number' && !Number.isNaN(feedAmount) ? feedAmount : 0) * (dayContext.quantityBefore || 0))
    const remainingBefore = dayContext.dayStat && dayContext.dayStat.remainingBefore !== undefined
      ? dayContext.dayStat.remainingBefore
      : (dayContext.remainingBefore !== undefined ? dayContext.remainingBefore : (metrics ? metrics.initialRemaining || 0 : 0))
    const remainingFeed = Math.max(0, Math.round((remainingBefore || 0) * 100) / 100)
    const currentQuantity = metrics ? metrics.currentQuantity : ''
    const speciesId = (context && context.speciesId) || batch.speciesId || 'chicken'
    const perUnitSuffix = speciesId === 'aquaculture' ? '克/尾' : (speciesId === 'goose' ? '克/只' : '克/羽')
    const summary = {
      batchId: batch.id,
      entryDayKey: batch.entryDayKey || '',
      chickenAge,
      feedSuggestion: feedAmount === '' || Number.isNaN(feedAmount) ? '' : feedAmount,
      feedText: feedAmount === '' || Number.isNaN(feedAmount) ? '待计算' : `${feedAmount}${perUnitSuffix}`,
      supplier: entryInfo.supplier || '',
      feedVendor: entryInfo.feedVendor || '',
      entryQuantity: entryInfo.entryQuantity || '',
      initialChickenAge: entryInfo.initialChickenAge || '',
      entryTime: entryInfo.entryTime || '',
      remainingFeed: Number.isFinite(remainingFeed) ? remainingFeed : '--',
      currentQuantity: currentQuantity || currentQuantity === 0 ? currentQuantity : '--',
      status: batch.status || 'active'
    }
    this._activeBatchId = batch.id
    const ageText = typeof summary.chickenAge === 'number' && !Number.isNaN(summary.chickenAge)
      ? summary.chickenAge
      : (summary.chickenAge || '--')
    const feedText = (typeof summary.feedSuggestion === 'number' && !Number.isNaN(summary.feedSuggestion))
      ? summary.feedSuggestion
      : (summary.feedSuggestion === 0 ? 0 : (summary.feedSuggestion || '--'))
    const stockDisplay = summary.currentQuantity === '--'
      ? '--'
      : `${summary.currentQuantity}`
    const ageLabel = speciesId === 'aquaculture' ? '养殖天数' : (speciesId === 'goose' ? '鹅龄' : '日龄')
    const feedLabel = speciesId === 'aquaculture' ? '单次' : '每羽'
    const stockLabel = speciesId === 'aquaculture' ? '存塘' : '存栏'
    const feedUnit = speciesId === 'aquaculture' ? '克' : '克'
    this.setData({
      batchSummary: summary,
      feedInfo: {
        speciesId,
        ageLabel,
        feedLabel,
        feedUnit,
        stockLabel,
        age: ageText !== '' ? ageText : '--',
        feedPerChicken: feedText !== '' ? feedText : '--',
        feedTotal: Math.round((totalFeedToday || 0) * 100) / 100,
        remainingFeed: Number.isFinite(remainingFeed) ? remainingFeed : '--',
        stock: stockDisplay
      },
      activeContext: context,
      contextSummary: buildContextSummary(context, summary)
    })
  },
  onLoad() {
    this.ensureWeather()
    this.refreshBatchSummary()
  },
  onShow() {
    this.onShowTabSelect()
    this.ensureWeather()
    this.refreshBatchSummary()
  },
  async ensureOpenid() {
    if (this._openid) return this._openid
    const cached = storage.getLocalUser() || {}
    let openid = cached.openid
    if (!openid) {
      try {
        openid = await cloud.loginAndEnsureUser(cached.profile || null)
        storage.setLocalUser({ ...cached, openid })
      } catch (err) {
        console.warn('ensureOpenid failed', err)
        openid = ''
      }
    }
    this._openid = openid
    return openid
  },
  getValidCachedWeather(openid) {
    if (!openid) return null
  const cached = storage.getCachedWeather(openid)
  if (!cached || !cached.weather || !cached.recordedAt) return null
  const now = Date.now()
  if (now - cached.recordedAt > USER_WEATHER_CACHE_TTL) return null
  if (cached.normalized) {
    const normalized = enrichWeatherWithLocation(cached.normalized, cached.location || null)
    const rebuilt = buildWeatherSnapshot(normalized, cached.recordedAt)
    if (rebuilt) {
      const updated = { ...cached, weather: rebuilt, normalized }
      storage.setCachedWeather(openid, updated)
      return updated
    }
  }
  return cached
  },
  async acquireWeatherSnapshot({ openid, location }) {
    const cached = this.getValidCachedWeather(openid)
    const stale = openid ? storage.getCachedWeather(openid) : null
    if (cached) {
      const normalized = cached.normalized || null
      const snapshot = cached.weather || (normalized ? buildWeatherSnapshot(normalized, cached.recordedAt) : null)
      return { snapshot, normalized, recordedAt: cached.recordedAt, source: 'cache' }
    }
    if (!location || typeof location.latitude !== 'number' || typeof location.longitude !== 'number') {
      if (stale) {
        const normalized = stale.normalized
          ? enrichWeatherWithLocation(stale.normalized, stale.location || null)
          : null
        const snapshot = stale.weather || (normalized ? buildWeatherSnapshot(normalized, stale.recordedAt) : null)
        return { snapshot, normalized, recordedAt: stale.recordedAt || 0, source: 'stale' }
      }
      return null
    }
    try {
      const response = await weatherService.getWeatherByLocation({ latitude: location.latitude, longitude: location.longitude })
      if (!response || (typeof response.status === 'number' && response.status !== 0)) {
        if (stale) {
          const normalized = stale.normalized
            ? enrichWeatherWithLocation(stale.normalized, stale.location || null)
            : null
          const snapshot = stale.weather || (normalized ? buildWeatherSnapshot(normalized, stale.recordedAt) : null)
          return { snapshot, normalized, recordedAt: stale.recordedAt || 0, source: 'stale' }
        }
        return null
      }
      const normalized = normalizeWeatherResponse(response)
      if (!normalized) return null
      const decoratedWeather = enrichWeatherWithLocation(normalized, location)
      const recordedAt = Date.now()
      const snapshot = buildWeatherSnapshot(decoratedWeather, recordedAt)
      if (openid) {
        storage.setCachedWeather(openid, {
          recordedAt,
          weather: snapshot,
          normalized: decoratedWeather,
          location: {
            latitude: location.latitude,
            longitude: location.longitude
          }
        })
      }
      return { snapshot, normalized: decoratedWeather, recordedAt, response, source: 'fresh' }
    } catch (err) {
      console.warn('fetch weather snapshot failed', err)
      if (stale) {
        const normalized = stale.normalized
          ? enrichWeatherWithLocation(stale.normalized, stale.location || null)
          : null
        const snapshot = stale.weather || (normalized ? buildWeatherSnapshot(normalized, stale.recordedAt) : null)
        return { snapshot, normalized, recordedAt: stale.recordedAt || 0, source: 'stale', error: err }
      }
      return null
    }
  },
  ensureWeather() {
    if (this._weatherLoading) return
    const { weatherUpdatedAt } = this.data
    const now = Date.now()
    if (weatherUpdatedAt && now - weatherUpdatedAt < 10 * 60 * 1000) return
    this.loadWeather()
  },
  async loadWeather() {
    if (this._weatherLoading) return
    this._weatherLoading = true
    this.setData({ weatherLoading: true, weatherError: '' })
    try {
      const loc = await getLocationIfPermitted()
      if (!loc) {
        this.setData({ weatherError: '未获取到定位，无法查询天气', weather: null })
        return
      }

      const { latitude, longitude } = loc
      let response = null

      try {
        response = await weatherService.getWeatherByLocation({ latitude, longitude })
      } catch (err) {
        if (err && err.code === 'WEATHER_KEY_MISSING') {
          this.setData({ weatherError: '请在 config.js 中配置腾讯位置服务 Key 以启用天气功能', weather: null })
        } else {
          const errMsg = err && (err.errMsg || err.message) ? (err.errMsg || err.message) : ''
          const message = errMsg || '天气获取失败，请稍后再试'
          this.setData({ weatherError: message, weather: null })
        }
        return
      }

      console.log('weather raw response', response)

      if (response && typeof response.status === 'number' && response.status !== 0) {
        const message = response.message || response.msg || `天气服务异常(${response.status})`
        this.setData({ weatherError: message, weather: null })
        return
      }

      const weather = normalizeWeatherResponse(response)
      if (weather) {
        const decoratedWeather = enrichWeatherWithLocation(weather, loc)
        const recordedAt = Date.now()
        const snapshot = buildWeatherSnapshot(decoratedWeather, recordedAt)
        const openid = await this.ensureOpenid().catch(() => '')
        if (openid) {
          storage.setCachedWeather(openid, {
            recordedAt,
            weather: snapshot,
            normalized: decoratedWeather,
            location: {
              latitude,
              longitude
            }
          })
        }
        this.setData({
          weather: decoratedWeather,
          weatherError: '',
          weatherUpdatedAt: recordedAt
        })
      } else {
        this.setData({ weatherError: '暂时无法解析天气数据', weather: null })
      }
    } finally {
      this._weatherLoading = false
      this.setData({ weatherLoading: false })
    }
  },
  async handleCapture({ remark = '', successMessage = '已保存到本地', type = 'general' } = {}) {
    try {
      const choose = await wx.chooseImage({ count: 1, sizeType: ['compressed'], sourceType: ['camera', 'album'] })
      const filePath = choose.tempFilePaths[0]
      const loc = await getLocationIfPermitted()
      const openid = await this.ensureOpenid().catch(() => '')
      // 首页为体验模式，拍照不绑定上下文/批次
      const context = {}
      const activeBatch = null
      let weatherSnapshot = null
      try {
        const weatherResult = await this.acquireWeatherSnapshot({ openid, location: loc })
        if (weatherResult && weatherResult.snapshot) {
          weatherSnapshot = weatherResult.snapshot
          if (weatherResult.normalized) {
            this.setData({
              weather: weatherResult.normalized,
              weatherError: '',
              weatherUpdatedAt: weatherResult.recordedAt || Date.now()
            })
          }
        }
      } catch (err) {
        console.warn('拍照时获取天气失败', err)
      }

      storage.addPhoto({
        tempFilePath: filePath,
        location: loc,
        remark,
        weather: weatherSnapshot,
        batchId: activeBatch ? activeBatch.id : '',
        type,
        context
      })
      wx.showToast({ title: successMessage })
      this.refreshBatchSummary()
    } catch (e) {
      wx.showToast({ title: '拍照取消', icon: 'none' })
    }
  },
  async onTakePhoto() {
    await this.handleCapture({ remark: '', successMessage: '已保存到本地', type: 'general' })
  },
  async onTakeDeadPhoto() {
    await this.handleCapture({ remark: '死鸡', successMessage: '死淘照片已保存', type: 'exception' })
  },
  onPressDown() { this.setData({ buttonScale: 0.96 }) },
  onPressUp() { this.setData({ buttonScale: 1 }) },
  goDaily() { wx.navigateTo({ url: '/pages/daily/context/index' }) },
  onGoAiPoints() { wx.navigateTo({ url: '/pages/aiPoints/index' }) },
  onGoAiDetect() { wx.navigateTo({ url: '/pages/aiDetection/index' }) },
  onGoAiWeigh() { wx.navigateTo({ url: '/pages/chatBot/chatBot?feature=weigh' }) },
  onGoAiTraits() { wx.navigateTo({ url: '/pages/chatBot/chatBot?feature=traits' }) },
  onGoAiSound() { wx.navigateTo({ url: '/pages/chatBot/chatBot?feature=sound' }) },
  onGoPdfMerge() { wx.navigateTo({ url: '/pages/pdfMerge/index' }) },
  onShowTabSelect() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 0 })
    }
  }
})
