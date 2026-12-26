// Board variety from game to game: columns follow the calendar, the last two games' columns sit
// the next one out, a current column is never repeated, ladders rise, and people the group was just asked about wait a few weeks.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tsImport} from 'tsx/esm/api';
import {liveColumns} from './live-columns';

const store: Record<string, string> = {};
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => (store[k] = String(v)),
  removeItem: (k: string) => delete store[k],
};
const bank = JSON.parse(readFileSync(new URL('../public/questions/nfl.json', import.meta.url), 'utf8'));
(globalThis as any).fetch = async () => ({ok: true, json: async () => bank});

const T = await import('../triviaData');
const {countLadders} = await import('../triviaEngine');
const H = await import('../utils/questionHistory');
const {seededRandom} = await import('../utils/episode');
await T.loadExternalQuestionBank();

// This file is about how boards are dealt, not about luck: the same seed every run.
Math.random = seededRandom('board-variety');

type Session = ReturnType<typeof T.createFullGameSession>;
const columns = (s: Session) => [...s.round1Board, ...s.round2Board].map((c) => c.id);
const clues = (s: Session) => [...s.round1Board, ...s.round2Board].flatMap((c) => c.clues);
const CURRENT = new Set<string>(Object.values(T.CURRENT_CATEGORY_IDS));
const day = (month: number, date: number) => new Date(2026, month - 1, date);

// ---- The calendar ----------------------------------------------------------
assert.ok(T.isInSeason('nfl_thanksgiving', day(11, 26)));
assert.ok(!T.isInSeason('nfl_thanksgiving', day(7, 4)));
assert.ok(T.isInSeason('nfl_frozen_tundra', day(1, 10)), 'a window can run over New Year');
assert.ok(T.isInSeason('nfl_frozen_tundra', day(12, 20)));
assert.ok(!T.isInSeason('nfl_frozen_tundra', day(2, 20)));
assert.ok(T.isInSeason('nfl_super_bowl_details', day(2, 7)));
assert.ok(T.isInSeason('nfl_drafted_by_1990s', day(4, 24)));
console.log('ok   columns know their time of year (and a window can cross New Year)');

T.setDealDate(day(11, 26));
for (let g = 0; g < 8; g++) {
  T.resetSeenQuestions();
  assert.ok(columns(T.createFullGameSession('MEDIUM')).includes('nfl_thanksgiving'), 'Thanksgiving week game without Turkey Day');
}
console.log('ok   Thanksgiving week: every game has Turkey Day');

// The calendar lifts at most two columns a board. More in-season ones can still land there by
// luck (seven columns from four families are in season this week), so it's the average that counts.
T.setDealDate(day(2, 5));
// A column that was on either of the last two games is not lifted again, so now and then a board has
// nothing in season (more often out of season, when no current column takes a slot): one board in ten at most.
let inSeason = 0;
const nothingInSeason: string[] = [];
for (let g = 0; g < 40; g++) {
  T.resetSeenQuestions();
  const s = T.createFullGameSession('MEDIUM');
  for (const board of [s.round1Board, s.round2Board]) {
    if (!board.some((c) => T.isInSeason(c.id, day(2, 5)))) nothingInSeason.push(board.map((c) => c.id).join(','));
    inSeason += board.filter((c) => T.isInSeason(c.id, day(2, 5))).length;
  }
  assert.ok(columns(s).some((id) => id.startsWith('nfl_super_bowl')), 'Super Bowl week game without a Super Bowl column');
}
assert.ok(nothingInSeason.length <= 8, `${nothingInSeason.length} of 80 Super Bowl week boards with nothing in season, e.g. ${nothingInSeason[0]}`);
assert.ok(inSeason / 80 < 3, `the calendar took over the boards: ${inSeason / 80} columns in season on each`);
console.log(`ok   Super Bowl week: ${80 - nothingInSeason.length} of 80 boards have a column in season, every game a Super Bowl column`);

T.setDealDate(day(7, 4));
let turkeys = 0;
for (let g = 0; g < 12; g++) {
  T.resetSeenQuestions();
  if (columns(T.createFullGameSession('MEDIUM')).includes('nfl_thanksgiving')) turkeys++;
}
assert.ok(turkeys < 12, 'Turkey Day in every July game');
console.log(`ok   out of season a column takes its chances (Turkey Day in ${turkeys} of 12 July games)`);

