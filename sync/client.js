(function(){
 const endpoint='https://study-pack-sync.ehackerevan.workers.dev';
 const tokenKey='study-pack.sync.token';
 let account='',course='',key='',metaKey='',meta=null,enabled=false,timer=null,busy=null,uncertain=null,statusNode=null,validator=null;
 const validAccount=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value);
 const validToken=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
 function readToken(){try{const value=localStorage.getItem(tokenKey)||'';return validToken(value)?value:'';}catch{return '';}}
 function writeToken(value){try{if(validToken(value))localStorage.setItem(tokenKey,value);else localStorage.removeItem(tokenKey);}catch{}}
 function clearToken(){try{localStorage.removeItem(tokenKey);}catch{}}
 function status(text){if(statusNode)statusNode.textContent=text;}
 function conflict(){enabled=false;status('其他裝置的進度已變更；為避免覆蓋，同步已暫停。請先匯出本機備份，或選擇改用雲端進度。');const button=document.getElementById('sync-use-cloud');if(button)button.style.display='';}
 async function request(data,useToken=true){
  const token=useToken&&data.action!=='login'&&data.action!=='register'?readToken():'';
  const payload=token?{...data,token}:data;
  const response=await fetch(endpoint,{method:'POST',credentials:token&&data.action!=='logout'?'omit':'include',headers:{'Content-Type':'text/plain'},body:JSON.stringify(payload),signal:AbortSignal.timeout(3000)});
  if(!response.ok){const e=new Error('request');e.status=response.status;throw e;}
  return response.json();
 }
 // Only acknowledge data that the server has actually stored; never merge on conflict.
 function confirmed(remote,revision,progress){
  return Number.isSafeInteger(remote.revision)&&remote.revision>revision&&remote.data!=null&&JSON.stringify(remote.data)===JSON.stringify(progress);
 }
 function hasPendingProgress(){
  return Object.keys(localStorage).some(name=>{
   if(!name.startsWith('study-pack.account.')||!name.endsWith('.progress.sync'))return false;
   try{return JSON.parse(localStorage.getItem(name)).dirty;}catch{return true;}
  });
 }
 function storeMeta(){localStorage.setItem(metaKey,JSON.stringify(meta));}
 function panel(){
  const target=document.querySelector('#view-settings > div') || document.getElementById('catalog-login'); if(!target)return;
  const box=document.createElement('section');box.className='form-group';box.setAttribute('aria-labelledby','sync-title');
  box.innerHTML='<h3 id="sync-title">雲端學習進度</h3><p>使用代號登入，即可在其他裝置取回進度。代號須為 12–64 個英文字母、數字或符號，至少包含字母與數字。代號就是進度的唯一鑰匙，請妥善保存，遺失無法找回。</p><label for="sync-code">登入代號</label><input class="select-dropdown" id="sync-code" type="password" autocomplete="off" maxlength="64" style="width:100%;margin:.5rem 0"><div style="display:flex;flex-wrap:wrap;gap:.5rem"><button type="button" class="btn btn-primary" id="sync-login">登入</button><button type="button" class="btn btn-secondary" id="sync-register">首次建立代號</button><button type="button" class="btn btn-secondary" id="sync-logout">登出</button><button type="button" class="btn btn-secondary" id="sync-use-cloud" style="display:none">改用雲端進度</button></div><p id="sync-status" role="status" aria-live="polite"></p><hr>';
  target.querySelector('h2').after(box);statusNode=box.querySelector('#sync-status');
  const code=box.querySelector('#sync-code');
  box.querySelector('label[for=sync-code]').style.display=account?'none':'';
  code.style.display=account?'none':'';
  for(const action of ['login','register']) box.querySelector('#sync-'+action).style.display=account?'none':'';
  box.querySelector('#sync-logout').style.display=account?'':'none';
  const tab=document.querySelector('[data-view=settings]');if(tab)tab.textContent='設定與備份';
  const reset=document.getElementById('btn-reset-progress');if(account&&reset)reset.previousElementSibling.textContent='清除此教材在本機及雲端的學習進度。教材內容與題庫不受影響。';
  for(const action of ['login','register']) box.querySelector('#sync-'+action).onclick=async()=>{
   const value=code.value;
   if(!/^[A-Za-z0-9!@#$%^&*_.-]{12,64}$/.test(value)||!/[A-Za-z]/.test(value)||!/[0-9]/.test(value)){status('代號格式不符，請輸入至少 12 碼且含字母與數字。');return;}
   if(action==='register'&&!confirm('建立後請自行保存代號，遺失無法找回。確定建立？'))return;
   status('處理中…');
   try{
    const auth=await request({action,code:value},false);code.value='';
    let verified=false;
    try{const cookieSession=await request({action:'session'},false);if(validAccount(cookieSession.account)&&cookieSession.account===auth.account){clearToken();verified=true;}}catch{}
    if(!verified&&validToken(auth.token)){
     writeToken(auth.token);
     if(readToken()===auth.token){
      try{const tokenSession=await request({action:'session'},true);if(validAccount(tokenSession.account)&&tokenSession.account===auth.account)verified=true;}catch{}
     }
     if(!verified)clearToken();
    }
    if(!verified){status('登入後無法保存工作階段；請確認瀏覽器未封鎖本機儲存空間或跨網站 Cookie。');return;}
    location.reload();
   }catch(e){code.value='';status(e.status===409?'此代號已被使用，請改用其他代號。':e.status===401?'代號不正確。':e.status===429?'操作過於頻繁，請稍後再試。':'連線失敗，或瀏覽器阻擋跨網站 Cookie；進度仍保存在本機。');}
  };
  box.querySelector('#sync-use-cloud').onclick=async()=>{
   if(!confirm('將先保留本機備份，再使用最新雲端進度。確定繼續？'))return;
   const previous=localStorage.getItem(key),previousMeta=localStorage.getItem(metaKey);
   try{const current=await request({action:'read',account,course});if(!current.data)throw Error('missing');validator(current.data);
    await window.StudyProgress.exclusive(()=>{if(localStorage.getItem(key)!==previous||localStorage.getItem(metaKey)!==previousMeta)throw window.StudyProgress.conflict();if(previous!==null)localStorage.setItem(key+'.backup.'+Date.now(),previous);localStorage.setItem(key,JSON.stringify(current.data));meta={revision:current.revision,dirty:false};storeMeta();});location.reload();
   }catch{status('無法載入雲端進度，本機紀錄仍保留；若其他分頁已變更，請先匯出再重新載入。');}
  };
  box.querySelector('#sync-logout').onclick=async()=>{
   if((meta?.dirty||(!course&&hasPendingProgress()))&&!confirm('本機尚有未同步的進度，登出後會保留在此瀏覽器；確定登出？'))return;
   try{await request({action:'logout',account});clearToken();localStorage.removeItem('study-pack.sync.account');location.reload();}catch{status('登出失敗，請檢查網路後重試。');}
  };
  status(account?(course?(enabled?'已登入，進度同步中。':'已登入；同步暫停，本機進度保留。'):'已登入。'):'未登入，進度保存在此瀏覽器。');
 }
 async function bootstrap(id, guestKey, normalize){
  course=id;validator=normalize;let remote;
  try{account=(await request({action:'session'})).account;if(!validAccount(account)){account='';clearToken();try{localStorage.removeItem('study-pack.sync.account');}catch{}panel();return guestKey;}
   localStorage.setItem('study-pack.sync.account',account);remote=await request({action:'read',account,course});
  }catch(e){
   if(e.status===401){account='';clearToken();try{localStorage.removeItem('study-pack.sync.account');}catch{}panel();return guestKey;}
   try{
    account=account||localStorage.getItem('study-pack.sync.account')||'';
    if(!/^[a-f0-9-]{36}$/.test(account))throw Error('no local account');
    key=`study-pack.account.${account}.${course}.progress`;metaKey=key+'.sync';
    meta=JSON.parse(localStorage.getItem(metaKey)||'null')||{revision:0,dirty:false};
    if(!Number.isSafeInteger(meta.revision)||typeof meta.dirty!=='boolean')throw Error('meta');
    storeMeta();enabled=e.status!==403;panel();if(e.status===403){status('登入帳號已變更，同步已暫停；請重新載入頁面，本機進度保留。');return key;}status('暫時離線，使用此帳號的本機進度；連線後會重試同步。');if(meta.dirty)changed();return key;
   }catch{account='';panel();status('雲端連線失敗，訪客進度保存在此瀏覽器。');return guestKey;}
  }
  key=`study-pack.account.${account}.${course}.progress`;metaKey=key+'.sync';
  try{
   const initialLocal=localStorage.getItem(key),initialMeta=localStorage.getItem(metaKey),guest=localStorage.getItem(guestKey);
   const copyGuest=!initialMeta&&!remote.data&&guest&&confirm('要將此瀏覽器原有的本學科進度複製到這個帳號嗎？原資料會保留。');
   return await window.StudyProgress.exclusive(()=>{
    if(localStorage.getItem(key)!==initialLocal||localStorage.getItem(metaKey)!==initialMeta||(copyGuest&&localStorage.getItem(guestKey)!==guest))throw window.StudyProgress.conflict();
   const local=initialLocal,stored=initialMeta;meta=stored?JSON.parse(stored):null;
   if(remote.data){normalize(remote.data);}
   if(!meta){
    if(local!==null){panel();status('本機同步資訊不完整，為保護進度已暫停同步。請先匯出備份。');return key;}
    if(remote.data){localStorage.setItem(key,JSON.stringify(remote.data));meta={revision:remote.revision,dirty:false};}
    else {meta={revision:0,dirty:false};if(copyGuest){normalize(JSON.parse(guest));localStorage.setItem(key,guest);meta.dirty=true;}}
   }else if(!Number.isSafeInteger(meta.revision)||typeof meta.dirty!=='boolean'){throw Error('meta');}
   else if(meta.dirty && meta.revision!==remote.revision){
    if(local===null||!confirmed(remote,meta.revision,JSON.parse(local))){panel();conflict();return key;}
    meta={revision:remote.revision,dirty:false};
   }
   else if(!meta.dirty && meta.revision!==remote.revision){
    if(remote.data)localStorage.setItem(key,JSON.stringify(remote.data));
    meta={revision:remote.revision,dirty:false};
   }
   storeMeta();enabled=true;panel();if(meta.dirty)changed();return key;
   });
  }catch(e){panel();status('進度無法安全讀取，同步已暫停；原有資料未刪除。');return key;}
 }
 function markDirty(){if(!meta||!metaKey)return;try{meta.dirty=true;storeMeta();}catch{enabled=false;status('無法保存同步狀態，已暫停同步。');}}
 function changed(){if(!enabled)return;clearTimeout(timer);timer=setTimeout(()=>{void flush();},1000);status('進度待同步…');}
 async function flush(){
  clearTimeout(timer);if(!enabled||!meta?.dirty)return;
  if(busy)return busy;
  busy=(async()=>{while(enabled&&meta.dirty){
   const snapshot=localStorage.getItem(key);if(snapshot===null){enabled=false;status('本機進度無法讀取，已暫停同步。');break;}
   try{
    const revision=meta.revision,progress=JSON.parse(snapshot);
    let result;
    try{result=await request({action:'write',account,course,revision,progress});}
    catch(error){
     if(error.status!==409){if(!error.status||error.status>=500){if(uncertain?.revision!==revision)uncertain={revision,progress};}throw error;}
     const remote=await request({action:'read',account,course});
     if(!confirmed(remote,revision,progress)&&!(uncertain?.revision===revision&&confirmed(remote,revision,uncertain.progress)))throw error;
     result=remote;
    }
    const acknowledged=result.data?JSON.stringify(result.data):snapshot;uncertain=null;meta.revision=result.revision;meta.dirty=localStorage.getItem(key)!==acknowledged;storeMeta();status(meta.dirty?'進度待同步…':'進度已同步。');}
   catch(e){if(e.status===409){conflict();}else if(e.status===403){enabled=false;status('登入帳號已變更，同步已暫停；請重新載入頁面，本機進度保留。');}else {status('同步失敗，進度保存在本機；恢復連線後會重試。');timer=setTimeout(()=>{void flush();},30000);}break;}
  }})();try{await busy;}finally{busy=null;}
 }
 window.addEventListener('online',()=>{void flush();});
 window.StudySync={bootstrap,markDirty,changed,flush};
 document.addEventListener('DOMContentLoaded',()=>{if(document.getElementById('catalog-login')) {
  const login=document.getElementById('catalog-login');login.hidden=false;
  document.querySelector('a[href="#catalog-login"]')?.addEventListener('click',()=>{login.open=true;});
  request({action:'session'}).then(result=>{
   if(!validAccount(result.account)){clearToken();localStorage.removeItem('study-pack.sync.account');panel();return;}
   account=result.account;localStorage.setItem('study-pack.sync.account',account);panel();
  }).catch(error=>{if(error.status===401){clearToken();localStorage.removeItem('study-pack.sync.account');}panel();});
 }});
})();
