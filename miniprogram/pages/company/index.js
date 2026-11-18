const { copyBackend } = require('../management-link')
const f=require('../../services/farm')
Page({
 data:{title:'公司与成员管理',description:'',allowed:false,error:''},
 onShow(){const scope=f.session.snapshot(),permissions=f.permissions(),allowed=!!scope.organizationId&&!!(permissions['members.read']||permissions['company.directory.read']);this.setData({allowed,error:allowed?'':'当前账号没有公司管理权限，请联系公司管理员'})},
 people(){if(this.data.allowed)wx.navigateTo({url:'/pages/company/people/index'})},
 copyBackend(){if(this.data.allowed)return copyBackend(wx)},
 home(){wx.switchTab({url:'/pages/home/index'})},back(){wx.switchTab({url:'/pages/user/index'})},join(){wx.navigateTo({url:'/pages/login/index'})}
})
