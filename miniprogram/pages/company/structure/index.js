const { copyBackend } = require('../../management-link')
const f = require('../../../services/farm')
// 叫法按公司类型：锦鲤公司把“塘口”叫“鱼池”，导航栏标题跟着改；水产公司保持原样。
const view = words => { const pond = words.unit === '鱼池' ? '鱼池' : '塘口'; return { words, title: '基地与' + pond + '/地块', registryText: pond + '档案', description: pond + '档案可在这里维护；基地、管理组和设备绑定请在电脑后台管理。' } }
Page({copyBackend(){return copyBackend(wx)},data:view({unit:'塘'}),onShow(){const data=view(f.words());this.setData(data);if(f.isKoi()&&wx.setNavigationBarTitle)wx.setNavigationBarTitle({title:data.title})},pondRegistry(){wx.navigateTo({url:'/pages/pondRegistry/index'})},home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}})
