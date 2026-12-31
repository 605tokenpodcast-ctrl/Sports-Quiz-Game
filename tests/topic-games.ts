// Plays the Pop Culture and Classic modes through, game after game, on the real banks and the real
// engine: every category, clue and Final a group has had is thrown away, so no game brings
// anything back until the whole bank is used up. Also: boards keep their shape and their
// levels, nothing gives another clue away, and the modes don't touch each other's history.
// Usage: npx tsx tests/topic-games.ts      (fixed seed; SIM_SEED=7 tries another)
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

let seed = Number(process.env.SIM_SEED ?? 20261227) >>> 0;
Math.random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const DAY = 86400000;
let NOW = new Date(2026, 11, 27, 20).getTime();
Date.now = () => NOW;
const store: Record<string, string> = {};
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => (store[k] = String(v)),
  removeItem: (k: string) => delete store[k],
};
(globalThis as any).fetch = async (url: string) => ({ok: true, json: async () => JSON.parse(readFileSync(new URL(`../public/${url}`, import.meta.url), 'utf8'))});

const T = await import('../triviaData');
const {keepAnswersOutOfChoices} = await import('../triviaEngine');
const H = await import('../utils/questionHistory');
const {topicOfId, TOPICS} = await import('../game/topics');
type Length = 'FULL' | 'SHORT';
const check = (name: string, fn: () => void) => {
  fn();
  console.log(`ok   ${name}`);
};

/** Deals a game, checks it, and opens this share of its tiles (all of them by default). */
function play(length: Length, opened = 1) {
  const s = T.dealWith(null, () => T.createFullGameSession('MEDIUM', length));
  const layout = T.BOARD_LAYOUTS[length];
  const people = new Set<string>();
  const answers = new Set<string>();
  for (const [round, board] of [s.round1Board, s.round2Board].entries()) {
    assert.equal(board.length, layout.categories, `round ${round + 1} has ${board.length} categories`);
    assert.equal(new Set(board.map((c) => T.categoryFamily(c.id))).size, board.length, 'two categories of one family on a board');
    for (const cat of board) {
      assert.equal(cat.clues.length, layout.difficulties.length);
      cat.clues.forEach((q, row) => assert.ok(Math.abs(q.difficulty - layout.difficulties[row]) <= 1, `${cat.title}: a level ${q.difficulty} clue on row ${row + 1}`));
    }
  }
  const clues = [...s.round1Board, ...s.round2Board].flatMap((c) => c.clues);
  for (const q of [...clues, s.finalClue]) {
    const answer = T.normalizeAnswer(q.correctAnswer);
    assert.ok(!answers.has(answer), `${q.correctAnswer} is an answer twice in a game`);
    answers.add(answer);
    for (const who of q.people ?? []) {
      assert.ok(!people.has(who), `two clues of a game are about ${who}`);
      people.add(who);
    }
    assert.equal(q.sport, T.getActiveTopic());
  }
  for (const q of [...clues, s.finalClue]) for (const m of q.mentions ?? []) assert.ok(!answers.has(m), `"${q.clue}" names another answer of the game (${m})`);
  const shown = clues.filter((_, i) => i < clues.length * opened);
  T.markQuestionsSeen([...shown.map((q) => q.id), s.finalClue.id]);
  T.rememberGameColumns([...s.round1Board, ...s.round2Board].map((c) => c.id));
  NOW += 3 * DAY;
  return {categories: [...s.round1Board, ...s.round2Board].map((c) => c.id), shown: shown.map((q) => q.id), final: s.finalClue.id};
}

for (const topic of ['POP', 'CLASSIC'] as const) {
  H.resetHistory();
  T.setActiveTopic(topic);
  assert.ok(await T.loadTopicBank(topic));
  const hwTotal = T.getActiveCategories().length;
  for (const length of ['FULL', 'SHORT'] as const) {
    check(`${TOPICS[topic].label}: no ${length.toLowerCase()} game brings back a hand-written category, a clue or a Final`, () => {
      H.resetHistory();
      const hadHw = new Set<string>();
      const hadClues = new Set<string>();
      const finals = new Set<string>();
      for (let game = 1; game <= 45; game++) {
        const g = play(length);
        for (const id of g.categories) {
          if (id.startsWith('popg_') || id.startsWith('classicg_')) continue;
          assert.ok(!hadHw.has(id), `hand-written category ${id} repeated in game ${game}`);
          hadHw.add(id);
        }
        for (const qid of g.shown) {
          assert.ok(!hadClues.has(qid), `clue ${qid} repeated in game ${game}`);
          hadClues.add(qid);
        }
        assert.ok(!finals.has(g.final), `the Final ${g.final} came back in game ${game}`);
        finals.add(g.final);
        assert.equal(T.getUnusedCategoryCount(), hwTotal - hadHw.size);
      }
    });
  }

  check(`${TOPICS[topic].label}: one opened clue uses up its whole category, for good and on every device`, () => {
    H.resetHistory();
    const cat = T.getActiveCategories()[17];
    T.markQuestionsSeen([cat.clues[2].id]);
    const shared = JSON.parse(JSON.stringify(H.exportHistory()));
    H.resetHistory();
    assert.equal(T.getUnusedCategoryCount(), hwTotal);
    H.mergeHistory(shared);
    assert.equal(T.getUnusedCategoryCount(), hwTotal - 1);
    NOW += 500 * DAY; // over a year later, and from a device that has kept its history all along
    const later = JSON.parse(JSON.stringify(H.exportHistory()));
    H.resetHistory();
    H.mergeHistory(later);
    for (let i = 0; i < 8; i++) assert.ok(!play('SHORT').categories.includes(cat.id));
  });

  check(`${TOPICS[topic].label}: a category nobody opened a clue of is not wasted`, () => {
    H.resetHistory();
    const g = play('FULL', 0.5); // the game ends after Round 1
    const r1Hw = g.categories.slice(0, 6).filter((id) => !id.startsWith('popg_') && !id.startsWith('classicg_')).length;
    assert.equal(T.getUnusedCategoryCount(), hwTotal - r1Hw);
    const next = play('FULL', 0);
    const r1HwIds = new Set(g.categories.filter((id) => !id.startsWith('popg_') && !id.startsWith('classicg_')));
    assert.ok(!next.categories.some((id) => r1HwIds.has(id)), 'though it waits a game');
  });
}

