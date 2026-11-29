// 旧版“AI检测与预警”入口已并入新版预警页；保留此路径只为让通知、旧收藏还能打开。
// 新预警通知一律点到这里（新旧两版小程序都有这个页面）：带 alert_id → 预警详情；否则 → 预警列表。
// 给保险公司人员的提醒带 insurer=1 → 保险预警详情（只靠 unit_id、alert_id）。
// 上线前发出的旧通知带 alert_status（旧预警的 id 在新预警里查不到）：转到本塘预警列表并带 legacy=1，
// 列表读到后按塘（及链接里若有的指标 / 时间）定位到对应的新预警，定位不到就留在列表。
const f=require('../../services/farm')
Page({
 data:{},
 onLoad(options={}){
  // 保险公司人员的提醒（链接带 insurer=1），或本机会话是保险人员：进保险预警详情；缺塘或预警编号时进保险预警列表。
  let insurer=false
  try{insurer=String(options.insurer)==='1'||!!f.session.snapshot().insurer}catch(_){insurer=String(options.insurer)==='1'}
  if(insurer){
   const next=options.unit_id&&options.alert_id?'/insurer/alerts/detail/index'+f.query({unit_id:options.unit_id,alert_id:options.alert_id}):'/insurer/alerts/index'
   wx.redirectTo({url:next,fail:()=>wx.reLaunch({url:next})})
   return
  }
  const url=options.alert_id&&options.alert_status===undefined
   ?'/pages/alerts/detail/index'+f.query({alert_id:options.alert_id,organization_id:options.organization_id||''})
   :'/pages/alerts/index'+f.query({unit_id:options.unit_id||'',organization_id:options.organization_id||'',...(options.alert_status!==undefined&&options.unit_id?{legacy:1,metric_code:options.metric_code||'',at:options.triggered_at||''}:{})})
  wx.redirectTo({url,fail:()=>wx.reLaunch({url})})
 }
})
