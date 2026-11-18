const { copyBackend } = require('../../management-link')
Page({copyBackend(){return copyBackend(wx)},data:{"title": "物种模板与公司公式", "description": "字段和参考公式请在电脑后台设置；计算结果不改变实际账。"},home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}})
