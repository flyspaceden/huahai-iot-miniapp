const {displayError}=require('../../services/labels')
const f = require('../../services/farm')
const { createRulePage } = require('../../services/rule-page')
const { createRuleCenter } = require('../../services/rule-center')
const api = createRuleCenter(f.api), commandKey = 'rule-center-weather-command:v1'
const providers = [{ code: null, name: '预报未启用' }, { code: 'TENCENT_LOCATION', name: '腾讯位置服务 · 未来24小时' }]
function pointsFor(sources, selected) {
  const points = sources.point_options || []
  return [...points, ...selected.filter(id => !points.some(row => row.point_id === id)).map(point_id => ({ point_id, name: '原气象测点（当前目录待核对）', unavailable: true }))].map(row => ({ ...row, checked: selected.includes(row.point_id) }))
}
function validSource(value, id) {
  if (!value || value.station_id !== id || !Number.isSafeInteger(value.version) || !value.permissions || !value.permissions.can_configure || !value.forecast || !value.observed || !Array.isArray(value.point_options)) throw Error('来源设置未完整读取或当前无配置权限，请重新读取')
  return value
}
Page(createRulePage(f, {
  ordinaryDraft:{pendingKey(){return commandKey},
    prefix:'ordinary-form:weather:',resumeKey:'ordinary-last:weather',key(){return 'ordinary-form:weather:'+(this.sourceStation||this.options.station_id||'chooser')},prepare(fields){this.sourceStation=fields.stationId},
    base(){return {stationId:this.data.stationId,version:this.data.sources?this.data.sources.version:0}},versionText:v=>'来源第'+v.version+'版',
    commandMatches:(fields,command)=>fields.stationId===command.station_id,
    capture(){return this.data.sources?{stationId:this.data.stationId,provider:this.data.provider,pointIds:this.data.pointIds,reason:this.data.reason,dirty:this.data.dirty}:null},
    allowed(fields){return !!f.permissions()['iot.weather.configure']&&!!(this.data.sources&&this.data.sources.permissions.can_configure)&&this.data.stationId===fields.stationId&&this.data.stations.some(row=>row.station_id===fields.stationId)},
    restore(fields,ack){this.setData({provider:fields.provider,providerIndex:providers.findIndex(row=>row.code===fields.provider),pointIds:fields.pointIds,points:pointsFor(this.data.sources,fields.pointIds),reason:fields.reason,dirty:fields.dirty,...(ack?{conflict:false}:{})})},
    rebase(fields){if(fields.pointIds.some(id=>!this.data.sources.point_options.some(row=>row.point_id===id)))throw Error('原气象测点已不在当前目录，请取消该选择后重新核对');return fields},
    watch:['provider','points','input'],commits:['save'],accepts:['readCurrent'],discards:['cancelChanges']
  },

  data: { stations: [], stationId: '', stationIndex: -1, sources: null, providers, providerIndex: -1, provider: null, points: [], pointIds: [], reason: '', pending: false, conflict: false, dirty: false },
  onLoad(options) { this.sourceStation = options.station_id || '' },
  load: async function(scope, sequence) {
    if (!f.permissions()['iot.weather.configure']) throw Error('暂无气象来源配置权限')
    this.command = f.session.load(commandKey, null)
    if (this.command) this.setData({ pending: true, notice: '上次保存结果待确认，请继续原请求。' })
    const value = await api.weatherSourceOptions()
    if (!this.current(scope, sequence)) return
    if (!Array.isArray(value.items) || !value.items.every(row => typeof row.station_id === 'string' && typeof row.name === 'string')) throw Error('可配置基地目录未完整读取，请重新读取')
    const stationId = this.command ? this.command.station_id : this.sourceStation
    const index = value.items.findIndex(row => row.station_id === stationId)
    this.sourceStation = index >= 0 ? stationId : ''
    this.setData({ stations: value.items, stationId: this.sourceStation, stationIndex: index })
    if (this.command && index < 0) throw Error('原操作的基地不在当前授权范围，暂不能继续请求')
    if (!this.sourceStation) return
    const sources = validSource(await api.weatherSources(this.sourceStation), this.sourceStation)
    if (!this.current(scope, sequence)) return
    const body = this.command ? this.command.body : null
    const provider = body ? body.provider : sources.forecast.provider || null
    const pointIds = body ? body.observed_point_ids : sources.observed.point_ids || []
    if (!Array.isArray(pointIds) || !providers.some(row => row.code === provider)) throw Error('来源设置或原操作需要核对，请重新读取')
    this.setData({ sources, provider, providerIndex: providers.findIndex(row => row.code === provider), pointIds, points: pointsFor(sources, pointIds), reason: body ? body.reason : '' })
  },
  methods: {
    editable() { return !this.hidden && !this.data.loading && !this.data.saving && !this.data.pending && this.loadedGeneration === f.session.snapshot().generation && !!f.permissions()['iot.weather.configure'] },
    station(e) { if (!this.editable() || this.data.dirty) return; const row = this.data.stations[Number(e.detail.value)]; if (!row) return; this.sourceStation = row.station_id; return this.reload() },
    provider(e) { if (!this.editable()) return; const row = providers[Number(e.detail.value)]; if (!row) return; this.setData({ provider: row.code, providerIndex: Number(e.detail.value), dirty: true }) },
    points(e) { if (!this.editable()) return; const pointIds = e.detail.value; if (!Array.isArray(pointIds) || pointIds.some(id => !this.data.points.some(row => row.point_id === id && (!row.unavailable || row.checked)))) return; this.setData({ pointIds, points: pointsFor(this.data.sources, pointIds), dirty: true }) },
    input(e) { if (this.editable()) this.setData({ reason: e.detail.value, dirty: true }) },
    cancelChanges() { if (!this.editable() || !this.data.sources) return; const provider = this.data.sources.forecast.provider || null, pointIds = this.data.sources.observed.point_ids || []; this.setData({ provider, providerIndex: providers.findIndex(row => row.code === provider), pointIds, points: pointsFor(this.data.sources, pointIds), reason: '', dirty: false, error: '', notice: '未保存的修改已取消' }) },
    async save() {
      if (!this.editable() || this.data.conflict || !this.data.sources) return
      try {
        const { stationId, sources, provider, pointIds, reason } = this.data
        if (!sources.permissions.can_configure || !this.data.stations.some(row => row.station_id === stationId)) throw Error('基地配置权限需要重新核对')
        if (!provider && !pointIds.length) throw Error('请选择预报来源或至少一个气象测点')
        if (pointIds.some(id => !(sources.point_options || []).some(row => row.point_id === id))) throw Error('原气象测点已不在当前目录，请取消后重新选择')
        if (!reason.trim()) throw Error('请填写变更原因')
        const command = { station_id: stationId, body: { client_command_id: f.uuid(), expected_version: sources.version, provider, observed_point_ids: [...pointIds], reason: reason.trim() } }
        f.session.save(commandKey, command); this.command = command; this.setData({ pending: true }); return this.retry()
      } catch (error) { this.setData({ error: displayError(error) }) }
    },
    async retry() {
      const scope = f.session.snapshot(), sequence = this.sequence, command = this.command
      if (!command || this.hidden || this.loadedGeneration !== scope.generation || this.data.saving || !f.permissions()['iot.weather.configure'] || !this.data.sources || !this.data.sources.permissions.can_configure || !this.data.stations.some(row => row.station_id === command.station_id)) return
      this.setData({ saving: true, error: '' })
      try {
        const value = await api.saveWeatherSources(command.station_id, command.body)
        if (!this.current(scope, sequence)) return
        if (!value || value.station_id !== command.station_id || value.version !== command.body.expected_version + 1) throw Error('保存回执待确认，请继续原请求')
        this.clearOrdinaryDraft(); f.session.save(commandKey, null); this.command = null; this.sourceStation = command.station_id
        await this.reload()
        if (this.current(scope, this.sequence)) this.setData({ notice: '气象来源已保存' })
      } catch (error) {
        if (!this.current(scope, sequence) && !f.sessionExpired(error, scope)) return
        if ([401, 403].includes(error.status)) { this.fail(error, scope, sequence); return }
        if (error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) { f.session.save(commandKey, null); this.command = null; this.setData({ pending: false, conflict: error.reason_code === 'VERSION_CONFLICT' }) }
        this.setData({ error: displayError(error) })
      } finally { if (this.current(scope, sequence)) this.setData({ saving: false }) }
    },
    async readCurrent() {
      if (!this.editable() || !this.data.stationId) return
      const scope = f.session.snapshot(), sequence = this.sequence, id = this.data.stationId
      this.setData({ saving: true, error: '' })
      try {
        const options = await api.weatherSourceOptions()
        if (!this.current(scope, sequence)) return
        if (!Array.isArray(options.items) || !options.items.every(row => typeof row.station_id === 'string' && typeof row.name === 'string') || !options.items.some(row => row.station_id === id)) { this.clear('基地授权范围已变化，请重新读取'); return }
        this.setData({ stations: options.items, stationIndex: options.items.findIndex(row => row.station_id === id) })
        const sources = validSource(await api.weatherSources(id), id)
        if (!this.current(scope, sequence)) return
        this.setData({ sources, points: pointsFor(sources, this.data.pointIds), conflict: false, notice: '已读取当前版本，你的选择与原因已保留，请核对后保存。' })
      } catch (error) { this.fail(error, scope, sequence) }
      finally { if (this.current(scope, sequence)) this.setData({ saving: false }) }
    }
  }
}))
