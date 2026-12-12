const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const read = name => readFileSync(join(__dirname,'..',name),'utf8');
const Career = runInNewContext(read('career.js')+'\nCareer');
const questions = runInNewContext(read('index.html').match(/const QUESTIONS = (\[[\s\S]*?\n\]);/)[1]);
const ids = questions.map(Career.questionId);
const correct = q => q.o[q.a];

function memory() {
  const db = new Map();
  return {getItem:key=>db.get(key)??null, setItem:(key,value)=>db.set(key,value)};
}
function load(storage = memory(), bank = questions) {
  return Career.create(bank,4,()=>storage);
}
function game(correct=1,missed=[],tryout=false) {
  return {round:0,tryout,inning:1,half:'top',outs:0,b:0,s:0,me:0,opp:1,bases:[0,0,0],
    gauge:0,pinchUsed:false,endInning:false,over:false,missed,
    st:{hits:0,hr:0,qOk:correct,qAll:correct+missed.length,k:0}};
}

test('the original 64 questions each identify one review item',()=>{
  assert.equal(questions.length,64);
  assert.equal(new Set(ids).size,64);
  for(const q of questions){
    assert.equal(new Set(q.o).size,4);
    assert.ok(correct(q));
  }
});

test('a completed loss counts, one correct quiz makes 15, a perfect game needs no mistakes',()=>{
  const career=load();
  assert.equal(career.player.stage,'student');
  assert.equal(career.eligible(),false);
  assert.equal(career.equip('college'),false);
  assert.equal(career.equip('major'),false);
  const result=career.finish(game(1));
  assert.equal(result.completeXP,10);
  assert.equal(result.quizXP,5);
  assert.equal(career.player.xp,15);
  assert.equal(career.player.games,1);
  assert.equal(career.eligible(),true);
  assert.equal(career.player.pending.length,0);
  assert.equal(career.player.round,0);
  assert.equal(career.equip('college'),false);
});

test('zero answers still earns completion experience and league advancement follows the score',()=>{
  const db=memory();
  const career=load(db);
  career.finish({...game(0),me:4});
  assert.equal(career.eligible(),false);
  assert.equal(career.player.xp,10);
  assert.equal(load(db).player.round,1);
  for(let round=1;round<4;round++)career.finish({...game(0),round,me:4});
  assert.equal(load(db).player.round,0);
  assert.equal(career.eligible(),true);
});

test('repeat misses stay unique, wrong reviews earn nothing, solved items pay once even on reload',()=>{
  const db=memory();
  const a=load(db);
  a.finish(game(1,[ids[0],ids[1],ids[0]]));
  const b=load(db,[...questions].reverse());
  assert.equal(b.player.pending.length,2);
  assert.equal(b.question(ids[0]).q,questions[0].q);
  assert.equal(b.review(ids[0],'wrong'),false);
  assert.equal(b.player.eye,0);
  assert.equal(b.review(ids[0],correct(questions[0])),true);
  assert.equal(b.review(ids[0],correct(questions[0])),false);
  const c=load(db);
  assert.equal(c.player.eye,1);
  assert.equal(c.eyeBonus(),0.2);
  assert.equal(c.player.pending.length,1);
  assert.equal(c.player.xp,15);
  assert.equal(c.player.pending[0],ids[1]);
  assert.equal(load(db,questions.slice(2)).player.pending.length,0);
});

test('review time is capped while the player can continue to learn',()=>{
  const career=load();
  career.finish(game(1,ids.slice(0,8)));
  for(let i=0;i<8;i++)career.review(ids[i],correct(questions[i]));
  assert.equal(career.player.eye,8);
  assert.equal(career.eyeBonus(),1);
  assert.equal(career.player.pending.length,0);
});

test('tryouts require eligibility, a failed attempt can be retried, promotion unlocks the kit',()=>{
  const db=memory();
  const career=load(db);
  assert.equal(load().finish(game(2,[],true)).passed,false);
  career.finish({...game(),me:2});
  assert.equal(career.finish(game(1,[ids[3]],true)).passed,false);
  assert.equal(career.player.games,1);
  assert.equal(career.player.xp,20);
  assert.equal(career.equip('college'),false);
  assert.equal(career.finish(game(2,[],true)).passed,true);
  assert.equal(career.player.round,1);
  assert.equal(career.player.stage,'college');
  assert.equal(career.player.xp,30);
  assert.equal(career.eligible(),false);
  assert.equal(career.player.kit,'student');
  assert.equal(load(db).equip('college'),true);
  const next=load(db);
  assert.equal(next.player.kit,'college');
  assert.equal(next.player.pending[0],ids[3]);
  assert.equal(next.equip('student'),true);
  assert.equal(load(db).player.stage,'college');
});

test('a saved pitch restores counts, stats, bases and missed questions without granting rewards',()=>{
  const db=memory(),career=load(db);
  const before={...game(2,[ids[1]]),inning:2,half:'bot',b:2,s:1,outs:2,bases:[1,0,1],pinchUsed:true};
  career.player.deck=ids.slice(2);
  career.save(before);
  const next=load(db);
  assert.equal(JSON.stringify(next.game),JSON.stringify(before));
  assert.equal(next.player.xp,0);
  assert.equal(next.player.deck.length,ids.length-2);
  assert.equal(next.player.deck[0],ids[2]);
  assert.equal(next.player.pending.length,0);
  next.finish(next.game);
  assert.equal(load(db).game,null);
  assert.equal(load(db).player.xp,20);
  assert.equal(load(db).player.pending[0],ids[1]);
});

test('corrupt or unavailable storage does not block play or unlock another kit',()=>{
  const db=memory();
  db.setItem(Career.key,'invalid');
  assert.equal(load(db).saved,false);
  db.setItem(Career.key,JSON.stringify({xp:-2,stage:'major',kit:'college',game:{...game(),outs:3},pending:['?']}));
  const career=load(db);
  assert.equal(career.game,null);
  assert.equal(career.player.xp,0);
  assert.equal(career.player.kit,'student');
  assert.equal(career.player.pending.length,0);
  const local=Career.create(questions,4,()=>{throw Error('storage blocked')});
  local.finish(game());
  assert.equal(local.saved,false);
  assert.equal(local.eligible(),true);
});
