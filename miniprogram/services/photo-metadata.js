function metadataCorrection(form){
 const payload={}
 if(form.timeDirty){const value=String(form.captureAtDraft||'').trim();if(!value){payload.capture_at=null;payload.time_source='UNKNOWN'}else{const date=value.slice(0,10),time=Date.parse(value);if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(time)||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)throw new Error('请填写带时区的真实拍摄时间');payload.capture_at=new Date(time).toISOString();payload.time_source='USER_REPORTED'}}
 if(form.positionDirty){const lat=String(form.latitudeDraft||'').trim(),lon=String(form.longitudeDraft||'').trim();if(!lat&&!lon){payload.latitude=null;payload.longitude=null;payload.coordinate_system=null;payload.accuracy_m=null}else{if(!lat||!lon||!Number.isFinite(Number(lat))||!Number.isFinite(Number(lon))||Math.abs(Number(lat))>90||Math.abs(Number(lon))>180)throw new Error('照片定位需同时填写有效纬度与经度');if(!['WGS84','GCJ02'].includes(form.coordinateSystemDraft))throw new Error('请选择照片定位的坐标来源');const accuracy=String(form.accuracyDraft||'').trim();if(accuracy&&!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/.test(accuracy))throw new Error('定位精度需为非负米数，最多三位小数');payload.latitude=Number(lat);payload.longitude=Number(lon);payload.coordinate_system=form.coordinateSystemDraft;payload.accuracy_m=accuracy||null}}
 return payload
}
module.exports={metadataCorrection}
