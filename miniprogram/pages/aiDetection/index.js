// 旧版“AI检测与预警”入口已并入新版预警页；保留此路径只为让通知、旧收藏还能打开。
// 微信通知一律点到这里（新旧两版小程序都有这个页面）：带 alert_id → 预警详情；否则 → 预警列表。
const f=require('../../services/farm')
Page({
 data:{},
 onLoad(options={}){
  const url=options.alert_id
   ?'/pages/alerts/detail/index'+f.query({alert_id:options.alert_id,organization_id:options.organization_id||''})
   :'/pages/alerts/index'+f.query({unit_id:options.unit_id||'',organization_id:options.organization_id||''})
  wx.redirectTo({url,fail:()=>wx.reLaunch({url})})
 }
})
