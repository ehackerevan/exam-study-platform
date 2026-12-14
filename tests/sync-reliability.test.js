import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync('sync/client.js','utf8');
const course='esg-sustainability-pack';
const account='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const old='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const token='a'.repeat(64);
const key='study-pack.account.'+account+'.'+course+'.progress';
const progress=chapter=>({format:'study-pack-progress-v1',packId:course,completedChapters:[chapter],questionStats:{}});
const response=(data,status=200)=>({ok:status===200,status,json:async()=>data});

function client(handler, storage=new Map()){
 const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{style:{display:id==='#sync-use-cloud'?'none':''},value:'',textContent:''});return nodes.get(id);};
 const box={setAttribute(){},querySelector:node},target={querySelector:()=>({after(){}})};
 let reloads=0,delay;
 const context={window:{addEventListener(){},StudyProgress:{exclusive:async fn=>fn()}},document:{querySelector:s=>s==='#view-settings > div'?target:null,getElementById:id=>id==='sync-use-cloud'?node('#'+id):null,createElement:()=>box,addEventListener(){}},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},location:{reload(){reloads++;}},AbortSignal,setTimeout:(_fn,ms)=>{delay=ms;return 1;},clearTimeout(){},confirm:()=>false,fetch:(_url,options)=>handler(JSON.parse(options.body),options)};
 vm.runInNewContext(source,context);
 return {sync:context.window.StudySync,node,storage,get reloads(){return reloads;},get delay(){return delay;}};
}
const meta=(page,revision,dirty)=>assert.deepEqual(JSON.parse(page.storage.get(key+'.sync')),{revision,dirty});

test('blocked Set-Cookie: a stale cookie cannot mask the new explicit session in the client',async()=>{
 let oldCookie=false;const sessions=[];
 // Emulate an older Worker to verify that the new client is backward compatible.
 const handler=(data,options)=>{
  const cookie=oldCookie&&options.credentials==='include';
  if(data.action==='login')return response({account,token});
  if(data.action==='session'){sessions.push({cookie,hasToken:!!data.token});return response({account:cookie?old:data.token===token?account:null});}
  assert.equal(data.account,account);assert(!cookie);assert.equal(data.token,token);
  if(data.action==='read')return response({revision:0,data:null});
  assert.equal(data.action,'write');
  return response({revision:1});
 };
 const page=client(handler);
 assert.equal(await page.sync.bootstrap(course,'guest',x=>x),'guest');
 oldCookie=true;
 page.node('#sync-code').value='Dummy-login-1234';
 await page.node('#sync-login').onclick();
 assert.equal(page.reloads,1);
 assert.deepEqual(sessions,[{cookie:false,hasToken:false},{cookie:true,hasToken:false},{cookie:false,hasToken:true}]);
 const next=client(handler,page.storage);
 assert.equal(await next.sync.bootstrap(course,'guest',x=>x),key);
 next.storage.set(key,JSON.stringify(progress('one')));next.sync.markDirty();await next.sync.flush();
 meta(next,1,false);
 assert.equal(next.storage.has(key.replace(account,old)),false);
});

for(const scenario of ['retry','reload','new edit during read','edit before retry','different remote','read interrupted']){
 test('committed write without response: '+scenario,async()=>{
  let remote={revision:0,data:null},writes=0,reads=0,page;
  const original=progress('one'),different=progress('other');
  const handler=async data=>{
   if(data.action==='session')return response({account});
   assert.equal(data.account,account);
   if(data.action==='read'){
    reads++;
    if(reads===2&&scenario==='read interrupted')return response(null,503);
    if(reads===2&&scenario==='new edit during read'){page.storage.set(key,JSON.stringify(progress('two')));page.sync.markDirty();}
    return response(remote);
   }
   assert.equal(data.action,'write');writes++;
   if(data.revision!==remote.revision)return response(null,409);
   remote={revision:remote.revision+1,data:data.progress};
   if(writes===1)throw new Error('response dropped after commit');
   return response({revision:remote.revision});
  };
  page=client(handler);await page.sync.bootstrap(course,'guest',x=>x);
  page.storage.set(key,JSON.stringify(original));page.sync.markDirty();
  await page.sync.flush();meta(page,0,true);assert.equal(remote.revision,1);
  if(scenario==='edit before retry'){page.storage.set(key,JSON.stringify(progress('two')));page.sync.markDirty();}
  if(scenario==='different remote')remote={revision:2,data:different};
  if(scenario==='reload'){page=client(handler,page.storage);await page.sync.bootstrap(course,'guest',x=>x);}
  await page.sync.flush();
  if(scenario==='different remote'){
   meta(page,0,true);assert.equal(page.node('#sync-use-cloud').style.display,'');
   assert.deepEqual(JSON.parse(page.storage.get(key)),original);assert.deepEqual(remote.data,different);
   await page.sync.flush();assert.equal(writes,2);
  }else if(['new edit during read','edit before retry'].includes(scenario)){
   meta(page,2,false);assert.deepEqual(remote.data,progress('two'));assert.equal(writes,3);
  }else{
   if(scenario==='read interrupted'){meta(page,0,true);assert.equal(page.delay,30000);await page.sync.flush();}
   meta(page,1,false);assert.deepEqual(remote.data,original);assert.notEqual(page.node('#sync-use-cloud').style.display,'');
   assert.equal(writes,scenario==='reload'?1:scenario==='read interrupted'?3:2);
  }
 });
}
