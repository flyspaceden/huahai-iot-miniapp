const EVENT_PERMISSIONS={STOCK:'production.stock',SUPPLEMENT:'production.supplement',TRANSFER:'production.transfer',HARVEST:'production.harvest',MORTALITY:'production.mortality',FEED:'production.feed',CLOSE_CYCLE:'production.close_cycle',OBSERVATION:'production.observation'}
const INVENTORY_PERMISSIONS={PURCHASE:'inventory.purchase',TRANSFER:'inventory.transfer',ISSUE:'inventory.issue',RETURN:'inventory.return',ALLOCATE:'allocations.create'}
function permissionState(bootstrap){const codes=bootstrap&&bootstrap.member&&bootstrap.member.permissions||[];const result={};codes.forEach(code=>{result[code]=true});return result}
const TABS=[{id:0,pagePath:'/pages/home/index',text:'工作台'},{id:1,pagePath:'/pages/ponds/index',text:'我的塘'},{id:2,pagePath:'/pages/gallery/index',text:'照片'},{id:3,pagePath:'/pages/user/index',text:'我的'}]
// 只看大屏的人只保留“工作台”和“我的”；职责来自 bootstrap.member.role_code。
const isScreenViewer=bootstrap=>!!(bootstrap&&bootstrap.member&&bootstrap.member.role_code==='SCREEN_VIEWER')
// 公司类型来自 bootstrap.organization.business_type；缺失或不认识的值一律按水产公司处理。
const BUSINESS_TYPES=['AQUACULTURE','KOI']
function businessTypeOf(bootstrap){const type=bootstrap&&bootstrap.organization&&bootstrap.organization.business_type;return BUSINESS_TYPES.includes(type)?type:'AQUACULTURE'}
// 锦鲤公司底部是“鱼池”“我的鱼”“我的”；“我的鱼”复用照片页（id 2），页面里按公司类型换成鱼列表。
// “我的鱼”要有公司、不是只看大屏、且有 photos.read（鱼列表接口要这个权限）才显示；鱼池、我的始终显示。
const KOI_TABS=[{id:0,pagePath:'/pages/home/index',text:'鱼池',icon:'koi-pool'},{id:2,pagePath:'/pages/gallery/index',text:'我的鱼',icon:'koi-fish'},{id:3,pagePath:'/pages/user/index',text:'我的',icon:'3'}]
function visibleTabs(permissions={},hasCompany=false,capabilities={},screenViewer=false,businessType='AQUACULTURE'){if(businessType==='KOI')return KOI_TABS.filter(item=>item.id!==2||hasCompany&&!screenViewer&&permissions['photos.read']).map(item=>({...item}));return TABS.filter(item=>item.id===0||item.id===3||hasCompany&&!screenViewer&&(item.id===2?permissions['photos.read']||permissions['photos.submit']:capabilities.pond_maps===true||['structure.unit.read','production.feed','production.supplement','production.read','iot.telemetry.read','iot.alerts.read','iot.advice.read'].some(code=>permissions[code])))}
module.exports={EVENT_PERMISSIONS,INVENTORY_PERMISSIONS,permissionState,visibleTabs,isScreenViewer,businessTypeOf}
