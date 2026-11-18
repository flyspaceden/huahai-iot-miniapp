const { copyBackend } = require('../../../management-link')
Page({copyBackend(){return copyBackend(wx)},data:{"title": "公司目录与公开申请", "description": "公司公开设置和加入审批在电脑后台；本人申请可在下方查看。"},home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}})
