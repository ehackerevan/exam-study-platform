const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch(),page=await browser.newPage({viewport:{width:390,height:844}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route(/^https?:/,r=>r.abort());
 try{
  await page.goto(pathToFileURL(path.resolve('dist/歷屆考古題_完整題庫大全.html')).href);
  const category=page.locator('#categorySelect'),period=page.locator('#periodSelect');
  const cards=page.locator('#questionsContainer>.q-card');
  const card=n=>cards.filter({has:page.locator('.tag-num').filter({hasText:new RegExp('^第 '+n+' 題$')})});
  async function group(label,count,start){
   await period.selectOption(label);
   assert.equal(await cards.count(),count,label);
   assert.equal(await card(1).count(),1,label);
   assert.match(await card(1).innerText(),start,label);
  }
  await category.selectOption('永續發展');
  await group('114-4',75,/永續發展實務守則/);
  await group('114-4（高雄考區）',78,/氣候變遷綱要公約/);
  await category.selectOption('防制洗錢');
  await group('109年第1次（第二場）',79,/金融業在洗錢防制扮演重要角色/);
  await group('109年第1次（第一場）',80,/非資恐防制法之立法目的/);
  const q=card(65);
  assert.match(await q.innerText(),/答案待核，暫不計分/);
  assert.equal(await q.locator('button, input, [onclick], .is-official-correct').count(),0);
  await group('110年第2次（上午）',78,/重要政治性職務人士/);
  await group('110年第2次（下午）',79,/何種方法辨識/);
  await period.selectOption('112年第1次');assert.equal(await card(50).count(),1);assert.match(await card(13).innerText(),/販毒犯罪/);
  await period.selectOption('114年第4次');assert.equal(await card(6).count(),1);assert.match(await card(25).innerText(),/開曼群島/);

  await page.goto(pathToFileURL(path.resolve('dist/防制洗錢與打擊資恐重點教材.html')).href+'?view=quiz');
  await page.locator('#quiz-advanced summary').click();
  await page.locator('#quiz-mode').selectOption('exam');
  await page.locator('#quiz-select-exam').selectOption(JSON.stringify(['109年第1次（第一場）','防制洗錢與打擊資恐']));
  await page.locator('#btn-start-custom-quiz').click();
  assert.match(await page.locator('#quiz-progress-text').innerText(),/第 1 \/ 79 題/);
  assert.deepEqual(errors,[]);
  console.log('PASS: five split variants render independently, restored Q13/Q25 are present, and AML Q65 is view-only with a review notice.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