// ---- The last game's columns sit the next one out --------------------------
T.resetSeenQuestions();
let last = T.createFullGameSession('MEDIUM');
for (let g = 0; g < 10; g++) {
  T.rememberGameColumns(columns(last));
  const next = T.createFullGameSession('MEDIUM');
  const again = columns(next).filter((id) => columns(last).includes(id) && !CURRENT.has(id));
  assert.deepEqual(again, [], `game ${g + 2} brought back ${again}`);
  assert.equal(next.round1Board.length, 6);
  assert.equal(next.round2Board.length, 6);
  last = next;
}
console.log("ok   ten games in a row: none brings back a column from the game before (besides this week's and the season's)");

// The device remembers three games, not more. A third game in a row is the last thing to happen.
T.resetSeenQuestions();
const gamesBack: string[][] = [];
for (let g = 0; g < 30; g++) {
  const s = T.createFullGameSession('MEDIUM', g % 3 ? 'FULL' : 'SHORT');
  const ids = columns(s);
  const third = ids.filter((id) => !CURRENT.has(id) && gamesBack[0]?.includes(id) && gamesBack[1]?.includes(id));
  assert.deepEqual(third, [], `game ${g + 1}: a third game in a row`);
  T.markQuestionsSeen([...clues(s).map((q) => q.id), s.finalClue.id]);
  T.rememberGameColumns(ids);
  gamesBack.unshift(ids);
  assert.deepEqual(H.recentGameColumns().map((x) => [...x]), gamesBack.slice(0, 3));
}
console.log('ok   30 games in a row: no column on three running, and the device remembers the last three games');

// The host remembers a game again as each clue opens, as the draft strikes columns, and after a reload.
{
  T.resetSeenQuestions();
  const drafted = T.createFullGameSession('MEDIUM', 'FULL', 3);
  assert.equal(drafted.round1Board.length, 9);
  assert.equal(drafted.round2Board.length, 9);
  assert.equal(new Set(columns(drafted)).size, 18, 'a drafted game deals no column twice');
  const dealt = columns(drafted);
  T.rememberGameColumns(dealt.slice(3));
  T.rememberGameColumns(dealt.slice(3, 15));
  assert.equal(H.recentGameColumns().length, 1, 'a struck column does not make it another game');
  const answers = [...H.lastGameAnswers()].sort();
  assert.ok(answers.length >= 55);
  H.rememberColumns(dealt.slice(3, 15)); // a reload: this device no longer knows the answers it dealt
  assert.deepEqual([...H.lastGameAnswers()].sort(), answers, 'a reload keeps the answers remembered before');
  assert.equal(H.recentGameColumns().length, 1);
  const after = columns(T.createFullGameSession('MEDIUM', 'FULL', 3));
  assert.equal(new Set(after).size, 18);
  console.log('ok   category draft: 18 columns, and strikes or a reload are still the same game');
}

// What an older version of the game saved (the last game alone) still counts, and junk doesn't.
store['sports_arena_last_columns_v1'] = JSON.stringify({day: H.today(), ids: ['nfl_records']});
assert.deepEqual([...H.lastGameColumns()], ['nfl_records']);
assert.equal(H.lastGameAnswers().size, 0);
for (const junk of ['{', '7', 'null', '{"games":[null,3,{"day":"x","ids":["a"]}]}', JSON.stringify({games: [{day: H.today() - 31, ids: ['a'], answers: []}]})]) {
  store['sports_arena_last_columns_v1'] = junk;
  assert.equal(H.recentGameColumns().length, 0, junk);
}
T.resetSeenQuestions();
console.log("ok   the last game saved by an older version counts; junk and month-old games don't");

