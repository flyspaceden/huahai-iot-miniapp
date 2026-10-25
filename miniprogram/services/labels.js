const eventNames={STOCK:'放养／进栏／播种',SUPPLEMENT:'补苗／补栏',TRANSFER:'分塘／转塘',HARVEST:'分批捕捞／出栏／采收',MORTALITY:'死亡',FEED:'投喂',CLOSE_CYCLE:'结束本轮',OBSERVATION:'现场观察'}
const inventoryNames={ISSUE:'领料',RETURN:'退料',PURCHASE:'采购入库',TRANSFER:'仓库调拨',ALLOCATE:'分给各塘'}
const assignmentNames={UNASSIGNED:'未归档',UNIT_CYCLE:'已归档到塘和本轮',RETRACTED:'已撤销'}
const reviewNames={POSTED:'已生效',VOIDED:'已撤销',PENDING:'待事后复核',EXEMPT:'免复核',NONE:'无需复核',VERIFIED:'已复核',NEEDS_CORRECTION:'需更正',REQUIRED:'待事后复核'}
const stateNames={OPEN:'进行中',CLOSED:'已结束',CONFLICT:'结束依据冲突',QUEUED:'等待处理',RUNNING:'正在处理',SUCCEEDED:'已完成',FAILED:'处理失败'}
const statusNames={PENDING:'待确认',APPROVED:'已批准',REJECTED:'已拒绝',WITHDRAWN:'已撤回',ACTIVE:'进行中',COMPLETED:'已结束',CONFLICT:'需核对'}
const taskErrorNames={JOB_PROCESSING_FAILED:'任务处理失败，请联系负责人',DOCUMENT_PROVIDER_UNAVAILABLE:'资料整理服务暂不可用',COUNTING_PROVIDER_UNAVAILABLE:'图像点数服务暂不可用',COUNTING_PROVIDER_INVALID_RESULT:'识别结果不完整，请联系负责人',SCOPE_FORBIDDEN:'当前账号无权继续处理此任务',RESOURCE_NOT_FOUND:'任务资料暂不可用',DEPENDENCY_NOT_READY:'所需文件尚未准备完成'}
const serviceStateNames={AVAILABLE:'已接入',FORBIDDEN:'暂无查看权限',NOT_CONFIGURED:'未接入',NO_DATA:'暂无数据',STALE:'未更新',ERROR:'读取失败'}
const photoTimeSourceNames={DEVICE:'设备拍摄时间',USER_REPORTED:'本人补充',EXIF:'照片元数据',UNKNOWN:'未知'}
function feedLabel(line,bootstrap){if(typeof line.feed_name==='string')return [line.brand,line.feed_name||'饲料',line.lot_number?'批号 '+line.lot_number:'批号未填写',line.source_kind==='ALLOCATION'?'分料':'领料',line.source_quantity_kg+' 公斤'].filter(Boolean).join(' / ');const lot=(bootstrap.feed_lots||[]).find(x=>x.lot_id===line.lot_id),product=lot&&(bootstrap.feed_products||[]).find(x=>x.product_id===lot.product_id);return [product&&product.brand,product&&product.name,lot?'批号 '+lot.lot_number:'批号未加载',line.line_id?'原领料 '+line.line_id.slice(-8):line.source_issue_line_id?'组分料 · 原领料 '+line.source_issue_line_id.slice(-8):''].filter(Boolean).join(' / ')}
const photoCategoryNames={NORMAL:'普通照片',ABNORMAL:'异常照片',FEED:'饲料照片',MORTALITY:'死亡照片',OTHER:'其他照片'}
const photoCategories=[{code:'NORMAL',name:'普通照片'},{code:'ABNORMAL',name:'异常照片'},{code:'FEED',name:'饲料照片'},{code:'MORTALITY',name:'死亡照片'},{code:'OTHER',name:'其他照片'}]
const unitTypeNames={POND:'养殖塘',COOP:'畜禽舍',FIELD:'种植地块',OTHER:'其他单元'}
module.exports={taskErrorNames,serviceStateNames,photoTimeSourceNames,photoCategoryNames,photoCategories,eventNames,inventoryNames,assignmentNames,reviewNames,stateNames,statusNames,feedLabel,unitTypeNames}
