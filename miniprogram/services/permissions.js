const EVENT_PERMISSIONS={STOCK:'production.stock',SUPPLEMENT:'production.supplement',TRANSFER:'production.transfer',HARVEST:'production.harvest',MORTALITY:'production.mortality',FEED:'production.feed',CLOSE_CYCLE:'production.close_cycle',OBSERVATION:'production.observation'}
const INVENTORY_PERMISSIONS={PURCHASE:'inventory.purchase',TRANSFER:'inventory.transfer',ISSUE:'inventory.issue',RETURN:'inventory.return',ALLOCATE:'allocations.create'}
function permissionState(bootstrap){const codes=bootstrap&&bootstrap.member&&bootstrap.member.permissions||[];const result={};codes.forEach(code=>{result[code]=true});return result}
const TABS=[{id:0,pagePath:'/pages/home/index',text:'工作台'},{id:1,pagePath:'/pages/ponds/index',text:'我的塘'},{id:2,pagePath:'/pages/gallery/index',text:'照片'},{id:3,pagePath:'/pages/user/index',text:'我的'}]
// 只看大屏的人只保留“工作台”和“我的”；职责来自 bootstrap.member.role_code。
const isScreenViewer=bootstrap=>!!(bootstrap&&bootstrap.member&&bootstrap.member.role_code==='SCREEN_VIEWER')
function visibleTabs(permissions={},hasCompany=false,capabilities={},screenViewer=false){return TABS.filter(item=>item.id===0||item.id===3||hasCompany&&!screenViewer&&(item.id===2?permissions['photos.read']||permissions['photos.submit']:capabilities.pond_maps===true||['structure.unit.read','production.feed','production.supplement','production.read','iot.telemetry.read','iot.alerts.read','iot.advice.read'].some(code=>permissions[code])))}
module.exports={EVENT_PERMISSIONS,INVENTORY_PERMISSIONS,permissionState,visibleTabs,isScreenViewer}