check('each mode keeps its own history', () => {
  H.resetHistory();
  T.setActiveTopic('POP');
  const a = play('FULL');
  assert.equal(T.getSeenQuestionsCount(), 61);
  T.setActiveTopic('CLASSIC');
  assert.equal(T.getSeenQuestionsCount(), 0);
  const b = play('FULL');
  assert.ok(b.shown.every((id) => topicOfId(id) === 'CLASSIC') && a.shown.every((id) => topicOfId(id) === 'POP'));
  assert.equal(H.recentGameColumns('POP').length, 1);
  assert.equal(H.recentGameColumns('CLASSIC').length, 1);
  assert.equal(H.recentGameColumns('NFL').length, 0);
});

check('a wrong choice made up for a board is never another name for the answer', () => {
  for (const topic of ['POP', 'CLASSIC'] as const) {
    T.setActiveTopic(topic);
    // Every category as it is on a board, where a wrong choice that is another tile's answer gets replaced.
    for (const cat of T.getActiveCategories()) {
      for (const q of keepAnswersOutOfChoices([cat])[0].clues) {
        assert.deepEqual(T.wrongChoicesThatAreRight(q), [], `${q.correctAnswer}: ${q.distractors.join(', ')}`);
        assert.equal(T.buildQuestionOptions(q, 'HARD').length, 8, q.correctAnswer);
      }
    }
  }
});

check('a title with a number in it needs more than the number, and its other names count', () => {
  const judge = (topic: 'POP' | 'CLASSIC', answer: string, reply: string) => {
    T.setActiveTopic(topic);
    const q = T.getActiveCategories().flatMap((c) => c.clues).find((x) => x.correctAnswer === answer);
    assert.ok(q, answer);
    return T.checkTypedAnswer(reply, q);
  };
  const cases = [
    {topic: 'POP', answer: 'One Direction', right: ['one direction', '1 direction', '1D', 'one directon'], wrong: ['one', '1', 'two directions', 'direction']},
    {topic: 'CLASSIC', answer: '1984', right: ['1984', 'nineteen eighty four'], wrong: ['1985', 'eighty four']},
  ] as const;
  for (const c of cases) {
    for (const reply of c.right) assert.ok(judge(c.topic, c.answer, reply), `${c.answer} <- ${reply}`);
    for (const reply of c.wrong) assert.ok(!judge(c.topic, c.answer, reply), `${c.answer} <- ${reply}`);
  }
});

check('switching back to a mode takes no new compiling', () => {
  T.setActiveTopic('POP');
  const before = T.getActiveCategories();
  T.setActiveTopic('CLASSIC');
  assert.ok(T.getActiveCategories().every((c) => c.id.startsWith('classic_')));
  T.setActiveTopic('POP');
  assert.equal(T.getActiveCategories()[0], before[0]);
});

T.setActiveTopic('NFL');
const [one, two] = [T.loadTopicBank('NFL'), T.loadTopicBank('NFL')];
assert.ok((await one) && (await one) === (await two));
check('football is dealt as before, whatever the other modes had', () => {
  assert.equal(T.getSeenQuestionsCount(), 0);
  const g = T.dealWith(null, () => T.createFullGameSession('MEDIUM', 'FULL'));
  const all = [...g.round1Board, ...g.round2Board];
  assert.ok(all.every((c) => c.id.startsWith('nfl_')) && g.finalClue.sport === 'NFL');
  assert.equal(T.getUnusedCategoryCount(), T.getTotalCategoryCount());
});

check('an episode code deals the same boards on any device, whatever its group has had', () => {
  T.setActiveTopic('POP');
  const deal = () => {
    let n = 7;
    const s = T.dealWith(() => (n = (n * 16807) % 2147483647) / 2147483647, () => T.createFullGameSession('MEDIUM', 'FULL'));
    return JSON.stringify([s.round1Board, s.round2Board, s.finalClue].flat().map((x) => x.id));
  };
  H.resetHistory();
  const first = deal();
  play('FULL');
  assert.equal(deal(), first);
});
console.log('topic games ok');
