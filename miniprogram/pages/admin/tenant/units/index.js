const { copyBackend } = require('../../../management-link')
Page({copyBackend(){return copyBackend(wx)},data:{"title": "塘口/地块管理", "description": "塘口档案可在这里维护；鸡舍等请在电脑后台管理。"},pondRegistry(){wx.navigateTo({url:'/pages/pondRegistry/index'})},home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}})
