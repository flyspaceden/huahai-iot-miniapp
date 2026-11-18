const { copyBackend } = require('../../management-link')
Page({copyBackend(){return copyBackend(wx)},data:{"title": "管理操作说明", "description": "请在电脑后台使用对应管理账号操作。"},home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}})
