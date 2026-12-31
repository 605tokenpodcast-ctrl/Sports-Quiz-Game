// Fixes from the 3,000-game audit: eight choices for every draft round, level-5 NFL clues,
// distinct Classic facts, typed titles, strict aliases, Expert AI balance, category naming
// and board headers that wrap between words.
// Usage: npm run test:audit-fixes
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const store: Record<string, string> = {};
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => (store[k] = v),
  removeItem: (k: string) => delete store[k],
};
const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
(globalThis as any).fetch = async (url: string) => ({ok: true, json: async () => JSON.parse(read('public/' + url))});

const T = await import('../triviaData');
const E = await import('../triviaEngine');
const J = await import('../judging');
const R = await import('../game/rules');
const H = await import('../utils/questionHistory');

const load = async (topic: 'NFL' | 'POP' | 'CLASSIC') => {
  assert.ok(await T.loadTopicBank(topic));
  T.setActiveTopic(topic);
};
const ok = (s: string) => console.log('ok   ' + s);
const nfl = JSON.parse(read('public/questions/nfl.json'));
const raw = (id: string): any => nfl.categories.find((c: any) => c.id === id);

// 1. Draft Steals -----------------------------------------------------------------------
await load('NFL');
{
  const steals = raw('nfl_draft_steals');
  const rounds = steals.entries.filter((e: any) => /^Round [0-9]+$/.test(e.answer));
  assert.ok(rounds.length > 0);
  for (const e of rounds) {
    const all = [e.answer, ...e.distractors];
    assert.equal(new Set(all).size, 8, e.clue + ': ' + all.join(', '));
    assert.ok(all.every((x: string) => /^Round [0-9]+$/.test(x) || x === 'He went undrafted'), e.clue);
    // The draft has had seven rounds since 1994, so "Round 8" gives itself away.
    if (+e.clue.match(/\b(?:19|20)\d\d\b/)[0] >= 1994) assert.ok(!all.some((x: string) => /^Round (?:[89]|1\d)$/.test(x)), e.clue);
  }
  const cat = T.getActiveCategories().find((c: any) => c.id === 'nfl_draft_steals')!;
  for (const q of cat.clues) {
    const options = T.buildQuestionOptions(q, 'HARD');
    assert.equal(new Set(options).size, 8, q.clue + ': ' + options.join(', '));
    assert.ok(options.includes(q.correctAnswer), q.clue);
  }
  ok('every Draft Steals clue shows eight different choices');
}

const live = new Set<string>(Object.values(T.CURRENT_CATEGORY_IDS));

// 2. Difficulty -----------------------------------------------------------------------
{
  const targets = [
    'nfl_conference_title', 'nfl_head_coaches', 'nfl_stadiums', 'nfl_stars_now', 'nfl_colleges_classic',
    'nfl_drafted_by_1990s', 'nfl_drafted_by_2000s', 'nfl_drafted_by_2010s', 'nfl_drafted_by_2020s',
    'nfl_colleges_modern', 'nfl_division_champs', 'nfl_who_am_i', 'nfl_fantasy_studs', 'nfl_frozen_tundra',
  ];
  for (const id of targets) {
    const c = raw(id);
    if (!c) {
      assert.ok(['nfl_head_coaches', 'nfl_stadiums', 'nfl_stars_now'].includes(id), id + ' is missing');
      continue;
    }
    const hard = c.entries.filter((e: any) => e.difficulty === 5).length;
    assert.ok(hard >= 5, c.title + ' has only ' + hard + ' level-5 clues');
  }
  let bottom = 0, level5 = 0;
  H.resetHistory();
  for (let g = 0; g < 20; g++) {
    const s = T.createFullGameSession('MEDIUM', 'FULL');
    for (const c of [...s.round1Board, ...s.round2Board]) {
      // This week's news has whatever levels the week gave it: after Week 1, hardly a hard one.
      if (!live.has(c.id)) {
        bottom++;
        if (c.clues[c.clues.length - 1].difficulty === 5) level5++;
      }
      for (let i = 1; i < c.clues.length; i++) assert.ok(c.clues[i].difficulty >= c.clues[i - 1].difficulty, c.title);
    }
  }
  assert.ok(level5 / bottom >= 0.95, level5 + ' of ' + bottom + ' bottom-row clues are level 5');
  ok('NFL categories have level-5 clues and the bottom row deals them');
}


