// Run from the repository root with Playwright installed. No game state or timers are changed.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const html = fs.readFileSync('index.html','utf8');
const questions = require('node:vm').runInNewContext(html.match(/const QUESTIONS = (\[[\s\S]*?\n\]);/)[1]);
const answers = new Map(questions.map(q=>[q.q,q.o[q.a]]));
const url = process.env.GAME_URL || pathToFileURL(path.resolve('index.html')).href;
const report = process.env.ARTIFACTS || require('node:os').tmpdir()+'/quiz-baseball-run-'+Date.now();
fs.mkdirSync(report,{recursive:true});
const waitForAction = '#result.show, #zone.on, #quiz.show .opt:enabled, #swingBtn.show';
const start = Date.now();

async function play(browser, mobile) {
  const label = mobile?'mobile':'desktop';
  const info = {label,viewport:mobile?{width:390,height:844}:{width:1440,height:900},events:[],errors:[]};
  const log = (...event)=>{
    const msg = [Math.round((Date.now()-start)/1000),label,...event];
    info.events.push(msg); console.log(...msg);
  };
  const context=await browser.newContext({viewport:info.viewport,hasTouch:mobile,isMobile:mobile,deviceScaleFactor:mobile?2:1});
  const page=await context.newPage();
  page.setDefaultTimeout(16000);
  page.on('pageerror',error=>info.errors.push(error.message));
  page.on('requestfailed',req=>{if(!req.url().includes('/sfx/')) info.errors.push(req.url())});
  const click=async target=>{
    const control=typeof target==='string'?page.locator(target):target;
    if(mobile) await control.tap(); else await control.click();
  };
  const text=sel=>page.locator(sel).innerText();
  const snap=async(name,delay=290)=>{
    await page.waitForTimeout(delay);
    await page.screenshot({path:path.join(report,label+'-'+name+'.png'),scale:'css'});
  };
  // Inspect rendered pixels at the helmet, independently of the labels in the locker.
  const checkHelmet=async expected=>{
    const {x,y,width,height}=await page.locator('#game').boundingBox();
    const png=await page.screenshot({scale:'css',clip:{
      x:x+width*.11,y:y+height*.595,width:width*.17,height:height*.077
    }});
    const fraction=await page.evaluate(async ({src,expected})=>{
      const img=new Image();
      img.src=src; await img.decode();
      const canvas=document.createElement('canvas');
      canvas.width=img.width;canvas.height=img.height;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(img,0,0);
      const data=ctx.getImageData(0,0,img.width,img.height).data;
      let count=0;
      for(let i=0;i<data.length;i+=4){
        const r=data[i],g=data[i+1],b=data[i+2];
        if(expected==='red' ? r>b+45&&r>g+50 : b>r+45&&b>g+40)count++;
      }
      return count/(img.width*img.height);
    },{src:'data:image/png;base64,'+png.toString('base64'),expected});
    log('helmet',expected,Math.round(fraction*100)+'%');
    assert(fraction>.28,'Expected '+expected+' headgear on the field');
  };
  const scoreboard=async()=>page.evaluate(()=>[
    document.querySelector('#sb').innerText,
    ...Array.from(document.querySelectorAll('#cnt i,#bases i'),el=>el.className),
  ]);
  const seen=new Set();
  const recordQuiz=q=>{
    if(seen.size===answers.size)seen.clear();
    assert(!seen.has(q),'A match quiz was repeated after a reload');
    seen.add(q);
  };
  const answer=async (question,options,ok)=>{
    const q=await text(question), right=answers.get(q);
    assert(right, 'Unknown quiz '+q);
    const opts=page.locator(options), labels=await opts.allTextContents();
    assert.equal(labels.length,4);
    const pos=labels.findIndex(t=>ok?t===right:t!==right);
    assert(pos>=0);
    await click(opts.nth(pos));
    return q;
  };
  let hits=0, misses=0, defense=0, chances=0, pinch=0;
  let gameQuizzes=0, gameCorrect=0, firstWrong, timeoutQ, resumed=false;
  async function match(round, trial=false, fail=false) {
    let expectQuiz=false, quizCount=0, solved=0, count=0;
    const part=trial?'try'+round:'league'+round;
    log(part,'started');
    await click('#btnGo');
    while(++count<360){
      await page.locator(waitForAction).first().waitFor();
      const state=await page.evaluate(()=>{
        if(document.querySelector('#result.show'))return 'result';
        if(document.querySelector('#quiz.show .opt:enabled'))return 'quiz';
        if(document.querySelector('#ctrl.show'))return 'pitch';
        if(document.querySelector('#swingBtn.show'))return 'swing';
        if(document.querySelector('#mode.def'))return 'defense';
        return 'zone';
      });
      assert.equal(state==='quiz',expectQuiz,'Quiz must open only for a matching tile');
      expectQuiz=false;
      if(state==='result'){
        log(part,'finished',await text('#rsTitle'),await text('#rsScore'),await text('#earnedXP'));
        await snap(part+'-result');
        assert.equal(await text('#earnedDetails'),(trial?'':'경기 완료 +10점 · ')+'정답 '+solved+'개 +'+(5*solved)+'점');
        if(trial) assert.equal((await text('#rsTitle')).includes('합격'),solved===2);
        return solved;
      }
      if(state==='quiz'){
        quizCount++;
        const ok=!fail&&(trial||gameQuizzes>0);
        if(!trial) gameQuizzes++;
        if(!trial&&gameQuizzes===1)await snap('quiz');
        if(!trial&&mobile&&gameQuizzes===3){
          timeoutQ=await text('#qText'); recordQuiz(timeoutQ);
          log('waiting 20 seconds for genuine timeout',timeoutQ);
          await page.locator('#quiz.show').waitFor({state:'hidden',timeout:25000});
          continue;
        }
        const q=await answer('#qText','#qOpts .opt',ok); recordQuiz(q);
        if(!trial&&!ok)firstWrong=q;
        if(ok){solved++;if(!trial)gameCorrect++;}
        if(!trial&&gameQuizzes===1)await snap('missed',100);
        if(!trial&&gameCorrect===1&&ok)await snap('earned',150);
        log(part,'quiz',quizCount,q,ok);
        await page.locator('#quiz.show').waitFor({state:'hidden'});
        continue;
      }
      if(state==='pitch'||state==='swing'){
        const btn=await page.locator('#swingBtn').boundingBox();
        if(state==='pitch'){
          await page.waitForFunction(()=>{const x=parseFloat(document.querySelector('#ctrlNeedle').style.left);return x>40&&x<51});
        }else {
          chances++;await page.waitForTimeout(1210);
        }
        const x=btn.x+btn.width/2,y=btn.y+btn.height/2;
        if(mobile)await page.touchscreen.tap(x,y); else await page.mouse.click(x,y);
        await page.locator('#swingBtn.show').waitFor({state:'hidden'});
        continue;
      }
      if(state==='defense'){
        assert(!trial);
        defense++;
        if(defense===1)await snap('defense');
        if(defense===3&&!resumed){
          const score=await scoreboard();
          await page.reload();
          assert.equal(await text('#btnStart'),'경기 이어하기');
          await snap('resume');
          await click('#btnStart');await click('#btnGo');
          await page.locator('#zone.on').waitFor();
          assert.deepEqual(await scoreboard(),score);
          log('defense score and count restored');
          resumed=true;
        }
        await click('.z[data-i="'+(defense%4)+'"]');
        await page.locator('#zone.on').waitFor({state:'hidden'});
        continue;
      }
      if(!trial&&pinch===0&&await page.locator('#pinchBtn.show').count()){
        await click('#pinchBtn');pinch++;
        await page.locator('#hrBanner.on').waitFor();
        await snap('home-run',460);
        continue;
      }
      if(hits+misses===0||trial&&count===1)await snap(part+'-zone');
      if(hits+misses===0)await checkHelmet('red');
      const pitch=await text('#pitchInfo');
      const pool=pitch.includes('커브')?[2,3]:pitch.includes('슬라이더')?[1,3]:[0,1];
      const picked=pool[count%2];
      await click('.z[data-i="'+picked+'"]');
      const marker=page.locator('#zone .real');
      await marker.waitFor();
      expectQuiz=Number(await marker.getAttribute('data-i'))===picked;
      if(expectQuiz)hits++;else misses++;
    }
    throw Error('Exceeded 360 actions without finishing '+part);
  }
  try{
    await page.goto(url);await snap('home');
    assert.equal(await text('#stageName'),'학생 선수');
    await click('#btnLocker');
    assert.equal(await page.locator('[data-kit="college"]').isDisabled(),true);
    await click('#btnLockerBack');
    let games=0;
    do{
      await click('#btnStart');
      await snap('intro');
      await match(++games);
      if(await text('#btnNext')==='대학 선발전 도전')break;
      await click('#btnHome');
    }while(games<3);
    assert(gameCorrect>0&&firstWrong&&hits>0&&misses>0&&defense>0&&resumed);
    assert.equal(await text('#btnNext'),'대학 선발전 도전');
    await click('#btnRetry');
    assert.equal(await text('#reviewQuestion'),firstWrong);
    await snap('review');
    await answer('#reviewQuestion','#reviewOpts .opt',false);
    assert.equal(await text('#btnReviewNext'),'한 번 더 풀기');
    await snap('review-wrong');
    await click('#btnReviewNext');
    assert.equal(await text('#reviewQuestion'),firstWrong);
    await answer('#reviewQuestion','#reviewOpts .opt',true);
    assert.match(await text('#reviewFeedback'),/선구안 \+1.*3\.2초/);
    await snap('review-correct');
    if(!mobile){
      await click('#btnReviewNext');
      assert.match(await text('#rsEye'),/선구안 1/);
      assert.equal(await page.locator('#btnRetry').isVisible(),false);
    }
    await page.reload();
    assert.equal(await text('#eyeValue'),'1');
    assert.equal(await text('#reviewCount'),timeoutQ?'1':'0');
    assert.equal(await text('#xpValue'),(games*10+gameCorrect*5)+'점');
    if(timeoutQ){
      await click('#btnReview');
      assert.equal(await text('#reviewQuestion'),timeoutQ);
      await answer('#reviewQuestion','#reviewOpts .opt',true);
      await click('#btnReviewNext');
      assert.equal(await text('#eyeValue'),'2');
    }
    log('review and reload passed',await text('#eyeEffect'),await text('#xpValue'));
    await snap('selection-ready');
    await click('#btnStart');
    await snap('tryout');
    let passed=false;
    for(let attempt=1;attempt<=12;attempt++){
      const solved=await match(attempt,true,mobile&&attempt===1);
      if(solved>=2){passed=true;break;}
      assert.equal(await text('#btnNext'),'선발전 다시 도전');
      await click('#btnNext');
    }
    assert(passed);
    await click('#btnNext');
    assert.equal(await page.locator('[data-kit="college"]').getAttribute('aria-pressed'),'true');
    await snap('wear');
    assert.equal(await page.locator('#locker .card').evaluate(e=>e.scrollHeight-e.clientHeight),0);
    if(mobile){
      await page.reload();
      assert.equal(await text('#stageName'),'대학 선수');
      assert.equal(await text('#eyeValue'),timeoutQ?'2':'1');
      assert.match(await text('#goalText'),/하늘대 유니폼/);
      await snap('college');
      await click('#btnLocker');
      await click('[data-kit="student"]');
      assert.equal(await page.locator('[data-kit="student"]').getAttribute('aria-pressed'),'true');
      await click('[data-kit="college"]');
      await click('#btnLockerBack');
      await click('#btnStart');
    }else await click('#btnWearNext');
    assert.match(await text('#inPlayer'),/대학 선수 · 하늘대 유니폼/);
    await click('#btnGo');
    await page.locator('#zone.on').waitFor();
    await snap('next-game');
    assert.equal(await text('#myTeam'),'하늘대');
    assert.match(await text('#oppName'),/대$/);
    assert.match(await text('#pitchInfo'),new RegExp(await text('#eyeEffect')));
    await checkHelmet('blue');
    await page.reload();
    assert.equal(await text('#btnStart'),'경기 이어하기');
    assert.equal(await text('#stageName'),'대학 선수');
    await click('#btnStart');await click('#btnGo');
    await page.locator('#zone.on').waitFor();
    await snap('college-reload');
    await checkHelmet('blue');
    assert.deepEqual(info.errors,[]);
    log('PASS',{games,gameCorrect,gameQuizzes,hits,misses,defense,chances,pinch});
    info.success=true;
  } catch(error) {
    log('FAIL',error.stack);
    await snap('failure',0).catch(()=>{});
    throw error;
  } finally {
    fs.writeFileSync(path.join(report,label+'.json'),JSON.stringify(info,null,2));
    await context.close();
  }
}
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
  console.log('Chromium',browser.version(),url,report);
  try {
    const all=await Promise.allSettled([play(browser,false),play(browser,true)]);
    if(all.some(x=>x.status==='rejected'))process.exitCode=1;
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
