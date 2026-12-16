const byId=id=>document.getElementById(id);
const asset=byId('asset'),assetButtons=Array.from(document.querySelectorAll('[data-asset]'));
const advanced=byId('advanced'),hours=byId('hours'),part=byId('part'),extra=byId('extra'),side=byId('side');
const hoursButtons=Array.from(document.querySelectorAll('[data-hours]'));
function paint(){
 for(const button of assetButtons)button.setAttribute('aria-pressed',String(button.dataset.asset===asset.value));
 for(const button of hoursButtons)button.setAttribute('aria-pressed',String(button.dataset.hours===hours.value));
 byId('advancedSummary').textContent=(Number(hours.value)>0?hours.value+' 小时':'有效期待填写')+' · '+(part.value.trim()?'自设拆单':'整单')+(asset.value==='LUC'&&side.value==='sell'?' · LUC 额外扣款':'');
}
if(asset&&advanced&&hours&&part&&extra&&side){
 for(const button of assetButtons)button.onclick=()=>{
  if(!Array.from(asset.options).some(option=>option.value===button.dataset.asset))return;
  asset.value=button.dataset.asset;
  asset.dispatchEvent(new Event('change',{bubbles:true}));
 };
 for(const button of hoursButtons)button.onclick=()=>{
  hours.value=button.dataset.hours;
  hours.dispatchEvent(new Event('input',{bubbles:true}));
 };
 asset.addEventListener('change',paint);
 for(const control of [hours,part,extra])control.addEventListener('input',paint);
 for(const id of ['buySide','sellSide'])byId(id).addEventListener('click',()=>{queueMicrotask(paint);});
 advanced.addEventListener('invalid',()=>{advanced.open=true;},true);
 paint();
 byId('assetNative').hidden=true;
 byId('assetQuick').hidden=false;
}
