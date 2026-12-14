import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('published v1 saves keep course IDs, question IDs and bookmark destinations after a build',()=>{
 const snapshot=JSON.parse(fs.readFileSync('tests/fixtures/published-save-identities-v1.json','utf8'));
 const bundle=fs.readFileSync('學習平台_單檔整合版.html','utf8');
 const names=JSON.parse(bundle.match(/<script id="embedded-page-list" type="application\/json">(.*?)<\/script>/)[1]);
 for(const [id,baseline] of Object.entries(snapshot.courses)){
  const n=names.indexOf(baseline.file);
  assert(n>=0,'Previously published course page missing: '+baseline.file);
  const html=JSON.parse(bundle.match(new RegExp('<script id="embedded-page-'+n+'" type="application/json">(.*?)</script>'))[1]);
  const pack=JSON.parse(html.match(/window\.__STUDY_PACK__\s*=\s*({.*});/)[1]);
  assert.equal(pack.id,id,baseline.file);
  const ids=new Set(pack.questions.map(q=>q.id));
  assert.equal(ids.size,pack.questions.length,id+' has duplicate question IDs');
  for(const q of baseline.questionIds)assert(ids.has(q),id+' removed existing question ID '+q+'; add a migration before release');
  for(const [chapterId,previous] of Object.entries(baseline.bookmarks)){
   const chapter=pack.chapters.find(c=>c.id===chapterId);
   assert(chapter,id+' removed bookmarked chapter '+chapterId);
   const valid=new Set([...(chapter.sections||[]),...(chapter.teachingSections||[])].map(s=>s.id));
   for(const s of previous)assert(valid.has(s)||valid.has(chapter.sectionAliases?.[s]),id+' removed section '+s+' without a valid alias');
  }
 }
});

test('offline courses are backed up and cloud-supported, with room for learning records',()=>{
 const bundle=fs.readFileSync('學習平台_單檔整合版.html','utf8');
 const catalog=fs.readFileSync('src/renderer/complete-backup.js','utf8');
 const worker=fs.readFileSync('sync/worker.js','utf8');
 const values=code=>new Set(Array.from(code.matchAll(/'([^']+)'/g),m=>m[1]));
 const backupIds=values(catalog.match(/const courses=\[(.*?)\]/)[1]);
 const backupPages=values(catalog.match(/const pages=\[(.*?)\]/)[1]);
 const cloudIds=values(worker.match(/const courses = new Set\(\[(.*?)\]/)[1]);
 const names=JSON.parse(bundle.match(/<script id="embedded-page-list" type="application\/json">(.*?)<\/script>/)[1]);
 for(const [n,name] of names.entries()){
  const html=JSON.parse(bundle.match(new RegExp('<script id="embedded-page-'+n+'" type="application/json">(.*?)</script>'))[1]);
  const embed=html.match(/window\.__STUDY_PACK__\s*=\s*({.*});/);
  if(!embed)continue;
  const {id}=JSON.parse(embed[1]);
  assert(backupIds.has(id),id+' missing from whole-library backup registry');
  assert(backupPages.has(name),name+' missing from whole-library backup materials');
  assert(cloudIds.has(id),id+' missing from cloud sync registry');
 }
 assert(Buffer.byteLength(bundle)<40*1024*1024,'Offline material size approaches the 50 MiB backup cap; design a progress-only/split format before releasing.');
});