// ---- The current columns: on the board while they are new, never repeated ----
T.setDealDate(day(7, 4));
const live = liveColumns(bank);
for (const [round, id, inBank] of [['round1Board', T.CURRENT_CATEGORY_IDS.ROUND_1, live.thisWeek], ['round2Board', T.CURRENT_CATEGORY_IDS.ROUND_2, live.season]] as const) {
  T.resetSeenQuestions();
  if (!inBank) {
    for (let g = 0; g < 30; g++) {
      const s = T.createFullGameSession('MEDIUM');
      assert.ok(!columns(s).includes(id), `${id} is out of season`);
      assert.ok(s[round].length === 6 && s[round].every((c) => c.clues.length === 5), `a board with holes without ${id}`);
      T.markQuestionsSeen(clues(s).map((q) => q.id));
    }
    console.log(`ok   ${id} is not in this bank (out of season): 30 boards full without it. Skipped: how it comes and goes`);
    continue;
  }
  // Early in a season the column is short: it can't be on more boards than it has fair ladders for.
  const byLevel = [0, 0, 0, 0, 0, 0];
  for (const q of T.getActiveCategories().find((c) => c.id === id)?.clues ?? []) byLevel[q.difficulty]++;
  const least = Math.max(1, Math.min(5, countLadders(byLevel, [1, 2, 3, 4, 5])));
  const seen = new Set<string>();
  let on = 0;
  let off = 0;
  for (let g = 0; g < 30; g++) {
    const s = T.createFullGameSession('MEDIUM');
    const col = s[round].find((c) => c.id === id);
    assert.equal(columns(s).filter((c) => c === id).length, col ? 1 : 0, `${id} in the wrong round`);
    assert.equal(s[round].length, 6, 'another column takes the slot');
    if (col) on++;
    else off++;
    if (!g) assert.ok(col, `${id} is not on the first board`);
    for (const q of col?.clues ?? []) {
      assert.ok(!seen.has(q.id), `${id} repeated ${q.id}`);
      seen.add(q.id);
      T.markQuestionsSeen([q.id]);
    }
  }
  assert.ok(on >= least && off > 0, `${id}: on ${on} boards (expected at least ${least}), off ${off}`);
  // The Tuesday refresh: with new clues it is back. (Here: the same clues, never seen.)
  T.resetSeenQuestions();
  assert.ok(columns(T.createFullGameSession('MEDIUM')).includes(id));
  console.log(`ok   ${id}: on ${on} boards without repeating a clue, then left off until there are new ones`);
}

// ---- Round 1 only keeps clear of what Round 2's current column really asks ----
if (!live.thisWeek) console.log('skip This Week clues that can never be dealt: the column is out of season');
else {
  T.resetSeenQuestions();
  const week = T.getActiveCategories().find((c) => c.id === T.CURRENT_CATEGORY_IDS.ROUND_1)!;
  const never = new Set(week.clues.map((q) => q.id));
  for (let g = 0; g < 400 && never.size; g++) for (const q of clues(T.createFullGameSession('MEDIUM'))) never.delete(q.id);
  assert.deepEqual([...never], [], 'This Week clues that can never be dealt');
  console.log(`ok   every one of the ${week.clues.length} This Week clues can be dealt`);
}

// ---- An episode code ignores the calendar and the last game ----------------
const deal = () => T.dealWith(seededRandom('TEST-CODE'), () => T.createFullGameSession('MEDIUM'));
T.setDealDate(day(7, 4));
T.resetSeenQuestions();
const july = deal();
T.setDealDate(day(11, 26));
T.rememberGameColumns(columns(july));
T.markQuestionsSeen(clues(july).map((q) => q.id));
const november = deal();
assert.deepEqual(clues(november).map((q) => q.id), clues(july).map((q) => q.id));
console.log('ok   an episode code deals the same game whatever the date, the last game or who came up lately');

// ---- People wait a few weeks -----------------------------------------------
T.setDealDate(day(7, 4));
T.resetSeenQuestions();
const first = T.createFullGameSession('MEDIUM');
T.markQuestionsSeen([...clues(first).map((q) => q.id), first.finalClue.id]);
const met = new Set(clues(first).flatMap((q) => q.people ?? []));
assert.ok(met.size > 20, 'the first game named people');
for (const p of met) assert.ok(H.isPersonHeldBack(p));
assert.equal(T.getSeenQuestionsCount(), clues(first).length + 1, "people don't count as questions seen");
let about = 0, asked = 0;
for (let g = 0; g < 5; g++) {
  const s = T.createFullGameSession('MEDIUM');
  // The two current columns are small and about this season's stars, so they are allowed to repeat people.
  const open = [...s.round1Board, ...s.round2Board].filter((c) => !CURRENT.has(c.id)).flatMap((c) => c.clues);
  asked += open.length;
  about += open.filter((q) => (q.people ?? []).some((p) => met.has(p))).length;
}
assert.ok(about <= asked * 0.02, `${about} of ${asked} clues were about people from the game before`);
console.log(`ok   the next five games: ${about} of ${asked} clues about anyone from the first game`);

