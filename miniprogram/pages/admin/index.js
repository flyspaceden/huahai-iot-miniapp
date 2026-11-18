const { copyBackend } = require('../management-link')
Page({copyBackend(){return copyBackend(wx)},data:{"title": "管理功能已迁入后台", "description": "公司、人员、模板、仓库和管理日志，请在电脑后台管理。"},home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}})
