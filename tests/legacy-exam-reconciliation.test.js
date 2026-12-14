import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseSourceExam} from '../src/core/utils/source-exam.js';

const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const archive='02_考古題與題庫';
const review=json(archive+'/官方來源_20261214/歷屆重號覆核.json');
const raw=JSON.parse(fs.readFileSync(archive+'/歷屆考古題_完整題庫大全.html','utf8').match(/const RAW_QUESTIONS = (\[.*\]);/)[1]);
const courses={
 '永續發展':'永續發展基礎能力重點教材',
 '防制洗錢':'防制洗錢與打擊資恐重點教材',
};
const byId=new Map(Object.entries(courses).flatMap(([cat,name])=>
 json('01_教材來源/'+name+'/questions.json').questions.map(q=>[q.id,{cat,q}])));
const k=q=>[q.category,q.period,q.number].join('|');
const ans=q=>String(q.answer).split(',').map(Number).sort();

test('the two audited banks have unique, matching paper and printed question identities',()=>{
 const examined=raw.filter(q=>q.category in courses);
 assert.equal(raw.length,8505);
 assert.equal(new Set(examined.map(k)).size,examined.length);
 assert.equal(review.records.length,396);
 assert.equal(new Set(review.records.map(r=>r.id)).size,396);
 const archiveByKey=new Map(examined.map(q=>[k(q),q]));
 const canonKey=new Set();
 for(const {cat,q} of byId.values()){
  const source=parseSourceExam(q);
  if(!source)continue;
  const id=k({category:cat,period:source.term,number:source.number});
  assert(!canonKey.has(id),id); canonKey.add(id);
 }
 for(const row of review.records){
  const {q,cat}=byId.get(row.id), s=q.sourceExam;
  assert.equal(cat,row.category);
  assert.equal(s.term,row.after.period);assert.equal(s.number,row.after.number);
  const a=archiveByKey.get(k({category:cat,period:s.term,number:s.number}));
  assert(a,row.id);assert.deepEqual(a.options,q.options);
  assert.deepEqual(row.after.answer,ans(a));
  assert.deepEqual([q.answer].flat().map(i=>i+1).sort(),ans(a));
  assert(review.sources[row.source].questionUrl.startsWith('https://'));
 }
});

test('OCR fragments are restored and the disputed answer is retained but marked ungraded',()=>{
 const lookup=id=>byId.get(id).q;
 const a=lookup('aml-112年第1次-50'),b=lookup('aml-114年第4次-6-2092'),c=lookup('aml-109年第1次-65');
 assert.equal(a.sourceExam.number,13);assert.match(a.question,/販毒犯罪.*50 萬元/);
 assert.equal(b.sourceExam.number,25);assert.match(b.question,/開曼群島.*未滿 6 個月/);
 assert.equal(c.type,'multiple-choice');assert.deepEqual(c.answer,[2,3]);assert.equal(c.answerUnderReview,true);
 assert.equal(review.records.filter(r=>r.stemRestored).length,2);
 const pending=review.records.filter(r=>r.status==='answer-disputed-excluded-from-grading');
 assert.equal(pending.length,1);assert.deepEqual(pending[0].answerSources.map(s=>s.options),[[2,3,4],[3,4]]);
 assert.equal(raw.filter(q=>q.answerUnderReview).length,1);
});
