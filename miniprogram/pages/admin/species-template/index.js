const { copyBackend } = require('../../management-link')
Page({copyBackend(){return copyBackend(wx)},data:{"title": "物种模板管理", "description": "字段、附件要求和参考公式，请在电脑后台设置。"},home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}})
