const { copyBackend } = require('../../management-link')
Page({copyBackend(){return copyBackend(wx)},data:{"title": "操作日志与审计", "description": "管理日志请在电脑后台查看；养殖作业历史可从工作台进入。"},home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}})
