const f=require('../../services/farm')
const page=require('../../services/alert-pages').createAlertPage(f,true)
const show=page.onShow,subscribe=page.subscribeAlerts
page.data.showEvidence=false
page.data.canSubscribeMessages=false
page.onShow=function(){this.setData({canSubscribeMessages:f.alerts.canSubscribeMessages()});return show.call(this)}
page.subscribeAlerts=function(){if(!f.alerts.canSubscribeMessages())return;return subscribe.call(this)}
Page(page)