{
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  H.resetHistory();
  let total = 0, hard = 0;
  try {
    for (let g = 0; g < 80; g++) {
      const s = T.createFullGameSession('MEDIUM', g % 2 ? 'SHORT' : 'FULL');
      const board = [...s.round1Board, ...s.round2Board];
      const all = [...board.flatMap((c: any) => c.clues), s.finalClue];
      for (const c of board) {
        const upper = c.clues.slice(0, -1);
        const bottom = c.clues[c.clues.length - 1];
        if (!live.has(c.id)) total++;
        if (bottom.difficulty === 5) { if (!live.has(c.id)) hard++; continue; }
        const taken = new Set<string>();
        for (const q of all) if (q !== bottom) E.markClueUsed(q, taken);
        const original = T.getActiveCategories().find((x: any) => x.id === c.id)!;
        const harder = original.clues.find((q: any) => {
          if (q.difficulty <= bottom.difficulty || E.isRecentlySeen(q.id) || (E.isAnswerResting(q) && !E.isAnswerResting(bottom)) || all.some((x: any) => x.id === q.id) || E.clueOverlaps(q, taken)) return false;
          const alone = new Set<string>();
          E.markClueUsed(q, alone);
          return !upper.some((x: any) => E.clueOverlaps(x, alone));
        });
        assert.ok(!harder, c.title + ': bottom level ' + bottom.difficulty + ', but a fresh level ' + harder?.difficulty + ' clue was available');
      }
      T.markQuestionsSeen(all.map((q: any) => q.id));
      T.rememberGameColumns(board.map((c: any) => c.id));
      now += 2 * 86400000;
    }
  } finally {
    Date.now = realNow;
    H.resetHistory();
  }
  assert.ok(hard / total >= 0.85, hard + ' of ' + total + ' bottom-row clues are level 5 after repeated games');
  ok('NFL bottom row uses the hardest available clue across repeated games');
}

// 7. Weekly category name ---------------------------------------------------------------
{
  assert.equal(T.CURRENT_CATEGORY_IDS.ROUND_1, 'nfl_this_week');
  assert.ok(read('scripts/build-nfl-questions.ts').includes("category('this_week', 'Lately in the NFL'"));
  const c = raw('nfl_this_week');
  if (c) {
    assert.equal(c.title, 'Lately in the NFL');
    H.rememberColumns([c.id]);
    assert.ok(H.recentGameColumns('NFL')[0].has('nfl_this_week'));
  }
  assert.ok(!nfl.categories.some((x: any) => x.title === 'This Week in the NFL'));
  ok('Lately in the NFL keeps the weekly category id and its history');
}

// 3. Classic repeated facts -------------------------------------------------------------
const compiled = async (topic: 'POP' | 'CLASSIC') => {
  await load(topic);
  return [
    ...T.getActiveCategories().flatMap((c: any) => c.clues.map((q: any) => ({...q, cat: c.title}))),
    ...T.getBankFinals().map((q: any) => ({...q, cat: 'FINAL'})),
  ] as any[];
};
{
  const classic = await compiled('CLASSIC');
  const count = (re: RegExp) => classic.filter((q) => re.test(q.clue + ' ' + q.correctAnswer)).length;
  const checks: [string, RegExp][] = [
    ['Panic', /goat-legged|word for sudden (fear|fright)/i],
    ['owls', /(?=.*parliament)(?=.*(?:owl|night birds))/is],
    ['petrichor', /Australian scientists|scientists in Australia/i],
    ['silver lining', /every (dark )?cloud/i],
    ['hot air balloon', /sheep, a duck and a rooster|duck and a rooster|sheep.*rooster/i],
  ];
  for (const [name, re] of checks) assert.ok(count(re) <= 1, name + ' is still asked ' + count(re) + ' times');
  const replacing: [string, string][] = [
    ['Myths in the Dictionary', 'Muse'],
    ['A Murder of Crows', 'Hyenas'],
    ["There's a Word for That", 'Petrichor'],
    ['Phrases in Color', 'Silver lining'],
    ['Getting From A to B', 'Hot air balloon'],
  ];
  for (const [cat, answer] of replacing) {
    const q = classic.find((x) => x.cat === cat && x.correctAnswer === answer);
    assert.ok(q, cat + ' should contain ' + answer);
    assert.ok(T.checkTypedAnswer(answer, q), answer);
  }
  ok('the five repeated Classic facts are each asked only once');

  // 4. Typed grading --------------------------------------------------------------------
  const clue = (correctAnswer: string, kind: string = 'other', sport = 'CLASSIC'): any => ({
    ...classic[0], id: 'test-' + correctAnswer, clue: 'Test clue', correctAnswer, aliases: [], distractors: [], kind, sport,
  });
  const bankOr = (answer: string) => classic.find((q) => q.correctAnswer === answer) ?? clue(answer);
  const solitude = bankOr('One Hundred Years of Solitude');
  const twelve = bankOr('Twelve plus one');
  for (const [q, input] of [
    [solitude, 'One Hudnred Years of Solitude'],
    [solitude, 'one hundred years of solitude'],
    [solitude, '100 Years of Solitude'],
    [twelve, 'Twleve plus one'],
    [clue("Ocean's Eleven"), 'Oceans Elven'],
    [clue('Seventh Heaven'), 'Sevneth Heaven'],
  ] as [any, string][]) assert.equal(J.checkTypedAnswer(input, q), true, input + ' should count for ' + q.correctAnswer);
  for (const [q, input] of [
    [solitude, 'One Thousand Years of Solitude'],
    [solitude, 'One Hudnrd Years of Solitude'],
    [solitude, '200 Years of Solitude'],
    [twelve, 'Twenty plus one'],
    [twelve, 'Twleve plus two'],
    [clue('The Fifth Element'), 'The First Element'],
    [clue('The Twenty-One Pilots'), 'The Twenty-One Pilots'],
  ] as [any, string][]) {
    if (input === q.correctAnswer) continue;
    assert.equal(J.checkTypedAnswer(input, q), false, input + ' should not count for ' + q.correctAnswer);
  }
  for (const [answer, kind, inputs] of [
    ['Round 7', 'other', ['Round eight', 'Round eigth', 'Round seven', 'Round sevn']],
    ['Round seven', 'other', ['Round sevn', 'Round six']],
    ['Seven', 'other', ['Sevn']],
    ['seven', 'number', ['sevn']],
    ['23-16', 'score', ['23-61', 'twenty-three to sixten']],
    ['seven points', 'other', ['sevn points']],
    ['seven years', 'other', ['sevn years']],
    ['Super Bowl seven', 'other', ['Super Bowl sevn']],
  ] as [string, string, string[]][]) {
    for (const sport of ['NFL', 'CLASSIC']) for (const input of inputs) {
      const want = input === 'Round seven';
      assert.equal(J.checkTypedAnswer(input, clue(answer, kind, sport)), want, input + ' for ' + answer + ' (' + sport + ')');
    }
  }
  const rival = {...clue('Seven Wonders'), distractors: ['Sevan Wonders']};
  assert.equal(J.checkTypedAnswer('Sevan Wonders', rival), false);
  ok('titles forgive one slip in a number word; rounds, scores and quantities stay exact');
}

