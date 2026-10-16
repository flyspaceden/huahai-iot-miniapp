const EVENT_PERMISSIONS={STOCK:'production.stock',SUPPLEMENT:'production.supplement',TRANSFER:'production.transfer',HARVEST:'production.harvest',MORTALITY:'production.mortality',FEED:'production.feed',CLOSE_CYCLE:'production.close_cycle',OBSERVATION:'production.observation'}
const INVENTORY_PERMISSIONS={PURCHASE:'inventory.purchase',TRANSFER:'inventory.transfer',ISSUE:'inventory.issue',RETURN:'inventory.return',ALLOCATE:'allocations.create'}
function permissionState(bootstrap){const codes=bootstrap&&bootstrap.member&&bootstrap.member.permissions||[];const result={};codes.forEach(code=>{result[code]=true});return result}
module.exports={EVENT_PERMISSIONS,INVENTORY_PERMISSIONS,permissionState}