// Three weeks on, they are back in play; and the history sent to another device drops them.
const later = H.today() + H.PEOPLE_HOLD_BACK_DAYS;
for (const p of met) assert.ok(!H.isPersonHeldBack(p, later));
const shared = Object.values(H.exportHistory()).flat();
assert.ok(shared.some((id) => id.startsWith('p:')), 'people travel with the group history');
console.log('ok   people come back after three weeks, and travel with the group history');

// A phone only has the clue: who it was about arrives with the reveal.
T.resetSeenQuestions();
const sample = clues(first).find((q) => (q.people ?? []).length > 0)!;
T.markCluePeopleSeen(sample);
assert.ok(H.isPersonHeldBack(sample.people![0]));
T.resetSeenQuestions();
assert.ok(!H.isPersonHeldBack(sample.people![0]));
assert.equal(H.lastGameColumns().size, 0, 'reset forgets the last game too');
console.log('ok   a phone remembers who a revealed clue was about; reset clears people and the last game');
T.setDealDate(null);

// ---- One clue must not give another away ----------------------------------------------------
// (Keep this section last: it adds two test columns to the bank.)
const overlapBothWays = (a: Clue, b: Clue) => {
  const [afterA, afterB] = [new Set<string>(), new Set<string>()];
  T.markClueUsed(a, afterA);
  T.markClueUsed(b, afterB);
  return T.clueOverlaps(b, afterA) && T.clueOverlaps(a, afterB);
};
type Clue = ReturnType<typeof clues>[number];

// The whole bank and the hand-written Finals: wherever a clue names a person (with or without
// "Jr."), a play or a game that is another clue's answer, the two can't share a game.
{
  const columns = T.getActiveCategories();
  const everything: Clue[] = [...columns.flatMap((c) => c.clues), ...T.FINAL_SHOWDOWN_QUESTIONS];
  const schools = new Set(columns.filter((c) => c.id.startsWith('nfl_colleges_')).flatMap((c) => c.clues.map((q) => q.correctAnswer)));
  const plain = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const withoutSuffix = (name: string) => {
    const w = name.trim().split(/\s+/);
    while (w.length > 2 && T.isNameSuffix(w[w.length - 1])) w.pop();
    return w.join(' ');
  };
  const byPhrase = new Map<string, Clue[]>();
  for (const q of everything) {
    const kind = T.answerKind(q.correctAnswer);
    const isSchool = schools.has(q.correctAnswer);
    const phrase = kind === 'person' && !isSchool ? plain(withoutSuffix(q.correctAnswer)) : kind === 'other' && !isSchool && !/^Round \d+$/.test(q.correctAnswer) && q.correctAnswer.length >= 5 ? plain(q.correctAnswer) : '';
    if (phrase.trim().length >= 3) byPhrase.set(phrase, [...(byPhrase.get(phrase) ?? []), q]);
  }
  const texts = everything.map((q) => plain(q.clue));
  let pairs = 0;
  const missed: string[] = [];
  for (const [phrase, answers] of byPhrase) {
    everything.forEach((a, i) => {
      if (!texts[i].includes(phrase)) return;
      for (const b of answers) {
        if (a === b) continue;
        pairs++;
        if (!overlapBothWays(a, b)) missed.push(`${a.id} "${a.clue}" names ${b.correctAnswer} (${b.id})`);
      }
    });
  }
  assert.ok(pairs > 20000, `only ${pairs} pairs found: is the bank loaded?`);
  assert.deepEqual(missed.slice(0, 5), [], `${missed.length} pairs can share a game`);
  console.log(`ok   ${pairs} pairs where one clue names another's answer (bank and hand-written Finals): none can share a game`);

  const schoolKeys = new Set([...schools].map((name) => T.personKey(name)));
  assert.equal(everything.filter((q) => (q.people ?? []).some((p) => schoolKeys.has(p))).length, 0, 'a school tagged as a person');
  for (const q of T.FINAL_SHOWDOWN_QUESTIONS) {
    if (T.answerKind(q.correctAnswer) === 'person') assert.ok((q.people ?? []).includes(T.personKey(q.correctAnswer)), `${q.id} has no tag for its answer`);
  }
  // The Final is picked after the boards: one about Tom Brady can't follow a board clue that names him.
  const brady = T.personKey('Tom Brady');
  const namesBrady = everything.find((q) => (q.people ?? []).includes(brady) && q.correctAnswer !== 'Tom Brady' && !q.id.startsWith('final_'))!;
  const bradyFinals = T.FINAL_SHOWDOWN_QUESTIONS.filter((q) => q.correctAnswer === 'Tom Brady');
  assert.ok(namesBrady && bradyFinals.length > 0);
  for (const q of bradyFinals) assert.ok(overlapBothWays(namesBrady, q));
  T.resetSeenQuestions();
  for (let i = 0; i < 300; i++) {
    const used = new Set<string>();
    T.markClueUsed(namesBrady, used);
    const picked = T.getFreshFinalShowdownClue(new Set([namesBrady.id]), used);
    assert.ok(!(picked.people ?? []).includes(brady), `a Final about Tom Brady (${picked.id}) after a board clue that names him`);
  }
  // Showing a hand-written Final holds its people back, like any other clue.
  T.resetSeenQuestions();
  T.markQuestionsSeen([bradyFinals[0].id]);
  assert.ok(H.isPersonHeldBack(brady), 'a hand-written Final about Tom Brady did not hold him back');
  T.resetSeenQuestions();
  console.log('ok   hand-written Finals carry the same tags: no school is a person, and a shown Final holds its people back');
}

