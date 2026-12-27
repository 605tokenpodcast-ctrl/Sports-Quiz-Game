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
  const total = T.getTotalCategoryCount();
  for (const length of ['FULL', 'SHORT'] as const) {
    check(`${TOPICS[topic].label}: no ${length.toLowerCase()} game brings back a category, a clue or a Final`, () => {
      H.resetHistory();
      const had = new Set<string>();
      const finals = new Set<string>();
      const perGame = T.BOARD_LAYOUTS[length].categories * 2;
      let games = 0;
      for (;;) {
        if (total - had.size < perGame) break;
        const g = play(length);
        const back = g.categories.filter((id) => had.has(id));
        if (back.length) break;
        games++;
        g.categories.forEach((id) => had.add(id));
        if (finals.size < 60) {
          assert.ok(!finals.has(g.final), `the Final ${g.final} came back in game ${games}`);
          finals.add(g.final);
        }
        assert.equal(T.getUnusedCategoryCount(), total - had.size);
      }
      console.log(`     ${games} games in a row, ${had.size} of ${total} categories, before anything had to come back`);
      assert.ok(games * perGame >= total * 0.9, `only ${games} games`);
      // Everything is used up: the game still deals full boards, from what the group had longest ago.
      for (let i = 0; i < 3; i++) play(length);
    });
  }

  check(`${TOPICS[topic].label}: one opened clue uses up its whole category, for good and on every device`, () => {
    H.resetHistory();
    const cat = T.getActiveCategories()[17];
    T.markQuestionsSeen([cat.clues[2].id]);
    const shared = JSON.parse(JSON.stringify(H.exportHistory()));
    H.resetHistory();
    assert.equal(T.getUnusedCategoryCount(), total);
    H.mergeHistory(shared);
    assert.equal(T.getUnusedCategoryCount(), total - 1);
    NOW += 500 * DAY; // over a year later, and from a device that has kept its history all along
    const later = JSON.parse(JSON.stringify(H.exportHistory()));
    H.resetHistory();
    H.mergeHistory(later);
    for (let i = 0; i < 8; i++) assert.ok(!play('SHORT').categories.includes(cat.id));
  });

  check(`${TOPICS[topic].label}: a category nobody opened a clue of is not wasted`, () => {
    H.resetHistory();
    const g = play('FULL', 0.5); // the game ends after Round 1
    assert.equal(T.getUnusedCategoryCount(), total - 6);
    const next = play('FULL', 0);
    assert.ok(!next.categories.some((id) => g.categories.includes(id)), 'though it waits a game');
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

T.setActiveTopic('NFL');
assert.ok(await T.loadTopicBank('NFL'));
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
