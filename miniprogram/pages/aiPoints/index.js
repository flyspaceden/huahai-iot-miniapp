const cloud = require('../../services/cloud')

const STATUS_MAP = {
  idle: { label: '准备就绪', description: '上传或拍照开始检测' },
  uploading: { label: '上传中', description: '正在上传图片...' },
  processing: { label: '分析中', description: '模型正在分析，请稍候' },
  done: { label: '分析完成', description: '分析完成，查看下方识别结果。' },
  error: { label: '分析失败', description: '处理失败，请稍后重试。' }
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min
  return Math.min(Math.max(value, min), max)
}

function pickLabel(source, fallback) {
  if (!source) return fallback
  if (typeof source === 'string') return source
  if (source.label) return source.label
  if (source.name) return source.name
  if (source.speciesLabel) return source.speciesLabel
  if (source.speciesName) return source.speciesName
  if (source.species) return source.species
  if (source.id) return source.id
  return fallback
}

Page({
  data: {
    status: 'idle',
    statusLabel: STATUS_MAP.idle.label,
    statusMessage: STATUS_MAP.idle.description,
    isBusy: false,
    previewImage: '',
    annotatedImage: '',
    speciesSummary: [],
    boxes: [],
    inferenceTime: '',
    requestId: '',
    errorMessage: ''
  },
  onTapSelect(e) {
    const source = e.currentTarget.dataset.source || 'album'
    if (this.data.isBusy) return
    this.chooseImage(source)
  },
  async chooseImage(source) {
    const sourceType = source === 'camera' ? ['camera'] : ['album']
    try {
      const res = await wx.chooseImage({
        count: 1,
        sizeType: ['compressed'],
        sourceType
      })
      if (!res.tempFilePaths || !res.tempFilePaths[0]) {
        return
      }
      const tempFilePath = res.tempFilePaths[0]
      this.setData({
        previewImage: tempFilePath,
        annotatedImage: '',
        speciesSummary: [],
        boxes: [],
        inferenceTime: '',
        requestId: '',
        errorMessage: ''
      })
      await this.uploadAndAnalyze(tempFilePath)
    } catch (err) {
      if (err && typeof err.errMsg === 'string' && err.errMsg.includes('cancel')) {
        this.setStatus('idle')
        return
      }
      console.error('chooseImage error', err)
      const message = (err && (err.errMsg || err.message)) || '选择图片失败，请重试'
      this.setData({ errorMessage: message })
      this.setStatus('error', message)
    }
  },
  async uploadAndAnalyze(filePath) {
    const extMatch = filePath.match(/\.([a-zA-Z0-9]+)(\?|$)/)
    const ext = extMatch ? extMatch[1] : 'jpg'
    const cloudPath = `ai-points/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`
    this.setStatus('uploading', '正在上传图片...')
    try {
      const fileId = await cloud.uploadToCloud(filePath, cloudPath)
      if (!fileId) {
        throw new Error('上传失败，未返回文件 ID')
      }
      this.setStatus('processing', '模型正在分析，请稍候...')
      const payload = await this.callInference(fileId)
      await this.handleInferenceResult(payload)
    } catch (err) {
      console.error('uploadAndAnalyze failed', err)
      const message = err && (err.displayMessage || err.message || err.errMsg)
        ? (err.displayMessage || err.message || err.errMsg)
        : '处理失败，请稍后重试'
      this.setData({ errorMessage: message })
      this.setStatus('error', message)
    }
  },
  async callInference(fileId) {
    try {
      const { result } = await wx.cloud.callFunction({
        name: 'aiCounter',
        data: {
          fileId,
          returnAnnotated: true,
          taskType: 'segmentation_counting'
        },
        config: { timeout: 60000 }
      })
      if (!result) throw new Error('云函数未返回结果')
      if (result.error) {
        const err = new Error(result.message || '模型推理失败')
        err.code = result.code || ''
        err.displayMessage = err.message
        throw err
      }
      if (result.success === false && result.message) {
        const err = new Error(result.message)
        err.code = result.code || ''
        err.displayMessage = result.message
        throw err
      }
      if (typeof result.code === 'number' && result.code !== 0 && result.data === undefined) {
        const err = new Error(result.message || `模型推理失败(${result.code})`)
        err.code = result.code
        err.displayMessage = err.message
        throw err
      }
      return result.data || result.result || result
    } catch (err) {
      if (err && err.errMsg) {
        const msg = err.errMsg
        if (msg.includes('is not exist') || msg.includes('not found')) {
          err.displayMessage = '未找到云函数 aiCounter，请先在腾讯云部署模型推理服务。'
        }
      }
      throw err
    }
  },
  async handleInferenceResult(payload) {
    const summary = this.normalizeSummary(payload)
    const rawBoxes = payload && (payload.instances || payload.objects || payload.boxes || payload.detections || [])
    const boxes = Array.isArray(rawBoxes) ? rawBoxes.map((item, idx) => this.normalizeBox(item, idx)).filter(Boolean) : []
    const annotatedCandidates = []
    if (payload) {
      const candidateFields = [
        payload.annotatedImageUrl,
        payload.annotatedImage,
        payload.annotatedUrl,
        payload.renderedImageUrl,
        payload.resultUrl,
        payload.overlayUrl,
        payload.maskUrl,
        payload.outputUrl,
        payload.annotatedFileId,
        payload.resultFileId,
        payload.fileId
      ]
      candidateFields.forEach((candidate) => {
        if (candidate) annotatedCandidates.push(candidate)
      })
    }
    let annotatedImage = ''
    for (const candidate of annotatedCandidates) {
      // eslint-disable-next-line no-await-in-loop
      const resolved = await this.resolveFileUrl(candidate)
      if (resolved) {
        annotatedImage = resolved
        break
      }
    }
    const inferenceTime = payload && (payload.inferenceTime || payload.durationMs || payload.latencyMs || payload.elapsedMs || payload.timeCostMs)
    const requestId = payload && (payload.requestId || payload.jobId || payload.taskId || payload.traceId)
    this.setData({
      annotatedImage,
      speciesSummary: summary,
      boxes,
      inferenceTime: inferenceTime ? Math.round(inferenceTime) : '',
      requestId: requestId || '',
      errorMessage: ''
    })
    const hasResult = summary.length || boxes.length || annotatedImage
    const message = hasResult ? '分析完成，查看下方识别结果。' : '分析完成，请检查返回数据。'
    this.setStatus('done', message)
  },
  normalizeSummary(payload) {
    if (!payload) return []
    const list = []
    const candidates = payload.speciesSummary || payload.summary || payload.counts || payload.statistics
    if (Array.isArray(candidates)) {
      candidates.forEach((item, idx) => {
        if (!item) return
        const rawCount = item.count ?? item.quantity ?? item.value ?? item.total
        const count = Number(rawCount)
        if (!Number.isFinite(count)) return
        const label = pickLabel(item, `物种${idx + 1}`)
        list.push({
          id: item.id || item.species || `${idx}`,
          label,
          count
        })
      })
    } else if (candidates && typeof candidates === 'object') {
      Object.keys(candidates).forEach((key, idx) => {
        const count = Number(candidates[key])
        if (!Number.isFinite(count)) return
        list.push({
          id: key || `${idx}`,
          label: key || `物种${idx + 1}`,
          count
        })
      })
    }
    if (!list.length) {
      const fallbacks = [
        { label: '鸡', count: payload.count },
        { label: '鸡', count: payload.chickenCount },
        { label: pickLabel(payload, '目标'), count: payload.quantity }
      ]
      fallbacks.forEach((item, idx) => {
        const count = Number(item.count)
        if (Number.isFinite(count)) {
          list.push({ id: `fallback-${idx}`, label: item.label, count })
        }
      })
    }
    return list
  },
  normalizeBox(instance, idx) {
    if (!instance) return null
    const source = instance.bbox || instance.box || instance.rect || instance.bounds || instance.region
    let x
    let y
    let w
    let h
    if (Array.isArray(source)) {
      [x, y, w, h] = source
    } else if (source && typeof source === 'object') {
      x = source.x ?? source.left ?? source.l ?? source[0]
      y = source.y ?? source.top ?? source.t ?? source[1]
      w = source.width ?? source.w ?? source.right ?? source.r ?? source[2]
      h = source.height ?? source.h ?? source.bottom ?? source.b ?? source[3]
      if (typeof source.right === 'number' && typeof source.left === 'number') {
        w = source.right - source.left
      }
      if (typeof source.bottom === 'number' && typeof source.top === 'number') {
        h = source.bottom - source.top
      }
    } else {
      return null
    }
    const width = instance.imageWidth || instance.width
    const height = instance.imageHeight || instance.height
    const numericX = Number(x)
    const numericY = Number(y)
    const numericW = Number(w)
    const numericH = Number(h)
    if (![numericX, numericY, numericW, numericH].every(Number.isFinite)) return null
    let leftRatio = numericX
    let topRatio = numericY
    let widthRatio = numericW
    let heightRatio = numericH
    const values = [numericX, numericY, numericW, numericH]
    const exceedsOne = values.some(value => value > 1)
    const nonNegative = values.every(value => value >= 0)
    if (exceedsOne && width && height) {
      leftRatio = numericX / width
      topRatio = numericY / height
      widthRatio = numericW / width
      heightRatio = numericH / height
    } else if (exceedsOne && instance.imageSize && Array.isArray(instance.imageSize) && instance.imageSize.length >= 2) {
      leftRatio = numericX / Number(instance.imageSize[0])
      topRatio = numericY / Number(instance.imageSize[1])
      widthRatio = numericW / Number(instance.imageSize[0])
      heightRatio = numericH / Number(instance.imageSize[1])
    }
    if (!nonNegative) return null
    if ([leftRatio, topRatio, widthRatio, heightRatio].some(value => !Number.isFinite(value))) return null
    if ([widthRatio, heightRatio].some(value => value <= 0)) return null
    return {
      id: instance.id || instance.instanceId || `box-${idx}`,
      label: pickLabel(instance, '目标'),
      left: clamp(leftRatio * 100, 0, 100).toFixed(2),
      top: clamp(topRatio * 100, 0, 100).toFixed(2),
      width: clamp(widthRatio * 100, 0, 100).toFixed(2),
      height: clamp(heightRatio * 100, 0, 100).toFixed(2),
      confidenceText: this.formatConfidence(instance)
    }
  },
  formatConfidence(instance) {
    const raw = instance && (instance.confidence ?? instance.score ?? instance.probability)
    const value = Number(raw)
    if (!Number.isFinite(value)) return ''
    if (value > 1) {
      return `${Math.round(value)}`
    }
    return `${Math.round(value * 100)}%`
  },
  async resolveFileUrl(ref) {
    if (!ref) return ''
    if (typeof ref === 'string') {
      if (ref.startsWith('cloud://')) {
        try {
          const fileList = await cloud.getTempUrls([ref])
          if (Array.isArray(fileList) && fileList.length && fileList[0].tempFileURL) {
            return fileList[0].tempFileURL
          }
        } catch (err) {
          console.warn('getTempUrls failed', err)
        }
        return ''
      }
      return ref
    }
    if (ref.tempFileURL) return ref.tempFileURL
    if (ref.fileID) return this.resolveFileUrl(ref.fileID)
    if (ref.fileId) return this.resolveFileUrl(ref.fileId)
    return ''
  },
  setStatus(status, message = '') {
    const meta = STATUS_MAP[status] || STATUS_MAP.idle
    const finalMessage = message || meta.description
    const isBusy = status === 'uploading' || status === 'processing'
    this.setData({
      status,
      statusLabel: meta.label,
      statusMessage: finalMessage,
      isBusy
    })
  },
  onReset() {
    this.setData({
      status: 'idle',
      statusLabel: STATUS_MAP.idle.label,
      statusMessage: STATUS_MAP.idle.description,
      isBusy: false,
      previewImage: '',
      annotatedImage: '',
      speciesSummary: [],
      boxes: [],
      inferenceTime: '',
      requestId: '',
      errorMessage: ''
    })
  }
})