// The rules one by one, on made-up clues.
{
  const entry = (id: string, answer: string, clue: string) => ({id, clue, answer, distractors: ['A B', 'C D', 'E F'], difficulty: 3});
  (globalThis as any).fetch = async () => ({
    ok: true,
    json: async () => ({
      questionCount: 10, dataThrough: 'test',
      categories: [
        {id: 'nfl_tag_test', title: 'Tag Test', sport: 'NFL', description: '', entries: [
          entry('tz1', 'Zed Zimmerly', 'He coached the Tigers for ten seasons.'),
          entry('tz2', 'Quinn Quartz', "Zed Zimmerly's 2015 Tigers rode this quarterback to the playoffs."),
          entry('tj1', 'Otto Beckhamson Jr.', 'This receiver made a one-handed catch in 2014.'),
          entry('tj2', 'New York Giants', 'This team drafted receiver Otto Beckhamson 12th overall.'),
          entry('tj3', 'Otto Beckhamson', 'This running back, the father of a star receiver, played in the 1990s.'),
          entry('tb1', 'Mud Bowl', 'The rain-soaked 1982 AFC title game in Miami goes by this name.'),
          entry('tb2', 'Miami Dolphins', 'This team shut out the Jets in the Mud Bowl.'),
          entry('tb3', 'New York Jets', 'The Mud Bowl ended the season of this team.'),
          entry('ts1', 'Notre Dame', 'The common thread for Zed Zimmerly and Quinn Quartz is this school.'),
          entry('ts2', 'San Francisco 49ers', 'This team drafted a Notre Dame quarterback in the third round of 1979.'),
        ]},
        {id: 'nfl_colleges_tag_test', title: 'College Tag Test', sport: 'NFL', description: '', entries: [entry('tc1', 'Notre Dame', "A Tigers receiver wore this school's colors.")]},
      ],
    }),
  });
  await T.loadExternalQuestionBank();
  const all = T.getActiveCategories().flatMap((c) => c.clues);
  const by = (id: string) => all.find((q) => q.id === id)!;
  assert.ok(by('tz2').people!.includes(T.personKey('Zed Zimmerly')), "a name before 's is tagged");
  assert.ok(overlapBothWays(by('tz1'), by('tz2')));
  assert.ok(by('tj2').people!.includes(T.personKey('Otto Beckhamson Jr.')), 'a name without its Jr. is tagged');
  assert.ok(overlapBothWays(by('tj1'), by('tj2')));
  assert.ok(!overlapBothWays(by('tj1'), by('tj3')), 'father and son can still both be answers');
  assert.deepEqual(by('tb2').mentions, ['mudbowl'], 'a clue that names a game which is another answer');
  assert.equal(by('tb1').mentions, undefined, 'a clue does not mention its own answer');
  assert.ok(overlapBothWays(by('tb1'), by('tb2')) && overlapBothWays(by('tb1'), by('tb3')));
  assert.ok(!overlapBothWays(by('tb2'), by('tb3')), 'two clues that only name the same game can share a board');
  for (const id of ['ts1', 'ts2', 'tc1']) {
    assert.ok(!(by(id).people ?? []).includes(T.personKey('Notre Dame')), `${id}: a school is not a person`);
    assert.ok(!(by(id).subjects ?? []).includes(T.normalizeAnswer('Notre Dame')), `${id}: a school is not a subject`);
  }
  assert.ok(by('ts1').people!.includes(T.personKey('Zed Zimmerly')), 'the people in a school clue are still tagged');
  console.log("ok   tags: a name before 's, a name without its Jr., a named game; a school is not a person");
}

