// 旧版“AI检测与预警”入口已并入新版预警页；保留此路径只为让已经发出的旧通知、旧收藏还能打开。
const f=require('../../services/farm')
Page({
 data:{},
 onLoad(options={}){
  const url='/pages/alerts/index'+f.query({unit_id:options.unit_id||'',organization_id:options.organization_id||''})
  wx.redirectTo({url,fail:()=>wx.reLaunch({url})})
 }
})
