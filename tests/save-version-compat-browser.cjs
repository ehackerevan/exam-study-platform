const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'),os=require('node:os');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const current=path.resolve('學習平台_單檔整合版.html');
const oldFile=process.env.COMPAT_OLD_BUNDLE||null;
const aml='防制洗錢與打擊資恐重點教材.html', id='aml-cft-exam-pack';
const key='study-pack.'+id+'.progress';
const parseBundle=input=>{
 const pages=JSON.parse(input.match(/<script id="embedded-page-list" type="application\/json">(.*?)<\/script>/)[1]);
 const page=name=>JSON.parse(input.match(new RegExp('<script id="embedded-page-'+pages.indexOf(name)+'" type="application/json">(.*?)</script>'))[1]);
 const pack=name=>JSON.parse(page(name).match(/window\.__STUDY_PACK__\s*=\s*({.*});/)[1]);
 return {pages,page,pack};
};
const oldId='aml-109年第1次-1', hiddenId='aml-109年第1次-2';
const priorHistory={mode:'random',questionCount:2,correctCount:1,wrongCount:1,accuracy:50,completedAt:'2026-11-30T12:00:00Z'};
const save=(file,data)=>{fs.writeFileSync(file,JSON.stringify(data));return file;};
const url=file=>pathToFileURL(file).href;
(async()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'study-save-compat-'));
 const updated=fs.readFileSync(current,'utf8');
 const next=parseBundle(updated), p=next.pack(aml);
 const old=oldFile?parseBundle(fs.readFileSync(oldFile,'utf8')):null;
 if(old){
  let compared=0;
  for(const file of old.pages.filter(n=>n!=='index.html'&&!n.startsWith('歷屆'))){
   const a=old.pack(file),b=next.pack(file);assert.equal(b.id,a.id);
   const ids=new Set(b.questions.map(q=>q.id));
   for(const q of a.questions){assert(ids.has(q.id),file+' lost '+q.id);compared++;}
  }
  console.log('PASS: '+compared+' pre-update IDs remain addressable in the new bundle.');
 }
 const src=old?old.pack(aml):p;
 const sample=src.questions.find(q=>q.id===oldId);
 const chapter=src.chapters.find(c=>c.id===sample.chapterId), sectionId=chapter.sections[0].id;
 const legacy={format:'study-pack-progress-v1',schemaVersion:1,contentVersion:old?(src.contentVersion||'2026.11.30'):'2026.11.30',packId:id,completedChapters:[chapter.id],hiddenQuestionIds:[hiddenId],favoriteQuestionIds:[oldId],questionStats:{[oldId]:{attempts:2,correctCount:1,wrongCount:1,lastResult:false}},quizHistory:[priorHistory],lastPosition:{chapterId:chapter.id,sectionId},settings:{theme:'dark'}};
 const currentTerm='115年第4次',newQuestion=p.questions.find(q=>q.sourceExam?.term===currentTerm&&q.sourceExam.number===1);
 assert(newQuestion&&newQuestion.id!==oldId);
 if(old)assert(!src.questions.some(q=>q.id===newQuestion.id));
 const futureTerm='116年第9次', futureId='aml-compat-synthetic-next-only';
 const futureQuestion={...newQuestion,id:futureId,question:'相容性驗收用合成題，非正式考題？',options:['通過','不通過','測試','略'],answer:0,sourceExam:{...newQuestion.sourceExam,term:futureTerm,number:1}};
 const laterPack={...p,contentVersion:'2099.01.01',questions:[...p.questions,futureQuestion]};
 const nextPage=next.page(aml).replace(/window\.__STUDY_PACK__\s*=\s*({.*});/,()=> 'window.__STUDY_PACK__ = '+JSON.stringify(laterPack).replace(/</g,'\\u003c')+';');
 const future=path.join(tmp,'future.html');
 const embedded=new RegExp('(<script id="embedded-page-'+next.pages.indexOf(aml)+'" type="application/json">).*?(</script>)');
 assert(embedded.test(updated));
 fs.writeFileSync(future,updated.replace(embedded,(_m,a,b)=>a+JSON.stringify(nextPage).replace(/</g,'\\u003c')+b));
 const browser=await chromium.launch(),errors=[];
 try{
  async function open(file) {
   const ctx=await browser.newContext({acceptDownloads:true});
   await ctx.route(/^https?:/,r=>r.abort());
   const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
   await page.goto(url(file));return {ctx,page,f:page.frameLocator('#study-frame')};
  }
  async function course(session,view='settings'){
   await session.page.evaluate(({aml,view})=>window.openStudyPage(aml,'?view='+view),{aml,view});
   await session.f.locator('[data-view='+view+']').click();
   await session.f.locator('#view-'+view+'.active').waitFor();
  }
  async function exported(session,selector,name){
   const [download]=await Promise.all([session.page.waitForEvent('download'),session.f.locator(selector).click()]);
   const file=path.join(tmp,name);await download.saveAs(file);return file;
  }
  async function read(session){return session.page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);}
  function retained(s){
   assert.deepEqual(s.questionStats[oldId],legacy.questionStats[oldId]);
   assert(s.completedChapters.includes(chapter.id));assert(s.hiddenQuestionIds.includes(hiddenId));assert(s.favoriteQuestionIds.includes(oldId));
   assert(s.quizHistory.some(h=>h.completedAt===priorHistory.completedAt));assert.equal(s.settings.theme,'dark');
  }
  let full, single;
  if(oldFile){
   const v=await open(oldFile);await v.page.evaluate(({key,legacy})=>localStorage.setItem(key,JSON.stringify(legacy)),{key,legacy});
   await course(v);
   await v.f.locator('#subject-backup summary').click();
   single=await exported(v,'#btn-export-progress','actual-legacy-single.json');
   await v.page.evaluate(()=>window.openStudyPage('index.html'));
   await v.f.locator('#catalog-usage-notice a').click();
   full=await exported(v,'#backup-export','actual-legacy-full.json');
   assert.equal(JSON.parse(fs.readFileSync(full,'utf8')).records.guest[id].packId,id);
   await v.ctx.close();
  }else{
   single=save(path.join(tmp,'v1-single.json'),legacy);
   full=save(path.join(tmp,'v1-full.json'),{format:'study-pack-complete-backup-v1',materials:{'舊版教材.html':'archived fixture; not imported'},records:{guest:{[id]:legacy},account:{}}});
  }
  const now=await open(current);
  await now.f.locator('#catalog-usage-notice a').click();
  await now.f.locator('#backup-file').setInputFiles(full);
  await now.f.locator('#backup-status').getByText('已還原全部個人紀錄').waitFor();
  retained(await read(now));
  assert.deepEqual((await read(now)).lastPosition,{chapterId:chapter.id,sectionId});
  const verifySingle=await open(current);
  await course(verifySingle);
  await verifySingle.f.locator('#subject-backup summary').click();
  await verifySingle.f.locator('#import-file-input').setInputFiles(single);
  await verifySingle.page.waitForFunction(({key,oldId})=>JSON.parse(localStorage.getItem(key)||'null')?.questionStats?.[oldId]?.attempts===2,{key,oldId});
  retained(await read(verifySingle));await verifySingle.ctx.close();
  async function answer(session,question){
   await course(session,'quiz');
   await session.f.locator('#quiz-advanced summary').click();
   await session.f.locator('#quiz-mode').selectOption('exam');
   await session.f.locator('#quiz-select-exam').selectOption(JSON.stringify([question.sourceExam.term,question.sourceExam.subject]));
   await session.f.locator('#btn-start-custom-quiz').click();
   await session.f.locator('#quiz-options-container .option-item').nth(question.answer).click();
   await session.f.locator('#btn-quiz-submit').click();
   await session.page.waitForFunction(({key,q})=>JSON.parse(localStorage.getItem(key)||'null')?.questionStats?.[q]?.attempts===1,{key,q:question.id});
  }
  await answer(now,newQuestion);retained(await read(now));
  await now.page.evaluate(()=>window.openStudyPage('index.html'));
  await now.f.locator('#catalog-usage-notice a').click();
  const currentBackup=await exported(now,'#backup-export','current-full.json');
  await now.ctx.close();
  const later=await open(future);
  await later.f.locator('#catalog-usage-notice a').click();await later.f.locator('#backup-file').setInputFiles(currentBackup);
  await later.f.locator('#backup-status').getByText('已還原全部個人紀錄').waitFor();
  await answer(later,futureQuestion);
  let final=await read(later);retained(final);
  assert.equal(final.questionStats[newQuestion.id].attempts,1);assert.equal(final.questionStats[futureId].attempts,1);
  await later.page.reload();final=await read(later);retained(final);
  assert.equal(final.questionStats[newQuestion.id].attempts,1);assert.equal(final.questionStats[futureId].attempts,1);
  assert.deepEqual(errors,[]);
  console.log('PASS: prior v1 single and full backups import; progress, bookmarks, hidden/favorite IDs and quiz history remain. Published new question and a simulated future addition save together and survive reload.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
