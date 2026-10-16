const storage = require('./storage')
const cloud = require('./cloud')
const speciesConfig = require('./speciesConfig')

const ROLE_SUPER_ADMIN = 'super_admin'
const ROLE_TENANT_ADMIN = 'tenant_admin'
const ROLE_MANAGER = 'manager'
const ROLE_STAFF = 'staff'

let speciesMetaCache = null
let speciesMetaFetchedAt = 0

function buildFallbackTree() {
  speciesConfig.setRemoteSpecies([])
  const species = speciesConfig.getSpeciesList()
  const groups = []
  const units = []
  species.forEach((item) => {
    const baseId = item.id || item.code
    const groupA = { id: `${baseId}-group-a`, speciesId: item.id, name: `${item.name}一组`, managerIds: [], assigneeIds: [] }
    const groupB = { id: `${baseId}-group-b`, speciesId: item.id, name: `${item.name}二组`, managerIds: [], assigneeIds: [] }
    groups.push(groupA, groupB)
    units.push(
      { id: `${groupA.id}-unit-1`, speciesId: item.id, groupId: groupA.id, code: '001', name: `${item.name}场 1 号`, managerIds: [], assigneeIds: [] },
      { id: `${groupA.id}-unit-2`, speciesId: item.id, groupId: groupA.id, code: '002', name: `${item.name}场 2 号`, managerIds: [], assigneeIds: [] },
      { id: `${groupB.id}-unit-1`, speciesId: item.id, groupId: groupB.id, code: '003', name: `${item.name}场 3 号`, managerIds: [], assigneeIds: [] },
      { id: `${groupB.id}-unit-2`, speciesId: item.id, groupId: groupB.id, code: '004', name: `${item.name}场 4 号`, managerIds: [], assigneeIds: [] }
    )
  })
  return { species, groups, units, updatedAt: Date.now(), fallback: true, resourceVersion: 0 }
}

function normalizeRole(role) {
  if (!role || typeof role !== 'object') {
    return {
      role: ROLE_STAFF,
      tenantId: '',
      assignedGroupIds: [],
      assignedUnitIds: [],
      nicknameSnapshot: ''
    }
  }
  const assignedGroupIds = Array.isArray(role.assignedGroupIds) ? role.assignedGroupIds.slice() : []
  const assignedUnitIds = Array.isArray(role.assignedUnitIds) ? role.assignedUnitIds.slice() : []
  let mergedRole = role.role || ROLE_STAFF
  if (mergedRole === 'admin') mergedRole = ROLE_TENANT_ADMIN
  if (![ROLE_SUPER_ADMIN, ROLE_TENANT_ADMIN, ROLE_MANAGER, ROLE_STAFF].includes(mergedRole)) {
    mergedRole = ROLE_STAFF
  }
  return {
    role: mergedRole,
    tenantId: role.tenantId || '',
    assignedGroupIds,
    assignedUnitIds,
    nicknameSnapshot: role.nicknameSnapshot || role.nickname || ''
  }
}

function filterTreeByRole(tree, roleInfo) {
  const role = normalizeRole(roleInfo)
  if (role.role !== ROLE_STAFF) return tree
  const assignSet = new Set(role.assignedUnitIds)
  const groupSet = new Set(role.assignedGroupIds)
  const noAssignments = assignSet.size === 0 && groupSet.size === 0
  if (noAssignments) {
    return {
      species: [],
      groups: [],
      units: [],
      updatedAt: tree.updatedAt,
      fallback: tree.fallback || false
    }
  }
  const filteredUnits = (tree.units || []).filter(unit => {
    if (assignSet.size && assignSet.has(unit.id)) return true
    if (groupSet.size && groupSet.has(unit.groupId)) return true
    return false
  })
  const allowedGroupIds = new Set(filteredUnits.map(u => u.groupId))
  role.assignedGroupIds.forEach(id => allowedGroupIds.add(id))
  const filteredGroups = (tree.groups || []).filter(group => allowedGroupIds.has(group.id))
  const speciesIds = new Set(filteredGroups.map(group => group.speciesId))
  filteredUnits.forEach(unit => speciesIds.add(unit.speciesId))
  const filteredSpecies = (tree.species || []).filter(spec => speciesIds.has(spec.id))
  return {
    species: filteredSpecies,
    groups: filteredGroups,
    units: filteredUnits,
    updatedAt: tree.updatedAt,
    fallback: tree.fallback || false
  }
}

async function fetchResourceTreeFromCloud(tenantId) {
  try {
    const result = await cloud.fetchResourceTree({ tenantId })
    if (result && result.species) return result
  } catch (err) {
    console.warn('fetch resource tree failed, fallback to local', err)
  }
  return null
}

