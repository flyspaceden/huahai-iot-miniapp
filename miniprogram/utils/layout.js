let cachedInfo = null
let cachedHeights = null

function ensureSystemInfo() {
  if (cachedInfo) return cachedInfo
  try {
    cachedInfo = wx.getSystemInfoSync() || {}
  } catch (err) {
    cachedInfo = {}
  }
  return cachedInfo
}

function getWindowHeight() {
  const info = ensureSystemInfo()
  if (info && info.safeArea && info.safeArea.height) {
    return info.safeArea.height
  }
  return info && info.windowHeight ? info.windowHeight : 667
}

function formatHeight(value) {
  const min = 360
  const height = Math.max(min, Math.round(value))
  return `${height}px`
}

function computePopupHeights() {
  const windowHeight = getWindowHeight()
  return {
    full: formatHeight(windowHeight),
    drawer: formatHeight(windowHeight * 0.92),
    xl: formatHeight(windowHeight * 0.86),
    lg: formatHeight(windowHeight * 0.8),
    md: formatHeight(windowHeight * 0.68),
    sm: formatHeight(windowHeight * 0.5),
    xs: formatHeight(windowHeight * 0.4)
  }
}

function getPopupHeights() {
  if (!cachedHeights) {
    cachedHeights = computePopupHeights()
  }
  return cachedHeights
}

function getPopupHeight(ratio = 0.7) {
  return formatHeight(getWindowHeight() * ratio)
}

module.exports = {
  getWindowHeight,
  getPopupHeights,
  getPopupHeight
}
