// 선수 기록과 보상 규칙. 야구 경기의 승패·확률 계산과 분리한다.
const Career = (() => {
  'use strict';

  const key = 'quiz-baseball:road-to-major:v1';
  const rules = {
    gameXP: 10, answerXP: 5, qualifyingXP: 15, tryoutGoal: 2,
    eyeSeconds: 0.2, maxEyeBonus: 1
  };
  const stages = {
    student: { name: '학생 선수', next: 'college', kit: 'student' },
    college: { name: '대학 선수', next: 'pro', kit: 'college' },
    pro: { name: '국내 프로', next: 'major' },
    major: { name: '메이저리그' }
  };
  const kits = {
    student: { name: '학생 유니폼', color: '#cd263b' },
    college: { name: '하늘대 유니폼', color: '#1953d4' }
  };
  const questionId = q => q.s + '|' + q.q;
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;

  function create(questions, roundCount, getStorage = () => localStorage) {
    const bank = new Map(questions.map(q => [questionId(q), q]));
    const known = ids => Array.isArray(ids) ? [...new Set(ids.filter(id => bank.has(id)))] : [];
    let storage, data = {}, saved = false;
    try {
      storage = getStorage();
      data = JSON.parse(storage.getItem(key)) || {};
      saved = true;
    } catch {
      // 비공개 모드나 손상된 기록 때문에 경기 자체가 막히지 않도록 한다.
    }
    const stage = data.stage === 'college' ? 'college' : 'student';
    const player = {
      stage, games: count(data.games), xp: count(data.xp), eye: count(data.eye),
      round: count(data.round) < roundCount ? count(data.round) : 0,
      kit: stage === 'college' && data.kit === 'college' ? 'college' : 'student',
      pending: known(data.pending), deck: known(data.deck)
    };
    const eligible = () => player.stage === 'student' && player.games > 0 &&
      player.xp >= rules.qualifyingXP;
    const eyeBonus = () => Math.min(player.eye * rules.eyeSeconds, rules.maxEyeBonus);
    const validCounts = a => a.every(n => count(n) === n);

    // 진행 중인 경기는 한 구가 끝난 시점만 저장한다. 타이머나 애니메이션은 되살리지 않는다.
    function restore(g) {
      if (!g || g.round !== player.round || typeof g.tryout !== 'boolean' ||
          (g.tryout && (!eligible() || g.half !== 'top' || g.inning !== 1)) ||
          !['top', 'bot'].includes(g.half) || g.over || g.endInning || !g.st ||
          !validCounts([g.inning, g.outs, g.b, g.s, g.me, g.opp, g.gauge,
            g.st.hits, g.st.hr, g.st.qOk, g.st.qAll, g.st.k]) ||
          g.inning < 1 || g.outs >= 3 || g.b >= 4 || g.s >= 3 || g.gauge > 100 ||
          g.st.qOk > g.st.qAll || (g.tryout && g.st.qOk >= rules.tryoutGoal) ||
          !Array.isArray(g.bases) || g.bases.length !== 3 || !g.bases.every(b => b === 0 || b === 1)) {
        return null;
      }
      return { ...g, missed: known(g.missed) };
    }
    let checkpoint = restore(data.game);
    function save(game = checkpoint) {
      checkpoint = game;
      try {
        storage.setItem(key, JSON.stringify({ ...player, game }));
        saved = true;
      } catch { saved = false; }
    }
    function finish(game) {
      const completeXP = game.tryout ? 0 : rules.gameXP;
      const quizXP = game.st.qOk * rules.answerXP;
      const passed = game.tryout && eligible() && game.st.qOk >= rules.tryoutGoal;
      player.xp += completeXP + quizXP;
      player.pending = known([...player.pending, ...game.missed]);
      if (!game.tryout) {
        player.games++;
        if (game.me > game.opp) player.round = (player.round + 1) % roundCount;
      }
      if (passed) player.stage = stages[player.stage].next;
      save(null);
      return { passed, completeXP, quizXP };
    }
    function review(id, answer) {
      const q = bank.get(id), index = player.pending.indexOf(id);
      if (!q || index < 0 || answer !== q.o[q.a]) return false;
      player.pending.splice(index, 1);
      player.eye++;
      save();
      return true;
    }
    function equip(kit) {
      if (kit !== 'student' && kit !== stages[player.stage].kit) return false;
      player.kit = kit;
      save();
      return true;
    }
    return {
      player, eligible, eyeBonus, save, finish, review, equip,
      question: id => bank.get(id),
      get saved() { return saved; },
      get game() { return checkpoint; }
    };
  }
  return { key, rules, stages, kits, questionId, create };
})();
