import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler'))('miniflare');
const origin = 'https://ehackerevan.github.io';
const course = 'esg-sustainability-pack';
const otherCourse = 'aml-cft-exam-pack';
const config = JSON.parse(await readFile(new URL('../sync/wrangler.jsonc', import.meta.url), 'utf8'));
const service = new Miniflare(convertV4MiniflareOptions({
  host: '127.0.0.1',
  port: 0,
  telemetry: {enabled:false},
  enableDevRegistry: false,
  cf: false,
  modules: true,
  scriptPath: fileURLToPath(new URL('../sync/worker.js', import.meta.url)),
  compatibilityDate: config.compatibility_date,
  compatibilityFlags: config.compatibility_flags,
  bindings: { SYNC_PEPPER: randomBytes(32).toString('hex') },
  d1Databases: { DB: 'sync-regression-d1' },
  d1Persist: false,
  ratelimits: Object.fromEntries(config.ratelimits.map(({name,namespace_id,simple})=>[name,{namespace_id,simple}])),
}));

async function call(data, status, cookie='', source=origin) {
  const headers = {Origin:source,'CF-Connecting-IP':'192.0.2.1','Content-Type':'text/plain'};
  if(cookie) headers.Cookie=cookie;
  const result=await service.dispatchFetch('http://localhost/',{method:'POST',headers,body:JSON.stringify(data)});
  assert.equal(result.status,status,data.action);
  if(source===origin) assert.equal(result.headers.get('Access-Control-Allow-Origin'),origin);
  return result;
}

try {
  const db=await service.getD1Database('DB');
  const statements=(await readFile(new URL('../sync/schema.sql',import.meta.url),'utf8')).split(';').map(s=>s.trim()).filter(Boolean);
  await db.batch(statements.map(s=>db.prepare(s)));
  const code='IsolatedTest-'+randomBytes(8).toString('hex');
  const reg=await call({action:'register',code},200);
  const cookie=reg.headers.get('Set-Cookie').split(';')[0];
  const {account,token}=await reg.json();
  const second=await (await call({action:'login',code},200)).json();
  assert.equal(second.account,account);
  assert.notEqual(second.token,token);
  const other=await (await call({action:'register',code:'OtherIsolatedTest-'+randomBytes(8).toString('hex')},200)).json();
  assert.deepEqual(await (await call({action:'session',token:other.token},200,cookie)).json(),{account:other.account});
  await call({action:'read',account,course,token:other.token},403,cookie);
  await call({action:'logout',account:other.account,token:other.token},200,cookie);
  assert.deepEqual(await (await call({action:'session'},200,cookie)).json(),{account});
  assert.deepEqual(await (await call({action:'session',token:other.token},200,cookie)).json(),{account:null});
  const progress={format:'study-pack-progress-v1',packId:course,completedChapters:['esg01']};
  assert.deepEqual(await (await call({action:'session'},200)).json(),{account:null});
  assert.deepEqual(await (await call({action:'session',token:second.token},200)).json(),{account});
  assert.deepEqual(await (await call({action:'write',account,course,revision:0,progress},200,cookie)).json(),{revision:1});
  assert.deepEqual(await (await call({action:'read',account,course,token:second.token},200)).json(),{revision:1,data:progress});
  const updated={...progress,completedChapters:['esg01','esg02']};
  assert.deepEqual(await (await call({action:'write',account,course,revision:1,progress:updated,token:second.token},200)).json(),{revision:2});
  await call({action:'write',account,course,revision:1,progress},409,cookie);
  await call({action:'write',account,course,revision:2,progress,token:other.token},401,cookie);
  assert.deepEqual(await (await call({action:'read',account,course},200,cookie)).json(),{revision:2,data:updated});
  assert.deepEqual(await (await call({action:'read',account,course:otherCourse,token:second.token},200)).json(),{revision:0,data:null});
  assert.deepEqual(await (await call({action:'read-all',account:other.account,token:other.token},401,cookie)).text(),'');
  await call({action:'logout',account,token:second.token},200);
  await call({action:'read',account,course,token:second.token},401);
  assert.deepEqual(await (await call({action:'session'},200,cookie)).json(),{account});
  console.log('PASS: local workerd + empty D1 schema; cookie, token-only sign-in, cross-device read/write, stale revision and wrong account rejection, course isolation and session revocation.');
} finally {
  await service.dispose();
}