async function getResourceTree({ tenantId = '', forceRefresh = false, expectedVersion = null } = {}) {
  if (!tenantId) return buildFallbackTree()
  if (!forceRefresh) {
    const cached = storage.getCachedResourceTree(tenantId)
    if (cached && Array.isArray(cached.species) && cached.species.length) {
      if (expectedVersion !== null && Number.isFinite(expectedVersion)) {
        if (Number(cached.resourceVersion) !== Number(expectedVersion)) {
          // cached version is stale, force refresh below
        } else {
          speciesConfig.setRemoteSpecies(cached.species, {
            defaultId: cached.species[0] ? (cached.species[0]._id || cached.species[0].id || cached.species[0].code) : ''
          })
          return cached
        }
      } else {
        speciesConfig.setRemoteSpecies(cached.species, {
          defaultId: cached.species[0] ? (cached.species[0]._id || cached.species[0].id || cached.species[0].code) : ''
        })
        return cached
      }
    }
  }
  const remote = await fetchResourceTreeFromCloud(tenantId)
  const tree = remote || buildFallbackTree()
  const resourceVersion = Number.isFinite(remote && remote.resourceVersion)
    ? Number(remote.resourceVersion)
    : 0
  if (remote && Array.isArray(remote.species)) {
    speciesConfig.setRemoteSpecies(remote.species, {
      defaultId: remote.species[0] ? (remote.species[0]._id || remote.species[0].id || remote.species[0].code) : ''
    })
  } else if (!remote) {
    speciesConfig.setRemoteSpecies([])
  }
  const snapshot = { ...tree, resourceVersion }
  storage.setCachedResourceTree(tenantId, snapshot)
  return snapshot
}

async function refreshResourceTree(tenantId) {
  if (tenantId) {
    storage.clearCachedResourceTree(tenantId)
  } else {
    storage.clearCachedResourceTree()
  }
  return getResourceTree({ tenantId, forceRefresh: true })
}

async function getUserRole(openid) {
  try {
    const role = await cloud.getUserRole(openid)
    return normalizeRole(role)
  } catch (err) {
    console.warn('get user role failed, fallback to staff', err)
    return normalizeRole({ role: 'staff' })
  }
}

function getSpeciesOptions(tree) {
  const speciesList = speciesConfig.getSpeciesList()
  const availableIds = new Set(
    (tree.species || []).map(item => item && (item.id || item._id || item.code)).filter(Boolean)
  )
  const options = speciesList
    .filter(item => !availableIds.size || availableIds.has(item.id))
    .map(item => ({
      id: item.id,
      name: item.name,
      category: item.category || ''
    }))
  if (options.length) return options
  return speciesList
}

function getGroupOptions(tree, speciesId) {
  return (tree.groups || [])
    .filter(group => !speciesId || group.speciesId === speciesId)
    .map(group => ({ id: group.id, name: group.name, speciesId: group.speciesId }))
}

function getUnitOptions(tree, groupId) {
  return (tree.units || [])
    .filter(unit => !groupId || unit.groupId === groupId)
    .map(unit => ({
      id: unit.id,
      name: unit.name || unit.code || unit.id,
      groupId: unit.groupId,
      speciesId: unit.speciesId,
      code: unit.code || ''
    }))
}

function resolveContext(tree, { speciesId, groupId, unitId }) {
  const speciesItem = (tree.species || []).find(item => item.id === speciesId) || null
  const groupItem = (tree.groups || []).find(item => item.id === groupId) || null
  const unitItem = (tree.units || []).find(item => item.id === unitId) || null
  if (!unitItem && !groupItem && !speciesItem) return null
  return {
    speciesId: speciesItem ? speciesItem.id : (groupItem ? groupItem.speciesId : (unitItem ? unitItem.speciesId : speciesId)),
    speciesName: speciesItem ? speciesItem.name : '',
    groupId: groupItem ? groupItem.id : (unitItem ? unitItem.groupId : groupId || ''),
    groupName: groupItem ? groupItem.name : '',
    unitId: unitItem ? unitItem.id : unitId || '',
    unitName: unitItem ? (unitItem.name || unitItem.code || unitItem.id) : '',
    role: '',
    assignedIds: []
  }
}

async function saveSpecies(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少物种参数')
  const tenantId = data.tenantId || ''
  const res = await cloud.saveSpecies(data)
  await refreshResourceTree(tenantId)
  return res
}

async function deleteSpecies({ id, tenantId = '' } = {}) {
  if (!id) throw new Error('缺少物种ID')
  const res = await cloud.deleteSpecies({ id, tenantId })
  await refreshResourceTree(tenantId)
  return res
}

async function listSpeciesTemplates(params = {}) {
  const res = await cloud.listSpeciesTemplates(params)
  return res
}

async function saveSpeciesTemplate(data = {}) {
  const res = await cloud.saveSpeciesTemplate(data)
  return res
}

