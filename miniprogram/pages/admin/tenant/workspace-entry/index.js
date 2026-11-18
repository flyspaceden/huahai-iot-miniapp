const { copyBackend } = require('../../../management-link')
Page({copyBackend(){return copyBackend(wx)},data:{"title": "公司生产管理", "description": "公司资料、仓库和复核请在电脑后台管理；现场作业在小程序记录。"},home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}})
