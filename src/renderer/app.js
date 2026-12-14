/**
 * Study Pack Client-side Application Core
 * 完全離線執行，零外部依賴
 */
(function() {
  'use strict';

  // 取得內嵌資料
  const pack = window.__STUDY_PACK__;
  if (!pack || !pack.id) {
    const fail=()=>{document.querySelectorAll('.view-panel').forEach(el=>el.classList.toggle('active',el.id==='view-home'));document.getElementById('home-data-error').hidden=false;};
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',fail);else fail();
    console.error('Study Pack 資料缺失');
    return;
  }

  // 常數與門檻設定
  const canGrade = question => question.answerUnderReview !== true;
  const scorableQuestions = pack.questions.filter(canGrade);
  const scorableQuestionIds = new Set(scorableQuestions.map(question => question.id));
  const chapterQuestions = new Map(pack.chapters.map(ch=>[ch.id,scorableQuestions.filter(q=>q.chapterId===ch.id)]));
  const primaryKnowledge = q => q.knowledgePoints?.[0] || '其他／未分類';
  const questionIds = new Set(pack.questions.map(question => question.id));
  const readingSections = chapter => chapter.teachingSections || chapter.sections;
  const resolveSection = (chapter,id) => chapter.sectionAliases?.[id] || id;
  const learningUnitFor = (chapter,sectionId) => chapter.learningUnits?.find(unit=>unit.sectionId===sectionId);
  let learningDepth = 'full';
  const sectionText = new WeakMap();
  const searchableContent = (chapter,section) => {
    if(!sectionText.has(section)){const template=document.createElement('template');const unit=learningUnitFor(chapter,section.id);template.innerHTML=unit?unit.blocks.map(block=>window.StudyContent.render(block.title+'\n\n'+block.content)).join(' '):window.StudyContent.render(section.content || '');sectionText.set(section,template.content.textContent || '');}
    return sectionText.get(section);
  };
  const hasTeachingChapter = id => readingSections(pack.chapters.find(chapter => chapter.id === id)||{sections:[]}).some(section => !section.id.endsWith('-source-note') && (section.content || section.keyPoints?.length || section.notes?.length));
  let STORAGE_KEY = `study-pack.${pack.id}.progress`;
  const THRESHOLDS = {
    WEAK: 60,     // < 60% 需要加強
    MODERATE: 80  // 60-80% 尚未穩定, > 80% 穩定
  };

  // 預設進度狀態
  let progress = {
    format: 'study-pack-progress-v1',
    packId: pack.id,
    schemaVersion: pack.schemaVersion || 1,
    contentVersion: pack.contentVersion || '1.0.0',
    completedChapters: [],
    hiddenQuestionIds: [],
    favoriteQuestionIds: [],
    questionStats: Object.create(null), // { [id]: { attempts, wrongCount, correctCount, lastResult, lastAnsweredAt } }
    quizHistory: [],
    lastPosition: { chapterId: '', sectionId: '' },
    settings: { theme: 'system' }
  };

  const emptyProgress = JSON.stringify(progress);
  let storageFailure = '', recoveryCopies = [];
  let storageWritable = true, savedProgressRaw = null, saveQueue = Promise.resolve(true);
  let achievementAccount = '', achievementIdentityReady = false, quizAchievementBaseline = null;
  function achievementSnapshot() {
    if (!storageWritable || !achievementIdentityReady) return null;
    if (window.StudySync && (localStorage.getItem('study-pack.sync.account') || '') !== achievementAccount) return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    return window.StudyAchievements.evaluate(pack, raw ? normalizeProgress(JSON.parse(raw)) : JSON.parse(emptyProgress));
  }
  function renderAchievements() {
    const container = document.getElementById('achievement-list');
    if (!container) return;
    let result = null;
    try { result = achievementSnapshot(); } catch (_) {}
    const scope = `${STORAGE_KEY.startsWith('study-pack.account.') ? '帳號進度（本機保存；雲端狀態見設定）' : '訪客進度（本機保存）'} · 題庫 ${pack.contentVersion || '1.0.0'}`;
    window.StudyAchievements.render(container, result, scope);
    if (!result) {
      quizAchievementBaseline = null;
      const notice = document.getElementById('achievement-unlocks'); notice.hidden = true; notice.textContent = '';
    }
    return result;
  }
  function refreshAchievementIdentity() {
    renderAchievements();
    const notice = document.getElementById('achievement-unlocks'); notice.hidden = true; notice.textContent = '';
  }
  window.addEventListener('storage', refreshAchievementIdentity);
  window.addEventListener('focus', refreshAchievementIdentity);
  window.addEventListener('pageshow', refreshAchievementIdentity);
  function showStorageWarning(message) {
    document.getElementById('storage-warning-banner').style.display = 'flex';
    document.getElementById('storage-warning-message').textContent = message;
    document.getElementById('btn-storage-overwrite').hidden=storageFailure!=='conflict'&&storageFailure!=='load';
    document.getElementById('btn-storage-discard').hidden=storageFailure!=='conflict'&&storageFailure!=='load';
    renderAchievements();
  }
  function normalizeProgress(data) {
    window.StudyProgress.validate(data, pack.id);
    return {...progress, ...data, hiddenQuestionIds:[...new Set((data.hiddenQuestionIds||[]).filter(id=>questionIds.has(id)))], favoriteQuestionIds:[...new Set((data.favoriteQuestionIds||[]).filter(id=>questionIds.has(id)))], questionStats:Object.assign(Object.create(null),data.questionStats), completedChapters:[...new Set(data.completedChapters.filter(id => pack.chapters.some(ch => ch.id === id)))],
      settings:{theme:['system','light','dark'].includes(data.settings?.theme) ? data.settings.theme : 'system'},
      lastPosition:{chapterId:data.lastPosition.chapterId,sectionId:data.lastPosition.sectionId || ''},
      quizHistory:(data.quizHistory || []).slice(0,20)};
  }
  // 載入 localStorage
  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      savedProgressRaw = raw;
      if (raw) {
        const parsed = JSON.parse(raw);
        progress = normalizeProgress(parsed);
      }
    } catch (err) {
      storageWritable = false;storageFailure='load';
      showStorageWarning('無法讀取原有紀錄，本次僅暫存於頁面，不會覆寫原資料。請匯出備份。');
    }
  }

  function saveProgress() {
    const snapshot = JSON.stringify(progress);
    saveQueue = saveQueue.then(async () => {
      if (!storageWritable) return false;
      try {
        await window.StudyProgress.replace(STORAGE_KEY, savedProgressRaw, snapshot, () => {
          if (window.StudySync && (localStorage.getItem('study-pack.sync.account') || '') !== achievementAccount) throw window.StudyProgress.conflict();
          window.StudySync?.markDirty();
        });
        savedProgressRaw = snapshot;
        window.StudySync?.changed();
        renderAchievements();
        return true;
      } catch (error) {
        storageWritable = false;storageFailure=error.code==='progress-conflict'?'conflict':'write';
        showStorageWarning(error.code === 'progress-conflict' ? error.message : '目前無法安全保存進度，本次作答只暫存於頁面。請先匯出備份再重新載入。');
        return false;
      }
    });
    return saveQueue;
  }

  function downloadRecovery() {
    const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([JSON.stringify(recoveryCopies,null,2)],{type:'application/json'}));link.download='study-progress-recovery.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  async function recoverProgress(action) {
    const buttons=[...document.querySelectorAll('#storage-warning-banner button')];buttons.forEach(b=>b.disabled=true);
    try {
      await saveQueue;
      if(window.StudySync&&(localStorage.getItem('study-pack.sync.account')||'')!==achievementAccount)throw Error('帳號已變更，請先匯出本頁再重新載入。');
      const current=localStorage.getItem(STORAGE_KEY);
      if(action==='retry'&&storageFailure==='load'&&current)normalizeProgress(JSON.parse(current));
      if(action==='retry'&&current!==savedProgressRaw){storageFailure='conflict';throw window.StudyProgress.conflict();}
      if(action!=='retry') {
        if(!confirm(action==='overwrite'?'以本頁進度覆蓋已保存版本？兩側原始資料會保留供匯出。':'放棄本頁狀態並改讀已保存版本？本頁原始資料會保留供匯出。'))return;
        const restored=action==='discard'?normalizeProgress(current?JSON.parse(current):JSON.parse(emptyProgress)):null;
        const copies=[...recoveryCopies,{packId:pack.id,storageKey:STORAGE_KEY,local:JSON.stringify(progress),saved:current}];
        await window.StudyProgress.exclusive(()=>{
          if(localStorage.getItem(STORAGE_KEY)!==current)throw window.StudyProgress.conflict();
          if(window.StudySync&&(localStorage.getItem('study-pack.sync.account')||'')!==achievementAccount)throw Error('帳號已變更，請匯出本頁。');
          localStorage.setItem(STORAGE_KEY+'.recovery',JSON.stringify(copies));
        });
        recoveryCopies=copies;
        document.getElementById('btn-storage-recovery-export').hidden=false;
        if(restored){location.reload();return;}
        savedProgressRaw=current;
      }
      storageWritable=true;
      if(await saveProgress()){storageFailure='';document.getElementById('storage-warning-banner').style.display='none';renderDashboard();}
    } catch(error){storageWritable=false;showStorageWarning(error.message);}
    finally{buttons.forEach(b=>b.disabled=false);}
  }

  const isQuestionHidden = question => progress.hiddenQuestionIds.includes(question.id);
  function setQuestionMark(field,id,enabled){
    if(!questionIds.has(id))return;
    progress[field]=enabled?[...new Set([...progress[field],id])]:progress[field].filter(value=>value!==id);
    const saved=saveProgress();
    for(const button of document.querySelectorAll('.question-favorite')){
      const selected=progress.favoriteQuestionIds.includes(button.dataset.questionId);
      button.textContent=selected?'★ 已收藏':'☆ 加入收藏';button.setAttribute('aria-pressed',String(selected));
    }
    renderQuestionManager();
    return saved;
  }
  function createQuestionActions(question,onHide){
    const bar=document.createElement('div');bar.className='question-actions';
    const favorite=document.createElement('button');favorite.type='button';favorite.className='btn btn-secondary question-favorite';favorite.dataset.questionId=question.id;
    const selected=progress.favoriteQuestionIds.includes(question.id);favorite.textContent=selected?'★ 已收藏':'☆ 加入收藏';favorite.setAttribute('aria-pressed',String(selected));
    favorite.onclick=()=>setQuestionMark('favoriteQuestionIds',question.id,!progress.favoriteQuestionIds.includes(question.id));
    const hide=document.createElement('button');hide.type='button';hide.className='btn btn-secondary question-hide';hide.textContent='隱藏題目';
    hide.onclick=()=>{
      if(hide.disabled)return;hide.disabled=true;
      const saved=setQuestionMark('hiddenQuestionIds',question.id,true);
      let notice=document.getElementById('question-mark-notice');
      if(!notice){notice=document.createElement('div');notice.id='question-mark-notice';notice.setAttribute('role','status');}
      const status=document.createTextNode('本頁已隱藏，保存中。 ');let operation=0;
      notice.replaceChildren(status);
      saved.then(ok=>{if(operation===0)status.textContent=ok?'已隱藏，之後不再出題。 ':'本頁已隱藏但尚未保存，重新整理可能再次出現。 ';});
      const undo=document.createElement('button');undo.type='button';undo.className='btn btn-secondary';undo.textContent='復原';
      undo.onclick=async()=>{if(undo.disabled)return;undo.disabled=true;operation++;status.textContent='本頁已恢復，恢復中。 ';const ok=await setQuestionMark('hiddenQuestionIds',question.id,false);status.textContent=ok?'已恢復，可再次出題。':'本頁已恢復，但恢復尚未保存，重新整理後仍可能隱藏。';};notice.append(undo);
      const dismiss=document.createElement('button');dismiss.type='button';dismiss.className='btn btn-secondary';dismiss.textContent='關閉';dismiss.onclick=()=>notice.remove();notice.append(dismiss);
      onHide(notice);undo.focus({preventScroll:true});
    };
    bar.append(favorite,hide);return bar;
  }
  function renderQuestionManager(){
    const panel=document.getElementById('personal-question-panel');if(!panel)return;
    const available=progress.favoriteQuestionIds.filter(id=>!progress.hiddenQuestionIds.includes(id)).length;
    panel.querySelector('#btn-personal-favorites').textContent=`練習我的收藏（${available}）`;
    panel.querySelector('#btn-personal-favorites').disabled=available===0;
    panel.querySelector('#hidden-question-heading').textContent=`已隱藏題目（${progress.hiddenQuestionIds.length}）`;
    const query=panel.querySelector('#hidden-question-search').value.trim().toLowerCase();
    const matches=pack.questions.filter(q=>isQuestionHidden(q)&&q.question.toLowerCase().includes(query));
    const list=panel.querySelector('#hidden-question-list');list.replaceChildren();
    for(const question of matches.slice(0,50)){
      const item=document.createElement('li'),label=document.createElement('span');label.textContent=question.question;
      const restore=document.createElement('button');restore.type='button';restore.className='btn btn-secondary';restore.textContent='恢復出題';
      restore.onclick=async()=>{
        if(restore.disabled)return;restore.disabled=true;
        let status=panel.querySelector('#question-restore-status');
        if(!status){status=document.createElement('p');status.id='question-restore-status';status.setAttribute('role','status');panel.append(status);}
        const message=document.createTextNode('本頁已恢復，保存中。');status.replaceChildren(message);
        const saving=setQuestionMark('hiddenQuestionIds',question.id,false);panel.querySelector('#hidden-question-search').focus();
        message.textContent=await saving?'已恢復，可再次出題。':'本頁已恢復，但恢復尚未保存，重新整理後仍可能隱藏。';
      };item.append(label,restore);list.append(item);
    }
    panel.querySelector('#hidden-question-count').textContent=matches.length?`符合 ${matches.length} 題${matches.length>50?'，顯示前 50 題；可搜尋縮小範圍。':''}`:'沒有符合的隱藏題目。';
  }
  function initQuestionManager(){
    const panel=document.createElement('details');panel.id='personal-question-panel';
    panel.innerHTML='<summary>我的收藏與隱藏題目</summary><label class="personal-only"><input type="checkbox" id="only-personal-favorites"> 只練我的收藏</label><button type="button" class="btn btn-primary" id="btn-personal-favorites">練習我的收藏</button><details><summary id="hidden-question-heading">已隱藏題目</summary><label for="hidden-question-search">搜尋隱藏題目</label><input type="search" id="hidden-question-search" placeholder="輸入題目關鍵字"><p id="hidden-question-count"></p><ul id="hidden-question-list"></ul></details>';
    document.querySelector('#quiz-setup-panel .quiz-config-card').append(panel);
    panel.querySelector('#btn-personal-favorites').onclick=()=>startQuiz('random','','all',pack.questions.filter(q=>progress.favoriteQuestionIds.includes(q.id)));
    panel.querySelector('#hidden-question-search').addEventListener('input',renderQuestionManager);renderQuestionManager();
  }

  // 主題管理
  function applyTheme(theme) {
    progress.settings.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    saveProgress();
  }

  // 狀態管理
  let currentView = 'home'; // 'reader' | 'quiz' | 'settings'
  let programmaticSectionScroll = false;
  let sectionScrollTimer = 0;
  function pauseReadingTracking() {
    programmaticSectionScroll=true;
    clearTimeout(sectionScrollTimer);
    sectionScrollTimer=setTimeout(()=>{programmaticSectionScroll=false;},300);
  }
  let currentChapterId = progress.lastPosition.chapterId || (pack.chapters[0] ? pack.chapters[0].id : '');

  // 測驗執行狀態
  let quizState = {
    mode: 'random', // 'chapter' | 'random' | 'wrong' | 'exam' | 'featured' | 'knowledge-point'
    knowledgePoint: '',
    pool: [],
    currentIndex: 0,
    answers: Object.create(null), // { [qId]: selectedIndex or Array }
    submitted: Object.create(null), // { [qId]: boolean }
    active: false
  };

  // DOM 參考快取
  const views = {
    home: document.getElementById('view-home'),
    progress: document.getElementById('view-progress'),
    reader: document.getElementById('view-reader'),
    quiz: document.getElementById('view-quiz'),
    settings: document.getElementById('view-settings')
  };

  const navTabBtns = document.querySelectorAll('[data-view]');

  // 切換視圖
  function switchView(viewName) {
    const openSearch = viewName === 'search';
    if (viewName === 'dashboard') viewName = 'progress';
    if (openSearch) viewName = 'reader';
    if (!views[viewName]) viewName = 'home';
    currentView = viewName;
    document.body.dataset.studyView = viewName;
    const progressDetails=document.getElementById('study-progress');
    const progressTarget=viewName==='progress'?document.getElementById('progress-content'):document.getElementById('chapter-practice-panel');
    if(viewName==='progress'){progressTarget.append(progressDetails);progressDetails.open=true;}
    else if(progressDetails.parentElement.id==='progress-content'){progressTarget.before(progressDetails);progressDetails.open=false;}
    document.getElementById('btn-resume-quiz').hidden=!quizState.active;
    if(viewName==='home'||viewName==='progress')renderDashboard();
    Object.keys(views).forEach(key => {
      if (views[key]) {
        views[key].classList.toggle('active', key === viewName);
      }
    });

    navTabBtns.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
      if(btn.dataset.view===viewName)btn.setAttribute('aria-current','page');else btn.removeAttribute('aria-current');
    });

    if (viewName === 'quiz') {
      if(!quizState.active){document.getElementById('quiz-running-panel').style.display='none';document.getElementById('quiz-summary-panel').style.display='none';document.getElementById('quiz-setup-panel').style.display='block';}
      renderQuizHistory();renderQuestionManager();renderQuestionCompletion();
    }
    if (viewName === 'reader') {
      if (!openSearch) document.getElementById('reader-search').open = false;
      renderReader();renderDashboard();
    }
    document.getElementById('study-main').focus({preventScroll:true});
    window.scrollTo(0,0);
    if (openSearch) {
      document.getElementById('reader-search').open = true;
      document.getElementById('search-input').focus();
    }
  }

  // ===== 1. Dashboard 渲染 =====
  function renderQuestionCompletion() {
    const total=scorableQuestionIds.size;
    const answered=Object.entries(progress.questionStats).filter(([id,stats])=>scorableQuestionIds.has(id)&&stats.attempts>0).length;
    const percent=total ? (answered===total ? 100 : Math.floor(answered/total*10000)/100) : 0;
    document.getElementById('stat-total-attempts').textContent=answered;
    document.getElementById('stat-question-total').textContent=total;
    document.getElementById('stat-bank-completion').textContent=percent+'%';
    const bar=document.getElementById('bank-completion-bar');bar.max=total||1;bar.value=answered;
    document.getElementById('home-completion').textContent=percent+'%';
    document.getElementById('home-completion-count').textContent=`已答過 ${answered} / ${total} 題`;
    const homeBar=document.getElementById('home-completion-bar');homeBar.max=total||1;homeBar.value=answered;
    renderHome();
    document.getElementById('quiz-bank-completion').textContent=`題庫完成度 ${percent}%（已作答 ${answered} / ${total} 題）`;
  }
  const suggestedChapter = () => pack.chapters.find(ch=>ch.id===progress.lastPosition.chapterId&&hasTeachingChapter(ch.id))||pack.chapters.find(ch=>hasTeachingChapter(ch.id)&&!ch.id.endsWith('00'))||pack.chapters.find(ch=>hasTeachingChapter(ch.id));
  const shortCourseTitle = () => pack.title.split(/[：:]/)[0];

  function renderHome() {
    const chapter=suggestedChapter();
    document.getElementById('home-statistics').textContent=`${pack.chapters.length} 章 · ${questionIds.size} 題 · 已讀 ${progress.completedChapters.length} 章`;
    const official=document.getElementById('home-official-links');
    try{
      const source=document.createElement('template');source.innerHTML=window.StudyContent.render(pack.chapters.flatMap(ch=>readingSections(ch).map(sec=>sec.content||'')).join('\n'));
      const links=[...source.content.querySelectorAll('a[href]')].filter(a=>/^https?:$/.test(new URL(a.href).protocol)&&/\.(gov\.tw|tabf\.org\.tw|sfi\.org\.tw)$/.test(new URL(a.href).hostname));
      official.replaceChildren(...[...new Map(links.map(a=>[a.href,a])).values()].slice(0,5).map(a=>{a.target='_blank';a.rel='noopener noreferrer';const row=document.createElement('p');row.append(a);return row;}));
      if(!official.children.length)official.textContent='未提供官方連結，請查閱報考當期官方簡章。';
      document.getElementById('home-data-error').hidden=true;
    }catch{official.textContent='官方連結載入失敗，請重新載入。';document.getElementById('home-data-error').hidden=false;}
    document.getElementById('home-course').textContent=shortCourseTitle();
    document.getElementById('home-chapter').textContent=chapter?chapter.title:'題庫練習';
    document.getElementById('btn-home-start').textContent=chapter?(progress.lastPosition.chapterId?'繼續閱讀 →':'讀教材 →'):'開始練習 →';
    document.getElementById('btn-home-practice').hidden=!chapter;
    document.getElementById('btn-home-practice').disabled=!pack.questions.length;
  }

  function renderDashboard() {
    renderAchievements();
    const totalChapters = pack.chapters.length;
    const completedChapters = progress.completedChapters.length;
    
    // 計算答題統計
    let totalAttempts = 0;
    let totalWrong = 0;
    let totalCorrect = 0;
    let currentWrongCount = 0; // lastResult === false

    const statEntries = Object.entries(progress.questionStats).filter(([id]) => scorableQuestionIds.has(id));
    for (const [, st] of statEntries) {
      totalAttempts += (st.attempts || 0);
      totalWrong += (st.wrongCount || 0);
      totalCorrect += (st.correctCount || 0);
      if (st.lastResult === false) {
        currentWrongCount++;
      }
    }

    const accuracyRate = totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : 0;

    // 更新 DOM
    document.getElementById('stat-completed-chapters').textContent = `${completedChapters} / ${totalChapters}`;
    renderQuestionCompletion();
    document.getElementById('stat-accuracy-rate').textContent = `${accuracyRate}%`;
    document.getElementById('stat-wrong-questions').textContent = currentWrongCount;

    // 最近學習章節
    const lastCh = pack.chapters.find(c => c.id === progress.lastPosition.chapterId);
    document.getElementById('stat-last-chapter').textContent = lastCh ? lastCh.title : '尚未開始';

    const reviewPoints = new Map();
    scorableQuestions.filter(question => progress.questionStats[question.id]?.lastResult === false).forEach(question => {
      [primaryKnowledge(question)].forEach(point => reviewPoints.set(point, (reviewPoints.get(point) || 0) + 1));
    });
    document.getElementById('knowledge-review-list').textContent = [...reviewPoints].sort((a,b) => b[1] - a[1]).slice(0,5).map(([point,count]) => `${point}：${count} 題待複習`).join('；') || '目前沒有待複習錯題。';
    // 弱點分析（依章節）
    const weaknessList = document.getElementById('weakness-list');
    weaknessList.innerHTML = '';

    const chapterStats = pack.chapters.map(ch => {
      const chQuestions = chapterQuestions.get(ch.id) || [];
      let chAttempts = 0;
      let chCorrect = 0;
      let chWrong = 0;

      for (const q of chQuestions) {
        const st = progress.questionStats[q.id];
        if (st) {
          chAttempts += (st.attempts || 0);
          chCorrect += (st.correctCount || 0);
          chWrong += (st.wrongCount || 0);
        }
      }

      const rate = chAttempts > 0 ? Math.round((chCorrect / chAttempts) * 100) : null;
      return { chapter: ch, attempts: chAttempts, correct: chCorrect, wrong: chWrong, rate,
        practiced:chQuestions.filter(q => progress.questionStats[q.id]?.attempts > 0).length, total:chQuestions.length };
    });

    chapterStats.forEach(({ chapter, attempts, rate, practiced, total }) => {
      const item = document.createElement('div');
      item.className = 'weakness-item';

      let badgeHtml = '<span class="badge" style="background:var(--bg-surface-alt);color:var(--text-subtle);">未作答</span>';
      if (rate !== null && (practiced < 5 || practiced / total < 0.2)) {
        badgeHtml = '<span class="badge">資料不足，繼續練習</span>';
      } else if (rate !== null) {
        if (rate < THRESHOLDS.WEAK) {
          badgeHtml = `<span class="badge badge-danger">需要加強 (${rate}%)</span>`;
        } else if (rate < THRESHOLDS.MODERATE) {
          badgeHtml = `<span class="badge badge-warning">尚未穩定 (${rate}%)</span>`;
        } else {
          badgeHtml = `<span class="badge badge-success">穩定熟悉 (${rate}%)</span>`;
        }
      }

      item.innerHTML = `
        <div style="min-width:0;flex:1;">
          <div style="font-weight:700;font-size:0.95rem;">${escapeHtml(chapter.title)}</div>
          <div style="font-size:0.8rem;color:var(--text-muted);">已練 ${practiced} / ${total} 題 · 累計 ${attempts} 次</div>
        </div>
        <div style="display:flex;align-items:center;gap:0.5rem;">${badgeHtml}<button type="button" class="btn btn-secondary btn-chapter-quiz" style="padding:0.25rem 0.6rem;font-size:0.8rem;" ${total ? '' : 'disabled'}>練題</button></div>
      `;
      item.style.cursor = 'pointer';
      item.title = '點擊前往閱讀本章';
      item.onclick = (e) => {
        if (e.target.closest('.btn-chapter-quiz')) {
          e.stopPropagation();
          startQuiz('chapter', chapter.id, Math.min(20, total));
          return;
        }
        currentChapterId = chapter.id;
        progress.lastPosition.chapterId = chapter.id;
        progress.lastPosition.sectionId = '';
        saveProgress();
        switchView('reader');
      };
      weaknessList.appendChild(item);
    });
  }

  const chapterPracticeAnswers = new Map();
  function applyLearningDepth() {
    document.querySelectorAll('.learning-unit-block').forEach(block=>{block.hidden=block.dataset.depth==='foundation'&&learningDepth!=='full'||block.dataset.depth==='application'&&learningDepth==='sprint';});
  }

  function learningUnitHtml(unit) {
    return `<div id="knowledge-${escapeHtml(unit.id)}" class="learning-unit knowledge-topic">${unit.blocks.map(block=>`<div class="learning-unit-block" data-depth="${escapeHtml(block.depth)}"><h4>${escapeHtml(block.title)}</h4>${window.StudyContent.render(block.content)}</div>`).join('')}</div>`;
  }
  function answerIsCorrect(question, selected) {
    if (question.type !== 'multiple-choice') return (question.acceptedAnswers || [question.answer]).includes(selected);
    const expected = Array.isArray(question.answer) ? question.answer : [question.answer];
    return Array.isArray(selected) && expected.length === selected.length && expected.every(value => selected.includes(value));
  }
  async function recordQuestionAnswer(question, correct) {
    const stats = progress.questionStats[question.id] || {attempts:0, wrongCount:0, correctCount:0};
    stats.attempts++;
    if (correct) stats.correctCount++;
    else stats.wrongCount++;
    stats.lastResult = correct;
    stats.lastAnsweredAt = new Date().toISOString();
    progress.questionStats[question.id] = stats;
    const saving = saveProgress();
    renderDashboard();
    window.StudyMetrics?.answer(question.id);
    await saving;
  }
  function renderChapterPractice(container, questions) {
    container.replaceChildren();
    questions.forEach((question, index) => {
      const state = chapterPracticeAnswers.get(question.id), submitted = !!state?.submitted;
      const answers = question.acceptedAnswers || (Array.isArray(question.answer) ? question.answer : [question.answer]);
      const selected = state?.selected === undefined ? [] : Array.isArray(state.selected) ? state.selected : [state.selected];
      const multiple = question.type === 'multiple-choice', form = document.createElement('form');
      form.className = 'chapter-practice-question';
      form.innerHTML = `<fieldset><legend>第 ${index + 1} 題・${multiple ? '多選題' : question.type === 'true-false' ? '是非題' : '單選題'}</legend>
        <div class="chapter-practice-stem">${window.StudyContent.render(question.question)}</div>
        <div class="chapter-inline-options">${question.options.map((option, optionIndex) => `<label class="option-item ${submitted && answers.includes(optionIndex) ? 'correct' : submitted && selected.includes(optionIndex) ? 'wrong' : ''}">
          <input type="${multiple ? 'checkbox' : 'radio'}" name="answer" value="${optionIndex}" ${selected.includes(optionIndex) ? 'checked' : ''} ${submitted ? 'disabled' : ''}>
          <span>${String.fromCharCode(65 + optionIndex)}. ${escapeHtml(option)}</span></label>`).join('')}</div></fieldset>
        <p class="chapter-inline-feedback" role="status" tabindex="-1">${submitted ? `${state.correct ? '作答正確' : '作答錯誤'}；正確答案：${answers.map(value => String.fromCharCode(65 + value)).join(question.acceptedAnswers?' 或 ':'、')}${question.explanation ? '。解析：' + escapeHtml(question.explanation) : ''}` : ''}</p>
        <button class="btn ${submitted ? 'btn-secondary' : 'btn-primary'}" type="submit">${submitted ? '重新作答' : '送出答案'}</button>`;
      form.prepend(createQuestionActions(question,notice=>{
        const top=window.scrollY;renderReader();
        const preview=document.getElementById('chapter-practice-preview'),next=preview.querySelectorAll('.chapter-practice-question')[index];
        if(next)next.before(notice);else preview.append(notice);
        requestAnimationFrame(()=>window.scrollTo({top,behavior:'instant'}));
      }));
      window.StudyMetrics?.question(question.id, form);
      form.onchange = () => {
        const values = [...form.querySelectorAll('input:checked')].map(input => Number(input.value));
        chapterPracticeAnswers.set(question.id, {selected:multiple ? values : values[0], submitted:false});
      };
      form.onsubmit = async event => {
        event.preventDefault();
        if (form.dataset.saving) return;
        if (submitted) {
          chapterPracticeAnswers.delete(question.id);
          renderChapterPractice(container, questions);
          container.children[index].querySelector('input')?.focus();
          return;
        }
        const values = [...form.querySelectorAll('input:checked')].map(input => Number(input.value));
        if (!values.length) {
          form.querySelector('.chapter-inline-feedback').textContent = '請先選擇答案。';
          form.querySelector('input')?.focus();
          return;
        }
        const answer = multiple ? values : values[0], correct = answerIsCorrect(question, answer);
        chapterPracticeAnswers.set(question.id, {selected:answer, submitted:true, correct});
        form.dataset.saving = 'true'; form.querySelector('button[type=submit]').disabled = true;
        const saving = recordQuestionAnswer(question, correct);
        renderChapterPractice(container, questions);
        container.children[index].querySelector('.chapter-inline-feedback').focus({preventScroll:true});
        await saving;
      };
      container.appendChild(form);
    });
    const answered = questions.filter(question => chapterPracticeAnswers.get(question.id)?.submitted);
    if (questions.length && answered.length === questions.length) {
      const actions = document.createElement('div');
      actions.className = 'learner-actions';
      const wrong = questions.filter(question => !chapterPracticeAnswers.get(question.id)?.correct);
      actions.innerHTML = `<p>本章練習完成：${questions.length - wrong.length} / ${questions.length} 題答對。</p><button type="button" class="btn btn-secondary" id="btn-practice-retry" ${wrong.length ? '' : 'hidden'}>重練本章錯題（${wrong.length} 題）</button><button type="button" class="btn btn-primary" id="btn-practice-next">${pack.chapters.findIndex(chapter => chapter.id === currentChapterId) < pack.chapters.length - 1 ? '下一章' : '回學習總覽'}</button>`;
      container.appendChild(actions);
      actions.querySelector('#btn-practice-retry').onclick = () => {
        wrong.forEach(question => chapterPracticeAnswers.delete(question.id));
        renderChapterPractice(container, questions);
        container.querySelector('input:not(:disabled)')?.focus();
      };
      actions.querySelector('#btn-practice-next').onclick = () => {
        const next = pack.chapters[pack.chapters.findIndex(chapter => chapter.id === currentChapterId) + 1];
        if (next) { currentChapterId = next.id; progress.lastPosition.sectionId = ''; renderReader(); window.scrollTo(0, 0); }
        else switchView('dashboard');
      };
    }
  }

  // ===== 2. 教材閱讀 Reader 渲染 =====
  function setTocOpen(open){
    document.getElementById('reader-toc-list').hidden=!open;
    const button=document.getElementById('btn-toggle-sidebar');
    button.textContent=open?'收合目錄':'展開目錄';button.setAttribute('aria-expanded',String(open));
  }
  function updateSectionNavigation(id){
    const select=document.getElementById('reader-section-select');
    if([...select.options].some(option=>option.value===id))select.value=id;
    document.getElementById('btn-prev-section').disabled=select.selectedIndex<=0;
    document.getElementById('btn-next-section').disabled=select.selectedIndex<0||select.selectedIndex>=select.options.length-1;
  }
  function renderReader() {
    const ch = pack.chapters.find(c => c.id === currentChapterId) || pack.chapters[0];
    if (!ch) return;

    currentChapterId = ch.id;
    if (progress.lastPosition.chapterId !== ch.id) progress.lastPosition.sectionId = '';
    else progress.lastPosition.sectionId=resolveSection(ch,progress.lastPosition.sectionId);
    progress.lastPosition.chapterId = ch.id;
    saveProgress();

    // 側邊目錄
    const tocList = document.getElementById('reader-toc-list');
    tocList.innerHTML = '';
    pack.chapters.forEach(c => {
      const li = document.createElement('li');
      li.className = `toc-item ${c.id === ch.id ? 'active' : ''} ${progress.completedChapters.includes(c.id) ? 'completed' : ''}`;
      li.textContent = c.title;
      li.tabIndex = 0;
      li.setAttribute('role','button');
      li.onclick = () => {
        currentChapterId = c.id;
        renderReader();
        setTocOpen(false);document.getElementById('chapter-heading').scrollIntoView({block:'start'});
      };
      li.onkeydown = event => {if (event.key === 'Enter' || event.key === ' ') {event.preventDefault();li.click();}};
      tocList.appendChild(li);
    });

    // 標題與摘要
    document.getElementById('chapter-heading').textContent = ch.title;
    document.querySelector('.sidebar-title').textContent='章節目錄';
    document.getElementById('chapter-summary-text').textContent = ch.teachingSummary || ch.summary || '';
    let depthControl=document.getElementById('learning-depth-control');
    if(!depthControl){depthControl=document.createElement('div');depthControl.id='learning-depth-control';depthControl.innerHTML='<label for="learning-depth">閱讀深度</label><select id="learning-depth"><option value="full">完整學習</option><option value="review">重點複習</option><option value="sprint">考前衝刺</option></select>';document.getElementById('chapter-summary-text').after(depthControl);depthControl.querySelector('select').onchange=event=>{learningDepth=event.target.value;applyLearningDepth();};}
    depthControl.hidden=!ch.learningUnits?.length;
    depthControl.querySelector('select').value=learningDepth;

    // 完成狀態按鈕
    const isCompleted = progress.completedChapters.includes(ch.id);
    const completeBtn = document.getElementById('btn-toggle-complete');
    completeBtn.textContent = isCompleted ? '✓ 已讀本章' : '標記已讀';
    completeBtn.className = isCompleted ? 'btn btn-secondary' : 'btn btn-primary';

    // 渲染 Sections
    const container = document.getElementById('sections-container');
    container.innerHTML = '';

    readingSections(ch).forEach(sec => {
      const secDiv = document.createElement('div');
      secDiv.className = 'section-block'+(sec.id.endsWith('-overview')?' overview-section':'');
      secDiv.id = `sec-${sec.id}`;
      for(const [alias,target] of Object.entries(ch.sectionAliases||{}))if(target===sec.id){const anchor=document.createElement('span');anchor.id='sec-'+alias;secDiv.append(anchor);}

      let keyPointsHtml = '';
      if (sec.keyPoints && sec.keyPoints.length > 0) {
        keyPointsHtml = `
          <div class="keypoints-box">
            <div class="keypoints-header">💡 核心重點速記</div>
            <ul class="keypoints-list">
              ${sec.keyPoints.map(kp => `<li>${window.StudyContent.render(kp)}</li>`).join('')}
            </ul>
          </div>
        `;
      }

      let notesHtml = '';
      if (sec.notes && sec.notes.length > 0) {
        notesHtml = `
          <div class="notes-box">
            <strong>補充備忘：</strong>
            ${window.StudyContent.render(sec.notes.join('；'))}
          </div>
        `;
      }

      secDiv.insertAdjacentHTML('beforeend', `
        <h3 class="section-title" tabindex="-1">${escapeHtml(sec.title)}</h3>
        ${learningUnitFor(ch,sec.id) ? `<div class="section-body">${learningUnitHtml(learningUnitFor(ch,sec.id))}</div>` : sec.content ? `<div class="section-body">${window.StudyContent.render(sec.content)}</div>` : ''}
        ${keyPointsHtml}
        ${notesHtml}
      `);
      container.appendChild(secDiv);
    });
    applyLearningDepth();
    const goals = document.createElement('aside');
    goals.className = 'learning-goals';
    goals.innerHTML = '<strong>讀完本章，試著自己說明：</strong><ul>' + ch.sections.slice(0,3).map(s => `<li>${escapeHtml(s.title)}</li>`).join('') + '</ul>';
    if(!ch.teachingSections)container.prepend(goals);
    window.StudyContent.initTeaching(container);
    const sectionSelect=document.getElementById('reader-section-select');
    sectionSelect.replaceChildren(...readingSections(ch).map(sec=>{const option=document.createElement('option');option.value=sec.id;option.textContent=sec.title;return option;}));
    updateSectionNavigation(progress.lastPosition.sectionId || readingSections(ch)[0]?.id);
    const practice = document.getElementById('chapter-practice-panel');
    const hasTeachingContent = pack.chapters.some(chapter => chapter.sections.some(section => section.content));
    const hasPracticeQuestions = pack.chapters.some(chapter => (chapter.practiceQuestionIds || pack.questions.filter(question => question.chapterId === chapter.id).slice(0, 10).map(question => question.id)).length > 0);
    practice.hidden = !hasTeachingContent || !hasPracticeQuestions;
    if (!practice.hidden) {
      const questionById = new Map(pack.questions.map(question => [question.id, question]));
      const preferred=(ch.practiceQuestionIds || []).map(id=>questionById.get(id)).filter(Boolean);
      const practiceQuestions=[...new Map([...preferred,...pack.questions.filter(q=>q.chapterId===ch.id)].filter(q=>canGrade(q)&&!isQuestionHidden(q)).map(q=>[q.id,q])).values()].slice(0,10);
      document.getElementById('chapter-practice-title').textContent = /00$/.test(ch.id) ? `全科暖身練習（${practiceQuestions.length} 題）` : `更多本章練習（${practiceQuestions.length} 題）`;
      document.getElementById('chapter-practice-scope').textContent = ch.practiceConcepts?.length ? `涵蓋：${ch.practiceConcepts.join('、')}。` : '';
      if(practiceQuestions.length<10)document.getElementById('chapter-practice-scope').textContent+=` 已排除隱藏題目，目前可練 ${practiceQuestions.length} 題。`;
      renderChapterPractice(document.getElementById('chapter-practice-preview'), practiceQuestions);
    }
    const resume = progress.lastPosition.sectionId;
    if (resume) {
      pauseReadingTracking();
      requestAnimationFrame(() => {
        document.getElementById(`sec-${resume}`)?.scrollIntoView({block:'start'});
        pauseReadingTracking();
      });
    }

    // 信託科等固定深色 SVG 圖表改為預設收合，避免淺色模式下形成突兀黑塊
    container.querySelectorAll('img[src^="data:image/svg+xml"]').forEach(img => {
      if (img.closest('details.svg-chart-toggle')) return;
      const details = document.createElement('details');
      details.className = 'svg-chart-toggle';
      details.style.margin = '0.75rem 0';
      const summary = document.createElement('summary');
      summary.textContent = img.alt ? `展開圖解：${img.alt}` : '展開圖解';
      summary.style.cursor = 'pointer';
      summary.style.fontWeight = '600';
      img.parentNode.insertBefore(details, img);
      details.appendChild(summary);
      details.appendChild(img);
    });

    // 上一章、下一章按鈕狀態
    const currIdx = pack.chapters.findIndex(c => c.id === ch.id);
    const prevBtn = document.getElementById('btn-prev-chapter');
    const nextBtn = document.getElementById('btn-next-chapter');
    const topPrevBtn = document.getElementById('btn-top-prev-chapter');
    const topNextBtn = document.getElementById('btn-top-next-chapter');

    prevBtn.disabled = currIdx <= 0;
    nextBtn.disabled = currIdx >= pack.chapters.length - 1;
    if (topPrevBtn) topPrevBtn.disabled = prevBtn.disabled;
    if (topNextBtn) topNextBtn.disabled = nextBtn.disabled;

    prevBtn.onclick = () => {
      if (currIdx > 0) {
        currentChapterId = pack.chapters[currIdx - 1].id;
        renderReader();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };

    nextBtn.onclick = () => {
      if (currIdx < pack.chapters.length - 1) {
        currentChapterId = pack.chapters[currIdx + 1].id;
        renderReader();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };
    if (topPrevBtn) topPrevBtn.onclick = prevBtn.onclick;
    if (topNextBtn) topNextBtn.onclick = nextBtn.onclick;

    completeBtn.onclick = () => {
      const exists = progress.completedChapters.includes(ch.id);
      if (exists) {
        progress.completedChapters = progress.completedChapters.filter(id => id !== ch.id);
      } else {
        progress.completedChapters.push(ch.id);
      }
      saveProgress();
      renderReader();
      renderDashboard();
    };
  }

  // ===== 3. 全文搜尋 Search =====
  function setupSearch() {
    const input = document.getElementById('search-input');
    const resultList = document.getElementById('search-results');

    input.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase();
      if (!q) {
        resultList.replaceChildren();
        return;
      }

      const matches = [];
      for (const ch of pack.chapters) {
        // 章節標題
        if (ch.title.toLowerCase().includes(q)) {
          matches.push({
            chapter: ch,
            section: readingSections(ch)[0],
            snippet: `章節標題：${highlight(ch.title, q)}`,
            type: '章節'
          });
        }
        for (const sec of readingSections(ch)) {
          if (sec.title.toLowerCase().includes(q)) {
            matches.push({
              chapter: ch,
              section: sec,
              snippet: `小節標題：${highlight(sec.title, q)}`,
              type: '小節'
            });
          }
          const contentText = searchableContent(ch,sec);
          if (contentText.toLowerCase().includes(q)) {
            const idx = contentText.toLowerCase().indexOf(q);
            const start = Math.max(0, idx - 40);
            const end = Math.min(contentText.length, idx + q.length + 40);
            const preview = contentText.slice(start, end);
            matches.push({
              chapter: ch,
              section: sec,
              snippet: `內文：...${highlight(preview, q)}...`,
              type: '教材內容'
            });
          }
          if (sec.keyPoints) {
            for (const kp of sec.keyPoints) {
              if (kp.toLowerCase().includes(q)) {
                matches.push({
                  chapter: ch,
                  section: sec,
                  snippet: `重點：${highlight(kp, q)}`,
                  type: '教材重點'
                });
              }
            }
          }
        }
      }

      if (matches.length === 0) {
        resultList.innerHTML = `<div style="color:var(--text-muted);padding:1rem 0;">查無符合「${escapeHtml(q)}」的內容</div>`;
        return;
      }

      resultList.innerHTML = '';
      matches.slice(0, 50).forEach(m => {
        const card = document.createElement('div');
        card.className = 'search-result-card';
        card.innerHTML = `
          <div class="search-result-path">${escapeHtml(m.chapter.title)} &gt; ${m.section ? escapeHtml(m.section.title) : ''} [${m.type}]</div>
          <div class="search-result-snippet">${m.snippet}</div>
        `;
        card.onclick = () => {
          currentChapterId = m.chapter.id;
          learningDepth = 'full';
          switchView('reader');
          if (m.section) {
            setTimeout(() => {
              const el = document.getElementById(`sec-${m.section.id}`);
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }, 100);
          }
        };
        resultList.appendChild(card);
      });
    });
  }

  function highlight(text, query) {
    if (!query) return escapeHtml(text);
    const regex = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    return text.split(regex).map((part, index) => index % 2 ? `<span class="highlight">${escapeHtml(part)}</span>` : escapeHtml(part)).join('');
  }


  // ===== 4. 測驗引擎 Quiz Engine =====
  function startQuiz(mode, chapterId = '', count = 20, selectedPool = null, knowledgePoint = '') {
    quizAchievementBaseline = renderAchievements()?.badges.filter(badge => badge.unlocked).map(badge => badge.id) || null;
    const unlockNotice = document.getElementById('achievement-unlocks'); unlockNotice.hidden = true; unlockNotice.textContent = '';
    quizState.summaryPending = false;
    quizState.mode = mode;
    quizState.knowledgePoint = knowledgePoint;
    quizState.answers = Object.create(null);
    quizState.submitted = Object.create(null);
    quizState.currentIndex = 0;
    quizState.active = true;

    let pool = [];
    if (selectedPool) {
      pool = [...selectedPool];
    } else if (mode === 'chapter') {
      pool = chapterQuestions.get(chapterId) || [];
    } else if (mode === 'wrong') {
      // 曾經答錯或目前答錯的題目
      pool = pack.questions.filter(q => {
        const st = progress.questionStats[q.id];
        return st && st.lastResult === false;
      });
    } else {
      // random
      pool = [...pack.questions];
    }

    pool=pool.filter(question=>canGrade(question)&&!isQuestionHidden(question)&&(!document.getElementById('only-personal-favorites')?.checked||progress.favoriteQuestionIds.includes(question.id)));
    // 洗牌
    if (mode === 'exam') pool.sort((a, b) => a.sourceExam.number - b.sourceExam.number);
    else if (mode !== 'featured') for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    if (count !== 'all' && Number.isInteger(count)) {
      pool = pool.slice(0, count);
    }

    quizState.pool = pool;
    switchView('quiz');

    if (pool.length === 0) {
      alert('此範圍沒有可出題目，請調整收藏篩選或恢復隱藏題目。');
      quizState.active = false;
      document.getElementById('quiz-running-panel').style.display='none';
      document.getElementById('quiz-summary-panel').style.display='none';
      document.getElementById('quiz-setup-panel').style.display='block';
      return;
    }

    document.getElementById('quiz-setup-panel').style.display = 'none';
    document.getElementById('quiz-summary-panel').style.display = 'none';
    document.getElementById('quiz-running-panel').style.display = 'block';
    renderQuizCard();
    window.scrollTo(0, 0);
  }

  function renderQuizCard() {
    const focusedOption = document.activeElement?.dataset.option;
    const q = quizState.pool[quizState.currentIndex];
    if (!q) return;

    let actions=document.getElementById('quiz-question-actions');
    if(!actions){actions=document.createElement('div');actions.id='quiz-question-actions';actions.style.marginBottom='0.75rem';document.getElementById('quiz-stem').before(actions);}
    actions.replaceChildren(createQuestionActions(q,notice=>{
      if(!quizState.submitted[q.id]){quizState.pool.splice(quizState.currentIndex,1);delete quizState.answers[q.id];}
      else quizState.currentIndex++;
      if(quizState.currentIndex>=quizState.pool.length){showQuizSummary();document.getElementById('quiz-summary-panel').prepend(notice);}
      else{renderQuizCard();document.getElementById('quiz-question-actions').before(notice);}
    }));
    const total = quizState.pool.length;
    const currentNum = quizState.currentIndex + 1;

    document.getElementById('quiz-progress-text').textContent = `第 ${currentNum} / ${total} 題`;
    const sessionBar=document.getElementById('quiz-session-progress');sessionBar.max=total;sessionBar.value=quizState.currentIndex+(quizState.submitted[q.id]?1:0);
    document.getElementById('quiz-chapter-tag').textContent = (pack.chapters.find(c => c.id === q.chapterId) || {}).title || q.chapterId;
    const examTag = document.getElementById('quiz-exam-tag');
    if (q.sourceExam) {
      examTag.textContent = [q.sourceExam.term, q.sourceExam.subject].filter(Boolean).join(' · ');
      examTag.hidden = false;
    } else {
      examTag.hidden = true;
    }
    document.getElementById('quiz-type-tag').textContent = q.type === 'multiple-choice' ? '多選題' : (q.type === 'true-false' ? '是非題' : '單選題');

    const sourceLabel = q.question.match(/^\s*【(?:場次\s*[^】]*|第\s*\d+\s*屆[^】]*)第\s*(\d+)\s*題】\s*/);
    document.getElementById('quiz-stem').textContent = sourceLabel && Number(sourceLabel[1]) === q.sourceExam?.number
      ? q.question.slice(sourceLabel[0].length)
      : q.question;
    window.StudyMetrics?.question(q.id, document.getElementById('quiz-stem'));

    const optionsContainer = document.getElementById('quiz-options-container');
    optionsContainer.innerHTML = '';

    const isSubmitted = !!quizState.submitted[q.id];
    const userSelected = quizState.answers[q.id];

    const letters = ['A', 'B', 'C', 'D', 'E', 'F'];

    q.options.forEach((optText, optIdx) => {
      const optDiv = document.createElement('button');
      optDiv.type = 'button';
      optDiv.disabled = isSubmitted;
      optDiv.dataset.option = String(optIdx);
      optDiv.className = 'option-item';

      let isSelected = false;
      if (q.type === 'multiple-choice') {
        isSelected = Array.isArray(userSelected) && userSelected.includes(optIdx);
      } else {
        isSelected = userSelected === optIdx;
      }

      if (isSelected) optDiv.classList.add('selected');
      optDiv.setAttribute('aria-pressed',String(isSelected));

      if (isSubmitted) {
        const isAnswer = q.type === 'multiple-choice'
          ? (Array.isArray(q.answer) && q.answer.includes(optIdx))
          : (q.acceptedAnswers || [q.answer]).includes(optIdx);

        if (isAnswer) {
          optDiv.classList.add('correct');
        } else if (isSelected) {
          optDiv.classList.add('wrong');
        }
      }

      optDiv.innerHTML = `
        <span class="option-letter">${letters[optIdx] || optIdx + 1}</span>
        <span style="flex:1;">${escapeHtml(optText)}</span>
      `;

      if (!isSubmitted) {
        optDiv.onclick = () => {
          if (q.type === 'multiple-choice') {
            const arr = Array.isArray(quizState.answers[q.id]) ? [...quizState.answers[q.id]] : [];
            const pos = arr.indexOf(optIdx);
            if (pos > -1) arr.splice(pos, 1);
            else arr.push(optIdx);
            quizState.answers[q.id] = arr.sort((a, b) => a - b);
          } else {
            quizState.answers[q.id] = optIdx;
          }
          renderQuizCard();
        };
        optDiv.ondblclick = () => {
          if (q.type !== 'multiple-choice') {
            quizState.answers[q.id] = optIdx;
            document.getElementById('btn-quiz-submit').click();
          }
        };
      }

      optionsContainer.appendChild(optDiv);
    });
    if (focusedOption !== undefined && !isSubmitted) optionsContainer.querySelector(`[data-option="${focusedOption}"]`)?.focus();

    // 詳解與回饋區塊
    const feedbackBox = document.getElementById('quiz-feedback-box');
    const submitBtn = document.getElementById('btn-quiz-submit');
    const nextBtn = document.getElementById('btn-quiz-next');
    const hasSelection=userSelected!==undefined&&(!Array.isArray(userSelected)||userSelected.length>0);
    submitBtn.disabled=!hasSelection;
    submitBtn.textContent=hasSelection?'確認答案':'先選答案';
    document.getElementById('quiz-choice-hint').textContent=isSubmitted?'':q.type==='multiple-choice'?'可選多個答案，選好後按「確認答案」。':'選 1 個答案，再按「確認答案」。';
    nextBtn.textContent=quizState.currentIndex===quizState.pool.length-1?'看練習結果':'下一題 →';

    if (isSubmitted) {
      submitBtn.style.display = 'none';
      nextBtn.style.display = 'inline-flex';
      feedbackBox.style.display = 'block';

      const isCorrect = answerIsCorrect(q, userSelected);

      feedbackBox.className = `feedback-box ${isCorrect ? 'feedback-correct' : 'feedback-wrong'}`;
      
      let ansLabel = '';
      if (q.type === 'multiple-choice') {
        ansLabel = (Array.isArray(q.answer) ? q.answer : []).map(idx => letters[idx] || idx + 1).join(', ');
      } else {
        ansLabel = (q.acceptedAnswers || [q.answer]).map(i=>letters[i] || i+1).join(' 或 ');
      }

      const relatedSnippet = !q.explanation ? (() => {
        const ch = pack.chapters.find(c => c.id === q.chapterId);
        if (!ch || !ch.sections?.length) return '';
        const keywords = (q.question || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, ' ').split(/\s+/).filter(w => w.length >= 2).slice(0, 6);
        let bestSec = ch.sections.find(s => s.id === q.sectionId);
        if (!bestSec && keywords.length) {
          let bestScore = 0;
          for (const sec of ch.sections) {
            const hay = `${sec.title} ${sec.content || ''}`;
            const score = keywords.reduce((sum, kw) => sum + (hay.includes(kw) ? 1 : 0), 0);
            if (score > bestScore) { bestScore = score; bestSec = sec; }
          }
        }
        if (!bestSec) return '';
        const plain = String(bestSec.content || '').replace(/[#*_`>|[\]]/g, '').replace(/\s+/g, ' ').trim();
        return plain ? `<p style="font-size:0.875rem;color:var(--text-muted);margin-top:0.5rem;">📖 <strong>${escapeHtml(bestSec.title)}</strong>：${escapeHtml(plain.slice(0, 120))}${plain.length > 120 ? '…' : ''}</p>` : '';
      })() : '';

      feedbackBox.innerHTML = `
        <div style="font-weight:800;font-size:1.05rem;">
          ${isCorrect ? '✓ 作答正確！' : '這題再看一次。'} (正確答案：${ansLabel})
        </div>
        ${q.explanation ? `<p>解析：${escapeHtml(q.explanation)}</p>` : relatedSnippet}
        ${hasTeachingChapter(q.chapterId) ? '<button type="button" class="btn btn-secondary" id="btn-answer-reader">回到相關教材</button>' : ''}
      `;
      const readerButton = document.getElementById('btn-answer-reader');
      if (readerButton) readerButton.onclick = () => openRelatedChapter(q);
    } else {
      submitBtn.style.display = 'inline-flex';
      nextBtn.style.display = 'none';
      feedbackBox.style.display = 'none';
    }

    submitBtn.onclick = async () => {
      if (quizState.submitted[q.id]) return;
      if (userSelected === undefined || (Array.isArray(userSelected) && userSelected.length === 0)) {
        alert('請先選擇答案！');
        return;
      }

      quizState.submitted[q.id] = true;

      // 紀錄進度
      const isCorrect = answerIsCorrect(q, userSelected);
      submitBtn.disabled = true;
      const saving = recordQuestionAnswer(q, isCorrect);
      renderQuizCard();
      await saving;
    };

    nextBtn.onclick = () => {
      if (quizState.currentIndex < quizState.pool.length - 1) {
        quizState.currentIndex++;
        renderQuizCard();
        window.scrollTo(0, 0);
      } else {
        // 完成此輪測驗
        showQuizSummary();
      }
    };
  }

  function findBestSectionForQuestion(question) {
    const ch = pack.chapters.find(c => c.id === question.chapterId);
    if (!ch) return null;
    const secs = readingSections(ch);
    if (!secs.length) return null;
    const direct = secs.find(s => s.id === question.sectionId);
    if (direct) return direct;
    const keywords = (question.question || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, ' ').split(/\s+/).filter(w => w.length >= 2).slice(0, 6);
    if (!keywords.length) return null;
    let bestSec = null, bestScore = 0;
    for (const sec of secs) {
      const hay = `${sec.title} ${sec.content || ''}`;
      const score = keywords.reduce((sum, kw) => sum + (hay.includes(kw) ? 1 : 0), 0);
      if (score > bestScore) { bestScore = score; bestSec = sec; }
    }
    return bestSec;
  }

  function openRelatedChapter(question) {
    if(question.knowledgeIds?.some(id=>openKnowledge(id)))return;
    currentChapterId = question.chapterId;
    const bestSec = findBestSectionForQuestion(question);
    progress.lastPosition = {chapterId:question.chapterId, sectionId:bestSec ? bestSec.id : ''};
    switchView('reader');
  }
  function openKnowledge(id) {
    const chapter=pack.chapters.find(ch=>ch.learningUnits?.some(unit=>unit.id===id));
    if(!chapter)return false;
    const unit=chapter.learningUnits.find(unit=>unit.id===id);
    currentChapterId=chapter.id;
    progress.lastPosition={chapterId:chapter.id,sectionId:unit.sectionId};
    switchView('reader');
    requestAnimationFrame(()=>document.getElementById('knowledge-'+id)?.scrollIntoView({block:'start'}));
    return true;
  }
  async function showQuizSummary() {
    if (quizState.summaryPending) return;
    quizState.summaryPending = true;
    quizState.active = false;
    const answered = quizState.pool.filter(q => quizState.submitted[q.id]);
    const wrong = answered.filter(q => !answerIsCorrect(q, quizState.answers[q.id]));
    const correctCount = answered.length - wrong.length;
    const examSource = quizState.pool[0]?.sourceExam;
    const oneExam = examSource && quizState.pool.every(q => q.sourceExam?.term === examSource.term && q.sourceExam.subject === examSource.subject);
    const featuredGroup = quizState.pool[0]?.featuredGroup;
    const oneFeaturedGroup = featuredGroup && quizState.pool.every(q => q.featuredGroup === featuredGroup);
    if(answered.length)progress.quizHistory.unshift({
      completedAt: new Date().toISOString(), mode: quizState.mode, questionCount: answered.length,
      correctCount, wrongCount: wrong.length, accuracy: answered.length ? Math.round(correctCount / answered.length * 100) : 0,
      ...(oneExam ? {term: examSource.term, subject: examSource.subject} : {}),
      ...(quizState.knowledgePoint ? {knowledgePoint: quizState.knowledgePoint} : {}),
      ...(oneFeaturedGroup ? {featuredGroup} : {})
    });
    progress.quizHistory.length = Math.min(progress.quizHistory.length, 20);
    const saving = saveProgress(), summaryPool = quizState.pool, achievementBaseline = quizAchievementBaseline;
    quizAchievementBaseline = null;
    document.getElementById('quiz-running-panel').style.display = 'none';
    document.getElementById('quiz-setup-panel').style.display = 'none';
    document.getElementById('quiz-summary-panel').style.display = 'block';
    document.getElementById('quiz-summary-title').textContent = answered.length === quizState.pool.length ? '測驗完成' : '測驗已結束';
    document.getElementById('quiz-summary-count').textContent = `${answered.length} / ${quizState.pool.length}`;
    document.getElementById('quiz-summary-correct').textContent = answered.length - wrong.length;
    document.getElementById('quiz-summary-wrong').textContent = wrong.length;
    document.getElementById('quiz-summary-accuracy').textContent = answered.length ? `${Math.round((answered.length - wrong.length) / answered.length * 100)}%` : '尚未作答';
    const retry = document.getElementById('btn-quiz-retry-wrong');
    retry.style.display = wrong.length ? 'inline-flex' : 'none';
    retry.onclick = () => startQuiz('wrong', '', 'all', wrong);
    document.getElementById('btn-quiz-restart').onclick = () => startQuiz(quizState.mode, '', 'all', quizState.pool, quizState.knowledgePoint);
    document.getElementById('btn-summary-home').onclick=()=>switchView('home');
    document.getElementById('btn-quiz-back-menu').onclick = () => {document.getElementById('quiz-summary-panel').style.display='none';document.getElementById('quiz-setup-panel').style.display='block';};
    let list = document.getElementById('quiz-summary-list');
    if (!list) {list = document.createElement('ul');list.id='quiz-summary-list';document.getElementById('quiz-summary-panel').append(list);}
    list.replaceChildren();
    for (const question of wrong) {
      const item = document.createElement('li');
      const heading=document.createElement('p');heading.className='summary-question';heading.textContent=question.question;
      const explanation=document.createElement('p');explanation.className='summary-answer';
      const answerIndices=question.acceptedAnswers || (Array.isArray(question.answer)?question.answer:[question.answer]);
      explanation.textContent='正確答案：'+answerIndices.map(i=>String.fromCharCode(65+i)+'．'+question.options[i]).join('；');
      item.append(heading,explanation);
      if(question.explanation){const reason=document.createElement('p');reason.textContent=question.explanation;item.append(reason);}
      if (hasTeachingChapter(question.chapterId)) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'btn btn-secondary'; button.textContent = '回教材看觀念';
        button.onclick = () => openRelatedChapter(question); item.append(button);
      }
      list.append(item);
    }
    renderDashboard();
    renderQuizHistory();
    await saving;
    if (quizState.pool !== summaryPool || quizState.active) return;
    const achieved = renderAchievements();
    const newBadges = achievementBaseline && achieved ? achieved.badges.filter(badge => badge.unlocked && !achievementBaseline.includes(badge.id)) : [];
    const unlockNotice = document.getElementById('achievement-unlocks');
    unlockNotice.textContent = newBadges.length ? '本次解鎖：' + newBadges.map(badge => badge.name).join('、') : '';
    unlockNotice.hidden = !newBadges.length;
  }

  function renderQuizHistory() {
    const panel = document.getElementById('quiz-history-panel');
    const list = document.getElementById('quiz-history-list');
    if (!panel || !list) return;
    list.replaceChildren();
    panel.hidden = progress.quizHistory.length === 0;
    for (const record of progress.quizHistory) {
      const item = document.createElement('li');
      const label = {chapter:'章節',random:'隨機',wrong:'錯題',exam:'歷屆考期',featured:'精選題','knowledge-point':'知識點'}[record.mode];
      const title = record.knowledgePoint ? `知識點：${record.knowledgePoint}` : record.term ? `${record.term} ${record.subject}` : record.featuredGroup ? `精選題組 ${record.featuredGroup.replace(/^c/, '')}` : label;
      item.textContent = `${new Date(record.completedAt).toLocaleString()}｜${title}｜${record.accuracy}%（${record.correctCount}/${record.questionCount}）`;
      list.append(item);
    }
  }

  // ===== 5. 備份與還原 Backup & Reset =====
  function exportProgressJson() {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(progress, null, 2));
    const dlAnchor = document.createElement('a');
    dlAnchor.setAttribute('href', dataStr);
    dlAnchor.setAttribute('download', `study-progress-${pack.id}.json`);
    dlAnchor.click();
  }

  async function importProgressJson(jsonStr) {
    try {
      const data = JSON.parse(jsonStr);
      if (!data || data.format !== 'study-pack-progress-v1') {
        alert('匯入失敗：檔案格式不正確，非合法的 Study Pack 進度檔案。');
        return false;
      }
      if (data.packId !== pack.id) {
        alert(`匯入失敗：此進度檔屬於教材 [${data.packId}]，與目前的教材 [${pack.id}] 不匹配！`);
        return false;
      }
      const restored = normalizeProgress(data);
      if (!confirm('匯入會取代目前學習進度。請先匯出備份，確定繼續？')) return false;
      progress = restored;
      storageWritable = true;
      if (await saveProgress()) {
        alert('學習紀錄已匯入並保存。');
        location.reload();
      } else {
        currentChapterId = progress.lastPosition.chapterId;
        switchView('dashboard');
        alert('紀錄已載入本頁，但未能永久保存，請立即匯出備份。');
      }
      return true;
    } catch (err) {
      alert(`匯入解析錯誤: ${err.message}`);
      return false;
    }
  }

  async function resetProgress() {
    if (confirm('確定要清除所有學習紀錄與錯題統計嗎？\n此動作不可復原（但不會影響教材與題庫）。')) {
      if (confirm('請再次確認：是否真要清除所有作答進度？')) {
        try {
          progress = JSON.parse(emptyProgress);
          if (!await saveProgress()) return;
          await window.StudySync?.flush();
          alert('學習進度已清除；若雲端同步失敗，本機紀錄會保留待同步。');
          location.reload();
        } catch (_) {showStorageWarning('無法清除瀏覽器紀錄，原資料仍保留。');}
      }
    }
  }

  // 工具輔助：HTML 跳脫
  function escapeHtml(str) {
    if (!str || typeof str !== 'string') return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ===== 初始化事件綁定 =====
  async function init() {
    if (window.StudySync) {
      const buttons = [...document.querySelectorAll('.tab-btn')];
      buttons.forEach(button => { button.disabled = true; });
      const notice = document.createElement('p'); notice.textContent = '正在確認雲端進度…'; notice.setAttribute('role', 'status');
      document.querySelector('.app-header').after(notice);
      try { STORAGE_KEY = await window.StudySync.bootstrap(pack.id, STORAGE_KEY, normalizeProgress); }
      finally { notice.remove(); buttons.forEach(button => { button.disabled = false; }); }
    }
    achievementAccount = STORAGE_KEY.match(/^study-pack\.account\.([a-f0-9-]{36})\./)?.[1] || '';
    achievementIdentityReady = true;
    loadProgress();
    initQuestionManager();
    if(pack.editions){
      const picker=document.createElement('nav');picker.className='edition-picker';picker.setAttribute('aria-label','題庫版本');
      const label=document.createElement('label');label.htmlFor='edition-select';label.textContent='題庫版本';
      const select=document.createElement('select');select.id='edition-select';
      for(const edition of pack.editions){const option=document.createElement('option');option.value=edition.file;option.textContent=`${edition.label}（${edition.period}）`;option.selected=edition.id===pack.id;select.append(option);}
      select.onchange=()=>{const link=document.createElement('a');link.href=select.value+'?view='+currentView;link.hidden=true;picker.append(link);link.click();link.remove();};
      picker.append(label,select);document.querySelector('.app-container').before(picker);
    }
    currentChapterId = pack.chapters.some(ch => ch.id === progress.lastPosition.chapterId) ? progress.lastPosition.chapterId : pack.chapters[0]?.id;
    document.getElementById('btn-storage-warning-export').onclick = exportProgressJson;
    document.getElementById('btn-storage-retry').onclick=()=>recoverProgress('retry');
    document.getElementById('btn-storage-overwrite').onclick=()=>recoverProgress('overwrite');
    document.getElementById('btn-storage-discard').onclick=()=>recoverProgress('discard');
    try{recoveryCopies=JSON.parse(localStorage.getItem(STORAGE_KEY+'.recovery')||'[]');if(!Array.isArray(recoveryCopies))recoveryCopies=[];}catch{recoveryCopies=[];}
    document.getElementById('btn-storage-recovery-export').hidden=!recoveryCopies.length;
    document.getElementById('btn-storage-recovery-export').onclick=downloadRecovery;
    const sidebarToggle = document.getElementById('btn-toggle-sidebar');
    sidebarToggle.setAttribute('aria-controls','reader-toc-list');
    const mobileReader=matchMedia('(max-width:768px)');
    const header=document.querySelector('.app-header'),catalog=document.getElementById('study-catalog-nav');
    const sectionNavigation=document.querySelector('.section-navigation');
    const headerSize=new ResizeObserver(()=>{document.documentElement.style.setProperty('--reader-top','0px');document.documentElement.style.setProperty('--section-nav-height',`${sectionNavigation.offsetHeight}px`);});
    headerSize.observe(header);if(catalog)headerSize.observe(catalog);headerSize.observe(sectionNavigation);
    setTocOpen(false);
    sidebarToggle.onclick=()=>setTocOpen(document.getElementById('reader-toc-list').hidden);
    const sectionSelect=document.getElementById('reader-section-select');
    const goToSection=()=>{
      const target=document.getElementById('sec-'+sectionSelect.value);
      if(!target)return;
      const overview=target.querySelector('.chapter-overview');if(overview)overview.open=true;
      updateSectionNavigation(sectionSelect.value);
      progress.lastPosition.sectionId=sectionSelect.value;saveProgress();
      pauseReadingTracking();
      target.querySelector('.section-title').focus({preventScroll:true});target.querySelector('.section-title').scrollIntoView({block:'start',behavior:'instant'});
    };
    sectionSelect.onchange=goToSection;
    for(const [id,offset] of [['btn-prev-section',-1],['btn-next-section',1]])document.getElementById(id).onclick=()=>{sectionSelect.selectedIndex+=offset;goToSection();};
    document.getElementById('btn-section-toc').onclick=()=>{setTocOpen(true);document.getElementById('reader-sidebar').scrollIntoView({block:'start'});sidebarToggle.focus({preventScroll:true});};
    document.getElementById('sections-container').addEventListener('click', event => {
      const link = event.target.closest('a[data-chapter]');
      if (!link) return;
      event.preventDefault();
      progress.lastPosition.sectionId = '';
      currentChapterId = link.dataset.chapter;
      renderReader();
      window.scrollTo({top:0});
    });
    let readingFrame = 0;
    window.addEventListener('scroll', () => {
      if (currentView !== 'reader' || readingFrame || programmaticSectionScroll) return;
      readingFrame = requestAnimationFrame(() => {
        readingFrame = 0;
        if (currentView !== 'reader') return;
        const sections = [...document.querySelectorAll('#sections-container .section-block')];
        const visible = sections.filter(section => section.getBoundingClientRect().top <= document.querySelector('.section-navigation').getBoundingClientRect().bottom+20).at(-1) || sections[0];
        if (visible && progress.lastPosition.sectionId !== visible.id.slice(4)) {
          progress.lastPosition.sectionId = visible.id.slice(4);
          updateSectionNavigation(progress.lastPosition.sectionId);
          saveProgress();
        }
      });
    }, {passive:true});

    // 標題設定
    document.title = pack.title;
    document.getElementById('app-brand-title').textContent = '一步學習';
    document.getElementById('app-brand-version').textContent = `v${pack.contentVersion || '1.0'}`;

    // 導航 Tab 事件
    navTabBtns.forEach(btn => {
      btn.onclick = () => switchView(btn.dataset.view);
    });
    document.getElementById('btn-open-search').onclick = () => {
      const search = document.getElementById('reader-search');
      search.open = true;
      search.scrollIntoView({block:'start'});
      document.getElementById('search-input').focus({preventScroll:true});
    };
    document.getElementById('study-progress').addEventListener('toggle', event => {
      if (event.target.open) renderDashboard();
    });

    document.getElementById('btn-menu-reader').onclick=()=>switchView('reader');
    document.getElementById('btn-home-start').onclick=()=>{
      const chapter=suggestedChapter();
      if(!chapter)return switchView('quiz');
      currentChapterId=chapter.id;switchView('reader');
    };
    document.getElementById('btn-home-practice').onclick=()=>switchView('quiz');
    document.getElementById('btn-resume-quiz').onclick=()=>switchView('quiz');

    // 主題選擇
    const themeSelect = document.getElementById('theme-select');
    if (themeSelect) {
      themeSelect.value = progress.settings.theme || 'system';
      applyTheme(themeSelect.value);
      themeSelect.onchange = () => applyTheme(themeSelect.value);
    } else {
      applyTheme(progress.settings.theme || 'system');
    }

    document.getElementById('btn-quick-ten')?.addEventListener('click', () => startQuiz('random', '', 10));
    document.getElementById('btn-quick-wrong')?.addEventListener('click', () => startQuiz('wrong', '', 'all'));
    // 測驗設定表單初始化
    const quizChSelect = document.getElementById('quiz-select-chapter');
    if (quizChSelect) {
      pack.chapters.filter(c => chapterQuestions.get(c.id).length).forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.id;
        opt.textContent = `${c.title}（${chapterQuestions.get(c.id).length} 題）`;
        quizChSelect.appendChild(opt);
      });
      quizChSelect.disabled = quizChSelect.options.length === 0;
    }

    const knowledgeSelect = document.getElementById('quiz-select-knowledge-point');
    if (knowledgeSelect) {
      const knowledgeQuestions = new Map();
      for (const question of scorableQuestions) for (const label of [primaryKnowledge(question)]) {
        if (!knowledgeQuestions.has(label)) knowledgeQuestions.set(label, []);
        knowledgeQuestions.get(label).push(question);
      }
      [...knowledgeQuestions.entries()].sort(([a, questionsA], [b, questionsB]) => questionsB.length - questionsA.length || a.localeCompare(b, 'zh-Hant')).forEach(([label, questions]) => {
        const option = document.createElement('option');
        option.value = label;
        option.textContent = `${label}（${questions.length} 題）`;
        knowledgeSelect.appendChild(option);
      });
      const disabled = knowledgeQuestions.size === 0;
      knowledgeSelect.disabled = disabled;
      document.getElementById('knowledge-point-quiz-group').hidden = disabled;

    }

    const examSelect = document.getElementById('quiz-select-exam');
    if (examSelect) {
      const exams = new Map();
      for (const question of scorableQuestions) {
        const source = question.sourceExam;
        if (source?.term && source.subject) exams.set(JSON.stringify([source.term, source.subject]), source);
      }
      [...exams.entries()]
        .sort(([, a], [, b]) => a.term.localeCompare(b.term, 'zh-Hant', {numeric:true}) || a.subject.localeCompare(b.subject, 'zh-Hant'))
        .forEach(([key, source]) => {
          const option = document.createElement('option');
          option.value = key;
          option.textContent = `${source.term} · ${source.subject}`;
          examSelect.appendChild(option);
        });
      examSelect.disabled = examSelect.options.length === 0;
    }

    const featuredSelect = document.getElementById('quiz-select-featured');
    if (featuredSelect) {
      const groups = new Map();
      for (const question of scorableQuestions) {
        if (!question.featuredGroup) continue;
        groups.set(question.featuredGroup, (groups.get(question.featuredGroup) || 0) + 1);
      }
      [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, 'en', {numeric:true})).forEach(([group, count]) => {
        const option = document.createElement('option');
        option.value = group;
        option.textContent = `精選題組 ${group.replace(/^c/, '')}（${count} 題）`;
        featuredSelect.appendChild(option);
      });
      document.getElementById('featured-quiz-group').hidden = groups.size === 0;
    }

    const modeSelect = document.getElementById('quiz-mode');
    const modes = {random: document.getElementById('quiz-random-count'), chapter: quizChSelect, 'knowledge-point': knowledgeSelect, exam: examSelect, featured: featuredSelect};
    for (const option of modeSelect.options) option.disabled = !modes[option.value]?.options.length;
    function updateQuizMode() {
      for (const [mode, select] of Object.entries(modes)) select.closest('.form-group').hidden = mode !== modeSelect.value;
    }
    modeSelect.onchange = updateQuizMode;
    updateQuizMode();
    document.getElementById('btn-start-custom-quiz').onclick = () => {
      const mode = modeSelect.value;
      if (!modes[mode]?.options.length) return;
      if (mode === 'chapter') return startQuiz(mode, quizChSelect.value, 'all');
      if (mode === 'knowledge-point') {
        const label = knowledgeSelect.value;
        return startQuiz(mode, '', 20, pack.questions.filter(q => primaryKnowledge(q) === label), label);
      }
      if (mode === 'exam') {
        const [term, subject] = JSON.parse(examSelect.value);
        return startQuiz(mode, '', 'all', pack.questions.filter(q => q.sourceExam?.term === term && q.sourceExam.subject === subject));
      }
      if (mode === 'featured') return startQuiz(mode, '', 'all', pack.questions.filter(q => q.featuredGroup === featuredSelect.value).sort((a,b) => a.featuredRank-b.featuredRank));
      const count = document.getElementById('quiz-random-count').value;
      startQuiz('random', '', count === 'all' ? 'all' : Number(count));
    };

    document.getElementById('btn-exit-quiz')?.addEventListener('click', () => {
      if (confirm('結束本次測驗並查看已答結果？未作答題目不計分。')) {
        if (quizState.pool.some(question => quizState.submitted[question.id])) { showQuizSummary(); return; }
        quizState.active = false;
        document.getElementById('quiz-setup-panel').style.display = 'block';
        document.getElementById('quiz-running-panel').style.display = 'none';
        renderDashboard();
      }
    });

    // 備份與還原
    document.getElementById('btn-export-progress')?.addEventListener('click', exportProgressJson);
    document.getElementById('btn-import-progress-trigger')?.addEventListener('click', () => {
      document.getElementById('import-file-input').click();
    });
    document.getElementById('import-file-input')?.addEventListener('change', (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (evt) => importProgressJson(evt.target.result);
      reader.onerror = () => alert('無法讀取備份檔案，請重新選擇。');
      reader.readAsText(file);
    });
    document.getElementById('btn-reset-progress')?.addEventListener('click', resetProgress);
    document.getElementById('btn-achievement-practice').onclick = () => switchView('quiz');

    setupSearch();
    const initialView = new URLSearchParams(location.search).get('view');
    switchView(initialView === 'quick-review' ? 'search' : ['home','progress','reader','quiz','dashboard','search','settings'].includes(initialView) ? initialView : 'reader');
    const openLocation=()=>{
      let knowledge=new URLSearchParams(location.search).get('knowledge')||'';
      if(!knowledge&&location.hash.startsWith('#knowledge-'))try{knowledge=decodeURIComponent(location.hash.slice(11));}catch{return;}
      if(knowledge&&openKnowledge(knowledge))return;
      if(location.hash.startsWith('#sec-')){
        let id;try{id=decodeURIComponent(location.hash.slice(5));}catch{return;}
        const chapter=pack.chapters.find(ch=>readingSections(ch).some(sec=>sec.id===resolveSection(ch,id)));
        if(chapter){currentChapterId=chapter.id;progress.lastPosition={chapterId:chapter.id,sectionId:resolveSection(chapter,id)};switchView('reader');}
      }
    };
    window.addEventListener('hashchange',openLocation);
    openLocation();
    document.addEventListener('keydown', e => {
      if (currentView !== 'quiz' || !quizState.active) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target?.tagName)) return;
      const key = e.key.toLowerCase();
      const idx = ['1','2','3','4'].indexOf(key) !== -1 ? ['1','2','3','4'].indexOf(key) : ['a','b','c','d'].indexOf(key);
      if (idx !== -1) {
        const opt = document.querySelectorAll('#quiz-options-container .option-item')[idx];
        if (opt) { e.preventDefault(); opt.click(); }
      } else if (e.key === 'Enter') {
        const nextBtn = document.getElementById('btn-quiz-next');
        const submitBtn = document.getElementById('btn-quiz-submit');
        if (nextBtn && nextBtn.style.display !== 'none') { e.preventDefault(); nextBtn.click(); }
        else if (submitBtn && !submitBtn.disabled && submitBtn.style.display !== 'none') { e.preventDefault(); submitBtn.click(); }
      }
    });
  }

  // 啟動應用程式
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
