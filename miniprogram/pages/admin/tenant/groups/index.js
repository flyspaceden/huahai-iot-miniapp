const { copyBackend } = require('../../../management-link')
Page({copyBackend(){return copyBackend(wx)},data:{"title": "管理组管理", "description": "管理组请在电脑后台维护；现场作业请从生产页选择塘口。"},home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}})