// 5. Aliases ----------------------------------------------------------------------------
{
  const pop = await compiled('POP');
  const test = (answer: string, input: string, want: boolean) => {
    const found = pop.filter((q) => q.correctAnswer === answer);
    assert.ok(found.length, answer);
    for (const q of found) assert.equal(T.checkTypedAnswer(input, q), want, input + ' for ' + answer);
  };
  test('Artemis II', 'artemis', false);
  test('Artemis II', 'What is Artemis?', false);
  test('Artemis II', 'Artemis II', true);
  test('Artemis II', 'Artemis 2', true);
  test('Short Round', 'Short', false);
  test('Short Round', 'Short Round', true);
  test('Short Round', 'Shorty', true);
  test('Short Round', 'Wan Li', true);
  ok('ambiguous short aliases no longer count');
}

// 6. Expert AI --------------------------------------------------------------------------
{
  const x = R.aiSettings('EXPERT');
  const h = R.aiSettings('HARD');
  assert.ok(x.coachSpeed < x.analystSpeed, 'Coach Dave is faster');
  assert.ok(x.analystAcc > x.coachAcc, 'Stats Riley is more accurate');
  assert.ok(x.coachSpeed < h.coachSpeed && x.analystSpeed < h.analystSpeed, 'Expert stays faster than Hard');
  for (let level = 1; level <= 5; level++)
    assert.ok(R.aiCorrectChance(x.analystAcc, 'analyst', level) > R.aiCorrectChance(x.coachAcc, 'coach', level));
  ok('on Expert, Coach Dave is faster and Stats Riley is more accurate');
}

// 9. Clues that answered themselves ----------------------------------------------------------
{
  const words = (x: string) => x.toLowerCase().split(/[^a-z0-9]+/);
  for (const c of nfl.categories) for (const e of c.entries) {
    if (e.kind !== 'stadium' && c.id !== 'nfl_stadiums') continue;
    const team = e.clue.match(/^The (.+?) played most of their/)?.[1];
    if (team) assert.ok(!words(e.answer).includes(words(team).pop()!), `the clue names its stadium: ${e.clue} => ${e.answer}`);
  }
  for (const q of await compiled('CLASSIC')) {
    // "Vexillology", in a clue about "vexillologists".
    const field = q.correctAnswer.toLowerCase().match(/^([a-z]{4,}olog)y$/)?.[1];
    if (field) assert.ok(!q.clue.toLowerCase().includes(field), `the clue says its answer: ${q.clue} => ${q.correctAnswer}`);
  }
  assert.ok(!/Taysom Kyler|Kurt Waner|Justin Herbery/.test(read('public/questions/nfl.json')), 'a mistyped name from the source data');
  ok('stadium and -ology clues do not name their answers, and no quarterback name is garbled');
}

// 8. Phone board headers ----------------------------------------------------------------
{
  const stage = read('host/Stage.tsx');
  const header = read('host/BoardHeader.tsx');
  const css = read('index.css');
  assert.match(stage, /<BoardHeader shortBoard=[{]shortBoard[}]/);
  assert.match(header, /measureText/);
  assert.match(header, /ResizeObserver/);
  assert.match(css, /[.]board-category-title [{][^}]*overflow-wrap: normal;[^}]*word-break: normal;[^}]*hyphens: manual;/s);
  assert.doesNotMatch(header.slice(header.indexOf('<span')), /break-words|break-all|hyphens-auto/);
  ok('board headers fit long words instead of breaking them (browser check: npm run test:board-headers)');
}
