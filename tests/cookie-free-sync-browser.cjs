const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{tmpdir}=require('node:os'),{execFileSync}=require('node:child_process');
const {chromium}=require('playwright');
(async()=>{
 const dir=fs.mkdtempSync(path.join(tmpdir(),'cookie-free-sync-'));execFileSync(process.execPath,['.github/scripts/prepare-pages.mjs'],{env:{...process.env,PAGES_OUTPUT_DIR:dir}});
 const {default:worker}=await import('../sync/worker.js');const db=new DatabaseSync(':memory:');db.exec(fs.readFileSync('sync/schema.sql','utf8'));
 const env={
  SYNC_PEPPER:'isolated-test-only',
  RATE_LIMITER:{limit:async()=>({success:true})},AUTH_LIMITER:{limit:async()=>({success:true})},
  DB:{prepare(sql){const stmt=db.prepare(sql);return {bind(...args){return {
   async first(){return stmt.get(...args)||null},
   async all(){return {results:stmt.all(...args)}},
   async run(){return {meta:{changes:Number(stmt.run(...args).changes)}}}
  };}};}}
 };
 const origin='https://ehackerevan.github.io',base=origin+'/exam-study-platform/',errors=[],requests=[];
 const call=data=>worker.fetch(new Request('https://sync.test/',{method:'POST',headers:{Origin:origin,'CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify(data)}),env);
 const browser=await chromium.launch();
 async function context(){const c=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});
  await c.route(base+'**',async r=>{const name=decodeURIComponent(new URL(r.request().url()).pathname.split('/').pop())||'index.html';await r.fulfill({status:200,contentType:'text/html',body:fs.readFileSync(path.join(dir,name),'utf8')});});
  await c.route('https://static.cloudflareinsights.com/**',r=>r.fulfill({status:200,body:''}));
  await c.route('https://study-pack-metrics.ehackerevan.workers.dev/**',r=>r.fulfill({status:200,body:JSON.stringify({totals:[],questions:[]})}));
  await c.route('https://study-pack-sync.ehackerevan.workers.dev/**',async r=>{
   // No Cookie is ever forwarded and no Set-Cookie is allowed: exercise the actual Worker with cookie storage unavailable.
   assert(!r.request().headers().cookie);const data=JSON.parse(r.request().postData());requests.push(data.action);const response=await call(data);assert.equal(response.headers.get('set-cookie'),null);
   await r.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
  });
  const p=await c.newPage();p.on('dialog',d=>d.accept());p.on('pageerror',e=>errors.push(e.message));return {c,p};
 }
 try{
  const a=await context();await a.p.goto(base);await a.p.locator('#catalog-usage-notice a').click();
  await a.p.locator('#sync-code').fill('Safari-No-Cookies-1234');await Promise.all([a.p.waitForEvent('framenavigated'),a.p.locator('#sync-register').click()]);
  await a.p.locator('#catalog-usage-notice a').click();await a.p.locator('#sync-logout').waitFor();
  const tokenA=await a.p.evaluate(()=>localStorage.getItem('study-pack.sync.sessionToken'));assert.match(tokenA,/^[a-f0-9]{64}$/);assert.deepEqual(await a.c.cookies(),[]);
  await a.p.goto(base+encodeURIComponent('金融科技力重點教材.html')+'?view=reader');await a.p.locator('#chapter-practice-title').click();let form=a.p.locator('.chapter-practice-question').first();await form.locator('input').first().check();await form.locator('button[type=submit]').click();
  await a.p.waitForFunction(()=>document.querySelector('#sync-status')?.textContent==='進度已同步。');
  const account=await a.p.evaluate(()=>localStorage.getItem('study-pack.sync.account'));const key=`study-pack.account.${account}.fintech-exam-pack.progress`;const saved=await a.p.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
  const b=await context();await b.p.goto(base);await b.p.locator('#catalog-usage-notice a').click();await b.p.locator('#sync-code').fill('Safari-No-Cookies-1234');await Promise.all([b.p.waitForEvent('framenavigated'),b.p.locator('#sync-login').click()]);
  await b.p.goto(base+encodeURIComponent('金融科技力重點教材.html'));await b.p.waitForFunction(key=>localStorage.getItem(key)!==null,key);assert.deepEqual(await b.p.evaluate(key=>JSON.parse(localStorage.getItem(key)).questionStats,key),saved.questionStats);
  await a.p.goto(base);await a.p.locator('#complete-backup summary').click();const [download]=await Promise.all([a.p.waitForEvent('download',{timeout:10000}).catch(async e=>{throw Error(e.message+' STATUS: '+await a.p.locator('#backup-status').textContent())}),a.p.locator('#backup-export').click()]);const backup=JSON.parse(fs.readFileSync(await download.path(),'utf8'));assert.deepEqual(backup.records.account['fintech-exam-pack'].questionStats,saved.questionStats);assert(!JSON.stringify(backup).includes(tokenA));assert(!JSON.stringify(backup).includes('Safari-No-Cookies-1234'));
  await a.p.locator('#backup-file').setInputFiles({name:'restore.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});await a.p.locator('#backup-status').getByText('已還原全部個人紀錄',{exact:false}).waitFor();
  // An expired/rejected token can be replaced by logging in again, without sending it in the strict auth payload.
  await b.p.evaluate(()=>localStorage.setItem('study-pack.sync.sessionToken','e'.repeat(64)));await b.p.goto(base);await b.p.locator('#catalog-usage-notice a').click();await b.p.locator('#sync-code').fill('Safari-No-Cookies-1234');await Promise.all([b.p.waitForEvent('framenavigated'),b.p.locator('#sync-login').click()]);
  const tokenB=await b.p.evaluate(()=>localStorage.getItem('study-pack.sync.sessionToken'));assert.notEqual(tokenB,tokenA);
  await a.p.locator('#catalog-usage-notice a').click();await Promise.all([a.p.waitForEvent('framenavigated'),a.p.locator('#sync-logout').click()]);assert.equal(await a.p.evaluate(()=>localStorage.getItem('study-pack.sync.sessionToken')),null);assert.equal((await(await call({action:'session',sessionToken:tokenA})).json()).account,null);assert.equal((await(await call({action:'session',sessionToken:tokenB})).json()).account,account);
  await a.p.locator('#complete-backup summary').click();const [guestDownload]=await Promise.all([a.p.waitForEvent('download'),a.p.locator('#backup-export').click()]);assert.deepEqual(JSON.parse(fs.readFileSync(await guestDownload.path(),'utf8')).records.account,{});
  assert.deepEqual(await a.c.cookies(),[]);assert.deepEqual(await b.c.cookies(),[]);assert.deepEqual(errors,[]);assert(requests.includes('write')&&requests.includes('read-all'));
  console.log('PASS: actual Worker with zero cookies; register, reload, navigate, save, second-device login/restore, backup export/import without credentials, expired-token re-login and logout revocation');
 }finally{await browser.close();db.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