async function deleteSpeciesTemplate(id) {
  const res = await cloud.deleteSpeciesTemplate(id)
  return res
}

async function saveGroup(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少管理组参数')
  const tenantId = data.tenantId || ''
  const res = await cloud.saveGroup(data)
  await refreshResourceTree(tenantId)
  return res
}

async function saveUnit(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少养殖单元参数')
  const tenantId = data.tenantId || ''
  const res = await cloud.saveUnit(data)
  await refreshResourceTree(tenantId)
  return res
}

async function listUserRoles(params = {}) {
  const res = await cloud.listUserRoles(params)
  return res
}

async function saveUserRole(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少权限参数')
  const res = await cloud.saveUserRole(data)
  return res
}

async function removeUserRole(openid, options = {}) {
  const res = await cloud.removeUserRole(openid, options)
  return res
}

async function listAuditLogs(params = {}) {
  const res = await cloud.listAuditLogs(params)
  const list = Array.isArray(res.list) ? res.list : []
  const mapped = list.map(item => ({
    id: item.id || '',
    action: item.action || '',
    actionLabel: mapAuditAction(item.action),
    tenantId: item.tenantId || '',
    targetType: item.targetType || '',
    targetId: item.targetId || '',
    operatorOpenid: item.operatorOpenid || '',
    operatorRole: item.operatorRole || '',
    operatedAt: item.operatedAt || 0,
    operatedAtLabel: formatDateTime(item.operatedAt),
    operatorRoleLabel: mapRoleLabel(item.operatorRole),
    beforeSnapshot: item.beforeSnapshot || null,
    afterSnapshot: item.afterSnapshot || null,
    beforeSnapshotLabel: formatSnapshot(item.beforeSnapshot),
    afterSnapshotLabel: formatSnapshot(item.afterSnapshot)
  }))
  return {
    ...res,
    list: mapped
  }
}

async function syncGroupUnitStructure(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少同步参数')
  const res = await cloud.syncGroupUnitStructure(data)
  await refreshResourceTree(data.tenantId || '')
  return res
}

async function listTenants(params = {}) {
  const res = await cloud.listTenants(params)
  return res
}

function mapAuditAction(action) {
  const map = {
    'tenant.create': '创建授权企业',
    'tenant.update': '更新授权企业',
    'species.create': '新增物种',
    'species.update': '更新物种',
    'group.create': '新增管理组',
    'group.update': '更新管理组',
    'unit.create': '新增养殖单元',
    'unit.update': '更新养殖单元',
    'structure.sync': '同步结构',
    'user_role.create': '新增角色',
    'user_role.update': '更新角色',
    'user_role.remove': '移除角色'
  }
  return map[action] || action || '未知操作'
}

function mapRoleLabel(role) {
  const map = {
    super_admin: '超级管理员',
    tenant_admin: '总管理员',
    manager: '经理',
    staff: '员工'
  }
  return map[role] || role || ''
}

function formatDateTime(ts) {
  if (!ts) return '未记录'
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return '未记录'
  const pad = n => (n < 10 ? `0${n}` : `${n}`)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return ''
  try {
    return JSON.stringify(snapshot, null, 2)
  } catch (err) {
    return Object.prototype.toString.call(snapshot)
  }
}

async function saveTenant(data) {
  if (!data || typeof data !== 'object') throw new Error('缺少授权企业参数')
  const res = await cloud.saveTenant(data)
  return res
}

async function searchUsers(params = {}) {
  if (!params || typeof params !== 'object') params = {}
  const res = await cloud.searchUsers(params)
  return res
}

async function listSpecies(params = {}) {
  const res = await cloud.listSpecies(params)
  return res
}

async function getSpeciesMeta(forceRefresh = false) {
  const now = Date.now()
  if (!forceRefresh && speciesMetaCache && now - speciesMetaFetchedAt < 5 * 60 * 1000) {
    return speciesMetaCache
  }
  const meta = await cloud.getSpeciesMeta({ force: forceRefresh })
  speciesMetaCache = meta
  speciesMetaFetchedAt = now
  return meta
}

module.exports = {
  getResourceTree,
  refreshResourceTree,
  getUserRole,
  filterTreeByRole,
  getSpeciesOptions,
  getGroupOptions,
  getUnitOptions,
  resolveContext,
  normalizeRole,
  buildFallbackTree,
  saveSpecies,
  deleteSpecies,
  listSpeciesTemplates,
  saveSpeciesTemplate,
  deleteSpeciesTemplate,
  saveGroup,
  saveUnit,
  listUserRoles,
  saveUserRole,
  listAuditLogs,
  removeUserRole,
  syncGroupUnitStructure,
  listTenants,
  saveTenant,
  searchUsers,
  listSpecies,
  getSpeciesMeta
}