// ---- Columns that lack whole levels --------------------------------------------------------------
// (The clue levels are on one scale for the whole bank, so a column can be all easy or all hard.)
{
  const LEVELS: Record<string, number[]> = {easy: [1, 2], hard: [4, 5], middle: [3], ends: [1, 5], gap: [1, 2, 5], all: [1, 2, 3, 4, 5], lowless: [2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 5]};
  const FAIR = ['all', 'ends', 'gap']; // these can fill every row with a clue from two levels easier to one harder
  const UNFAIR = ['easy', 'hard', 'middle']; // these can't: a level 2 clue on the top tile, a level 3 or 4 on the bottom one
  type MadeUp = {id: string; entries: {id: string; answer: string; difficulty: number}[]};
  // The bank loader only adds columns, so each made-up bank gets its own copy of the game.
  const load = async (perColumn: number, copies: number, kinds = [...FAIR, ...UNFAIR], history: (columns: MadeUp[]) => void = () => {}) => {
    const categories = kinds.flatMap((kind) =>
      Array.from({length: copies}, (_, n) => ({
        id: `nfl_made_${kind}_${n}`, title: `${kind} ${n}`, sport: 'NFL', description: '',
        entries: Array.from({length: perColumn}, (_, i) => ({
          id: `${kind}_${n}_${i}`, clue: `Made-up clue ${i} of ${kind} ${n}.`, answer: `${kind}${n}answer${i}x`, distractors: ['aa', 'bb', 'cc'], difficulty: LEVELS[kind][i % LEVELS[kind].length],
        })),
      }))
    );
    (globalThis as any).fetch = async () => ({ok: true, json: async () => ({questionCount: 1, dataThrough: 'test', categories})});
    // It reads the history the device saved: here empty, but for what `history` puts there.
    H.resetHistory();
    history(categories);
    const own: typeof import('../triviaData') = await tsImport('../triviaData.ts', import.meta.url);
    await own.loadExternalQuestionBank();
    assert.deepEqual(own.getActiveCategories().map((c) => c.id).sort(), categories.map((c) => c.id).sort());
    return own;
  };
  // A column's best ladder: each tile the nearest level the column has.
  const nearest = (kind: string, row: number) => Math.min(...LEVELS[kind].map((l) => Math.abs(l - row)));
  const made = (s: Session) => [...s.round1Board, ...s.round2Board].filter((c) => c.id.startsWith('nfl_made_'));
  const kindOfColumn = (id: string) => id.split('_')[2];

  for (const [kinds, wanted] of [[[...FAIR, ...UNFAIR], FAIR], [UNFAIR, UNFAIR]]) {
    const T = await load(30, 5, kinds);
    for (const length of ['FULL', 'SHORT'] as const) {
      const {categories, difficulties} = T.BOARD_LAYOUTS[length];
      const met = new Set<string>();
      for (let g = 0; g < 40; g++) {
        const code = g % 2 ? seededRandom(`levels-${g}`) : null;
        T.resetSeenQuestions();
        const s = T.dealWith(code, () => T.createFullGameSession('MEDIUM', length));
        assert.equal(s.round1Board.length, categories);
        assert.equal(s.round2Board.length, categories);
        for (const c of made(s)) {
          const levels = c.clues.map((q) => q.difficulty);
          met.add(kindOfColumn(c.id));
          assert.equal(levels.length, difficulties.length);
          assert.deepEqual(levels, [...levels].sort((a, b) => a - b), `${c.id}: ${levels} does not rise`);
          levels.forEach((level, row) => assert.equal(Math.abs(level - difficulties[row]), nearest(kindOfColumn(c.id), difficulties[row]), `${c.id} ${length}: ${levels}`));
        }
      }
      assert.deepEqual([...met].sort(), [...wanted].sort(), 'a column that would need a tile priced wrong is dealt only when no other can fill the board');
    }
  }
  console.log('ok   columns that lack whole levels: full and short ladders fill, rise, and take the nearest level there is; a column with no fair ladder waits until no other is left');

  // How many fair ladders a column has, by its clues of level 1 to 5.
  const FULL = T.BOARD_LAYOUTS.FULL.difficulties;
  const SHORT = T.BOARD_LAYOUTS.SHORT.difficulties;
  for (const [levels, full, short] of [
    [[10, 10, 10, 10, 10], 10, 16],
    [[32, 13, 8, 1, 0], 9, 9], // the top row takes the level 3 and 4 clues
    [[78, 65, 26, 0, 0], 26, 26],
    [[0, 2, 24, 109, 108], 2, 2], // the bottom row takes the level 2 ones
    [[0, 1, 0, 0, 46], 0, 0],
    [[0, 0, 9, 9, 2], 0, 0],
    [[50, 50, 0, 0, 0], 0, 0],
    [[0, 0, 0, 0, 0], 0, 0],
  ]) {
    assert.equal(countLadders([0, ...(levels as number[])], FULL), full, `${levels} full`);
    assert.equal(countLadders([0, ...(levels as number[])], SHORT), short, `${levels} short`);
  }
  console.log('ok   fair ladders are counted by what each row can take, not by five clues of every level');

  // A level comes before a resting answer: every level 2 answer was in the last game, and still
  // no level 3 clue lands on the bottom row.
  const lowless = await load(15, 14, ['lowless'], (columns) =>
    H.rememberColumns(['nfl_records'], columns.flatMap((c) => c.entries.filter((e) => e.difficulty === 2).map((e) => T.normalizeAnswer(e.answer))))
  );
  for (let g = 0; g < 20; g++) for (const c of made(lowless.createFullGameSession('MEDIUM'))) assert.equal(c.clues[0].difficulty, 2, `${c.id}: ${c.clues.map((q) => q.difficulty)}`);
  console.log('ok   a resting answer is dealt before a clue two levels off its tile');

  // A column that has waited: 30 columns alike, one last seen a month ago and the others today.
  // Twelve a game make 40 of 100 games each if waiting counts for nothing.
  const waiting = await load(50, 30, ['all'], (columns) =>
    columns.forEach((c, i) => H.markShown([c.entries[0].id], Date.now() - (i ? 0 : 30 * 86400000)))
  );
  let back = 0;
  for (let g = 0; g < 100; g++) if (columns(waiting.createFullGameSession('MEDIUM')).includes('nfl_made_all_0')) back++;
  assert.ok(back >= 62, `the column that waited a month came up in ${back} of 100 games`);
  console.log(`ok   a column the group has not met for a month comes up more often (${back} of 100 games, 40 by chance alone)`);

  // One level nearly used up: the ladder takes the next one, never one two off while a closer clue is left.
  // And a column with exactly one ladder of clues left still gives it, however its levels fall.
  const usedUp = await load(30, 5);
  const everything = usedUp.getActiveCategories().filter((c) => c.id.startsWith('nfl_made_all_'));
  usedUp.markQuestionsSeen(everything.flatMap((c) => c.clues.filter((q) => q.difficulty === 3).map((q) => q.id)));
  for (let g = 0; g < 20; g++) {
    for (const c of made(usedUp.createFullGameSession('MEDIUM')).filter((c) => kindOfColumn(c.id) === 'all')) {
      const levels = c.clues.map((q) => q.difficulty);
      assert.ok(!levels.includes(3), 'a clue seen today came back while others were fresh');
      levels.forEach((level, row) => assert.ok(Math.abs(level - (row + 1)) <= 1, `${c.id}: ${levels}`));
    }
  }
  const small = await load(5, 3);
  for (let g = 0; g < 20; g++) {
    small.resetSeenQuestions();
    const s = small.createFullGameSession('MEDIUM');
    assert.equal(s.round1Board.length, 6);
    assert.equal(s.round2Board.length, 6);
    // Played through, the same few columns have to come back, and still fill.
    small.markQuestionsSeen(clues(s).map((q) => q.id));
    small.rememberGameColumns(columns(s));
    const again = small.createFullGameSession('MEDIUM');
    assert.equal(again.round1Board.length, 6);
    assert.equal(again.round2Board.length, 6);
    for (const c of made(again)) assert.equal(c.clues.length, 5);
  }
  console.log('ok   a used-up level gives way to the one next to it, and a bank of one-ladder columns still fills every board');
}
