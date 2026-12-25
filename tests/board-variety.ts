// Board variety from game to game: columns follow the calendar, the last game's columns sit
// the next one out, and people the group was just asked about wait a few weeks.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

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
const H = await import('../utils/questionHistory');
const {seededRandom} = await import('../utils/episode');
await T.loadExternalQuestionBank();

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

T.setDealDate(day(2, 5));
for (let g = 0; g < 8; g++) {
  T.resetSeenQuestions();
  const s = T.createFullGameSession('MEDIUM');
  for (const board of [s.round1Board, s.round2Board]) {
    assert.ok(board.some((c) => T.isInSeason(c.id, day(2, 5))), `Super Bowl week board with nothing in season: ${board.map((c) => c.id)}`);
    assert.ok(board.filter((c) => T.isInSeason(c.id, day(2, 5))).length <= 3, 'the calendar took over the board');
  }
  assert.ok(columns(s).some((id) => id.startsWith('nfl_super_bowl')), 'Super Bowl week game without a Super Bowl column');
}
console.log('ok   Super Bowl week: every board has a playoff column, every game a Super Bowl column');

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
