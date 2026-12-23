const eventNames={STOCK:'放养／进栏',SUPPLEMENT:'补苗／补栏',TRANSFER:'分塘／转塘',HARVEST:'分批捕捞／出栏',MORTALITY:'死亡',FEED:'投喂',CLOSE_CYCLE:'结束本轮',OBSERVATION:'现场观察'}
const inventoryNames={ISSUE:'领料',RETURN:'退料',PURCHASE:'采购入库',TRANSFER:'仓库调拨',ALLOCATE:'分给各塘'}
const assignmentNames={UNASSIGNED:'未归档',UNIT_ONLY:'已归档到塘',UNIT_CYCLE:'已归档到塘和本轮',RETRACTED:'已撤销'}
const reviewNames={POSTED:'已生效',VOIDED:'已撤销',PENDING:'待事后复核',EXEMPT:'免复核',NONE:'无需复核',VERIFIED:'已复核',NEEDS_CORRECTION:'需更正',REQUIRED:'待事后复核'}
const stateNames={OPEN:'进行中',CLOSED:'已结束',CONFLICT:'结束依据冲突',QUEUED:'等待处理',RUNNING:'正在处理',SUCCEEDED:'已完成',FAILED:'处理失败'}
const statusNames={PENDING:'待确认',APPROVED:'已批准',REJECTED:'已拒绝',WITHDRAWN:'已撤回',ACTIVE:'进行中',COMPLETED:'已结束',CONFLICT:'需核对'}
const taskErrorNames={JOB_INTERRUPTED:'任务处理已中断，请重新发起',JOB_PROCESSING_FAILED:'任务处理失败，请联系场长或公司超级管理员',DOCUMENT_PROVIDER_UNAVAILABLE:'资料整理服务暂不可用',COUNTING_PROVIDER_UNAVAILABLE:'图像点数服务暂不可用',COUNTING_PROVIDER_INVALID_RESULT:'识别结果不完整，请联系场长或公司超级管理员',SCOPE_FORBIDDEN:'当前账号无权继续处理此任务',RESOURCE_NOT_FOUND:'任务资料暂不可用',DEPENDENCY_NOT_READY:'所需文件尚未准备完成'}
const serviceStateNames={AVAILABLE:'已接入',FORBIDDEN:'暂无查看权限',NOT_CONFIGURED:'未接入',NO_DATA:'暂无数据',STALE:'未更新',ERROR:'读取失败'}
const telemetrySourceNames={DEVICE:'现场设备',TEST_GENERATOR:'演练数据',MANUAL:'人工登记'}
const qualityNames={GOOD:'采集质量良好',SUSPECT:'数据待复核',BAD:'采集异常',MISSING:'缺测',UNKNOWN:'采集质量未知'}
const calibrationNames={AUTO_CHECKED:'自动检查通过',VERIFIED:'标定已核验',UNVERIFIED:'标定待核验',EXPIRED:'标定已过期',UNKNOWN:'标定状态未知',NOT_APPLICABLE:'无需标定'}
const photoTimeSourceNames={DEVICE:'设备拍摄时间',USER_REPORTED:'本人补充',EXIF:'照片元数据',UNKNOWN:'未知'}
function feedLabel(line,bootstrap){if(typeof line.feed_name==='string')return [line.brand,line.feed_name||'饲料',line.lot_number?'批号 '+line.lot_number:'批号未填写',line.source_kind==='ALLOCATION'?'分料':'领料',line.source_quantity_kg+' 公斤'].filter(Boolean).join(' / ');const lot=(bootstrap.feed_lots||[]).find(x=>x.lot_id===line.lot_id),product=lot&&(bootstrap.feed_products||[]).find(x=>x.product_id===lot.product_id);return [product&&product.brand,product&&product.name,lot?'批号 '+lot.lot_number:'批号未加载',line.line_id?'原领料 '+line.line_id.slice(-8):line.source_issue_line_id?'组分料 · 原领料 '+line.source_issue_line_id.slice(-8):''].filter(Boolean).join(' / ')}
// 一笔投喂喂了多少：feeds 带领料来源；feed_items 是“我的塘”先记的，只有饲料名和公斤
function feedQuantitySummary(payload){
  const known=value=>value!==null&&value!==undefined&&String(value).trim()!==''
  return [payload.feeds,payload.feed_items].flatMap(rows=>Array.isArray(rows)?rows.filter(Boolean):[]).map(line=>(line.feed_name?line.feed_name+' ':'')+(known(line.quantity_kg)?line.quantity_kg+' 公斤':'数量待核对')).join('、')
}
const photoCategoryNames={NORMAL:'普通照片',ABNORMAL:'异常照片',FEED:'饲料照片',MORTALITY:'死亡照片',OTHER:'其他照片'}
const photoCategories=[{code:'NORMAL',name:'普通照片'},{code:'ABNORMAL',name:'异常照片'},{code:'FEED',name:'饲料照片'},{code:'MORTALITY',name:'死亡照片'},{code:'OTHER',name:'其他照片'}]
const unitTypeNames={POND:'塘口',COOP:'养殖舍',FIELD:'地块',OTHER:'其他'}
function displayError(error,fallback='操作未完成，请稍后重试'){
 const value=typeof error==='string'?error:error&&(error.message||error.errMsg),message=typeof value==='string'?value.trim():'',code=error&&typeof error==='object'&&(error.reason_code||error.code),status=error&&typeof error==='object'&&error.status
 if(code==='IOT_READ_UNAVAILABLE'||/^(?:知识|物联网)读取适配尚未配置$/.test(message))return '资料尚未接入，请联系场长或公司超级管理员'
 const denied=/^没有此功能动作权限[:：]\s*([a-z][a-z0-9_.]*)\s*$/i.exec(message)
 if(denied)return denied[1]==='iot.alert_rules.read'?'没有查看预警规则的权限，请联系场长或公司超级管理员':'没有此操作权限，请联系场长或公司超级管理员'
 const diagnostic=message.replace(/[“「『][^”」』]*[”」』]/g,'')
 const timedOut=/\btimed?\s+out\b|(?:^|[\s:])timeout(?:$|[\s:])/i
 if(/^login:fail\b/i.test(diagnostic))return timedOut.test(diagnostic)?'微信登录超时，请重试':'微信登录暂不可用，请重试'
 const network=/Network Error|request:fail|Failed to fetch|fetch failed|\bECONN\w*\b|\bENOTFOUND\b|\bEAI_AGAIN\b|\btimed?\s+out\b|(?:^|[\s:])timeout(?:$|[\s:])/i.test(diagnostic)
 const raw=network||/\b(?:TypeError|ReferenceError|SyntaxError|ValidationError)\b|Cannot read (?:properties|property)|Request failed with status code|Input should be|Value error,|\b(?:ENOENT|EACCES|ENOSPC)\b|(?:chooseMedia|chooseMessageFile|getLocation|previewImage|openDocument|login|saveFile):fail/i.test(diagnostic)
 if(network||code==='NETWORK_ERROR'||message==='网络未连接，请重试'||/^网络暂时连接不上/.test(message)){
  const platformError=code==='NETWORK_ERROR'&&error.detail&&typeof error.detail.platform_error==='string'?error.detail.platform_error:''
  const transport=(platformError||diagnostic).replace(/https?:\/\/\S+/gi,'')
  // 队列仅保存中文message和错误码，重复投影需保留本模块已映射的分类。
  if(!platformError&&['服务域名尚未获准，请联系管理员','服务安全连接失败，请稍后重试','连接服务超时，请重试','暂时连不上服务，请稍后重试'].includes(message))return message
  if(/url\s+not\s+in\s+domain\s+list/i.test(transport))return '服务域名尚未获准，请联系管理员'
  if(/\b(?:ssl|tls|certificate)\b|\bERR_CERT_[A-Z_]+\b/i.test(transport))return '服务安全连接失败，请稍后重试'
  if(timedOut.test(transport))return '连接服务超时，请重试'
  return '暂时连不上服务，请稍后重试'
 }
 if(message&&/[\u3400-\u9fff]/.test(message)&&!raw)return message
 const known={...taskErrorNames,AUTH_REQUIRED:'请先登录并选择已确认的公司',CONTEXT_CHANGED:'账号或公司已切换，请在当前页面重新读取',LOCAL_STORAGE_FULL:'本机空间不足，文件尚未保存，请清理空间后重试',LOCAL_FILE_SAVE_FAILED:'文件尚未保存在本机，请重试',VERSION_CONFLICT:'资料已更新，请重新读取后核对',CURSOR_INVALID:'可选资料已更新，请重新读取',VALIDATION_FAILED:'填写内容有误，请核对后重试',AI_NOT_ENTITLED:'还没开通 AI 会员',AI_EXPIRED:'AI 会员已到期',AI_QUOTA_EXHAUSTED:'本周 AI 额度已用完，周一 0 点重置'}
 if(Object.prototype.hasOwnProperty.call(known,code))return known[code]
 if(status===401)return '登录已失效，请重新登录'
 if(status===403)return '当前账号没有这项权限，请联系场长或公司超级管理员'
 if(status===404)return '资源不存在或当前不可访问'
 if(status===409)return '资料已更新或存在冲突，请重新读取后核对'
 if(status===422)return '填写内容有误，请核对后重试'
 if(status===429)return '操作太频繁，请稍后重试'
 if(status>=500)return '服务暂不可用，请稍后重试'
 if(/getLocation:fail/i.test(diagnostic))return '暂时无法获取定位，请检查微信定位权限后重试'
 if(/(?:chooseMedia|chooseMessageFile):fail/i.test(diagnostic))return '暂时无法选择文件，请重试'
 return fallback
}
module.exports={telemetrySourceNames,qualityNames,calibrationNames,taskErrorNames,serviceStateNames,photoTimeSourceNames,photoCategoryNames,photoCategories,eventNames,inventoryNames,assignmentNames,reviewNames,stateNames,statusNames,feedLabel,feedQuantitySummary,unitTypeNames,displayError}
