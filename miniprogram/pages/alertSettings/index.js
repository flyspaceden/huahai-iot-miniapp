const f=require('../../services/farm')
const {createRulePage}=require('../../services/rule-page')
Page(createRulePage(f,{data:{unitId:''},load:async function(){this.setData({unitId:this.options.unit_id||''})}}))
