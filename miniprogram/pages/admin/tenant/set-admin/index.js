const { copyBackend } = require('../../../management-link')
Page({copyBackend(){return copyBackend(wx)},data:{"title": "公司负责人与授权", "description": "请由平台管理员或公司最高负责人在电脑后台指定。"},home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}})
