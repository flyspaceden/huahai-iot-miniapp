const f=require('../../services/farm')
const {photoWall,category,days,blank}=require('../gallery/photo-list')
Page({...photoWall(f),
 data:{photoGroups:[],list:blank(),unit:null,error:''},
 onShow(){this.hidden=false;return this.reload()},
 denied(){return{unit:null}},
 reload(){if(!f.requireCompany(this))return;const unit=f.selectedUnit(),scope=f.session.snapshot();this.setData({error:'',unit:unit||null});if(!unit){this.closePhotos();f.route('/pages/daily/context/index');return}
  this.openPhotos([scope.userId,scope.organizationId,unit.unit_id].join(':'),{search:'备注',filters:[category({kind:'tabs'}),...days()],load:query=>this.readPhotos({...query,values:{unit_id:unit.unit_id,...query.values}})});return this.list.refresh()},
 openDay(e){if(this.data.unit)f.route('/pages/unitGallery/day/index'+f.query({unit_id:this.data.unit.unit_id,date:e.currentTarget.dataset.date}))}
})
