// Fixes from the code review: suffix last names, number answers with words, the Titans/Oilers,
// one person under two spellings, multiple choice with sanitized options, drafts after a reload,
// and long room codes. Usage: npm run test:fixes
import assert from 'node:assert/strict';

const store: Record<string, string> = {};
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => (store[k] = String(v)),
  removeItem: (k: string) => delete store[k],
};

const T = await import('../triviaData');
const R = await import('../game/rules');
const D = await import('../game/draft');
const S = await import('../utils/savedGame');
const RC = await import('../utils/roomCode');

const clueFor = (answer: string, extra: string[] = []): import('../triviaData').QuestionClue => ({
  id: 'x', category: 'T', value: 200, clue: 'x', correctAnswer: answer, distractors: [],
  aliases: T.answerAliases(answer, extra), sport: 'NFL', difficulty: 1,
});
let n = 0;
const ok = (msg: string) => console.log(`ok   ${msg}`);
const typed = (answer: string, input: string, want: boolean, extra: string[] = []) => {
  n++;
  assert.equal(T.checkTypedAnswer(input, clueFor(answer, extra)), want, `typed "${input}" for ${answer} should be ${want}`);
};

// 1. Suffix last names ---------------------------------------------------------------
typed('Odell Beckham Jr.', 'Beckham', true);
typed('Odell Beckham Jr.', 'Odell Beckham', true);
typed('Odell Beckham Jr.', 'Odell Beckham Jr', true);
typed('Kenneth Walker III', 'Walker', true);
typed('Steve Smith Sr.', 'Smith', true);
typed('Steve Smith Sr.', 'Emmitt Smith', false);
typed('Odell Beckham Jr.', 'Jr', false);
typed('Odell Beckham Jr.', 'Odell', false);
const spoken = (heard: string, options: string[], want: string | null) =>
  assert.equal(T.matchSpokenOption([heard], options), want, `heard "${heard}"`);
const wrs = ['Odell Beckham Jr.', 'Jerry Rice', 'Randy Moss', 'Calvin Johnson'];
spoken('Beckham', wrs, 'Odell Beckham Jr.');
spoken('Odell Beckham', wrs, 'Odell Beckham Jr.');
spoken('Jr', wrs, null);
spoken('Walker', ['Kenneth Walker III', 'Derrick Henry', 'Saquon Barkley', 'Christian McCaffrey'], 'Kenneth Walker III');
ok('a last name is enough for Jr., Sr. and III players, typed or spoken; the suffix alone is not');

// 2. Number answers need their words too ----------------------------------------------
typed('Round 7', 'Round 7', true);
typed('Round 7', '7', true);
typed('Round 7', '7th', true);
typed('Round 7', 'seventh round', true);
typed('Round 7', 'I think 7', true);
typed('Round 7', 'I guess 7', true);
typed('Round 7', 'pizza 7', false);
typed('Round 7', 'Super Bowl 7', false);
typed('Round 7', 'Round 8', false);
typed('Super Bowl 50', 'Super Bowl 50', true);
typed('Super Bowl 50', 'Super Bowl 51', false);
typed('Super Bowl 50', 'pizza 50', false);
typed('23-16', '23-16', true);
typed('23-16', '23 16', true);
typed('23-16', 'pizza 23-16', false);
ok('numbers must match and so must the words around them ("pizza 7" is not Round 7)');

// 3. Titans and Oilers -----------------------------------------------------------------
typed('Tennessee Titans', 'Houston Oilers', true);
typed('Tennessee Titans', 'Oilers', true);
typed('Tennessee Titans', 'Titans', true, ['titans']); // the bank lists the nickname itself
typed('Houston Oilers', 'Tennessee Titans', true);
typed('Houston Oilers', 'Titans', true);
typed('Houston Oilers', 'Houston Texans', false);
typed('Los Angeles Rams', 'St. Louis Rams', true);
typed('Los Angeles Rams', 'Chargers', false);
typed('Washington Redskins', 'Team', false);
ok('the Oilers and Titans count for each other, like the other moved teams');

// 4. One person under two spellings ----------------------------------------------------
const entry = (id: string, answer: string, clue: string) => ({id, clue, answer, distractors: ['A B', 'C D', 'E F'], difficulty: 2});
(globalThis as any).fetch = async () => ({
  ok: true,
  json: async () => ({
    questionCount: 6, dataThrough: 'test',
    categories: [{
      id: 'nfl_fix_test', title: 'Fix Test', sport: 'NFL', description: '',
      entries: [
        entry('s1', 'Matt Stafford', 'Show him the money: this Lions quarterback signed for $72 million in 2009.'),
        entry('s2', 'Matthew Stafford', 'This Rams quarterback won Super Bowl LVI.'),
        entry('p1', 'Pat Surtain II', 'This Broncos cornerback returned a pick 100 yards in 2024.'),
        entry('p2', 'Patrick Surtain II', 'This Alabama defensive back went 9th overall in 2021.'),
        entry('p3', 'Patrick Surtain', 'This Southern Miss defensive back was a second-round pick in 1998.'),
        entry('t1', 'Detroit Lions', 'The 2009 team that drafted Matthew Stafford first overall.'),
      ],
    }],
  }),
});
await T.loadExternalQuestionBank();
const all = T.getActiveCategories().flatMap((c) => c.clues);
const by = (id: string) => all.find((q) => q.id === id)!;
assert.deepEqual(by('s1').people, by('s2').people, 'Matt and Matthew Stafford are one person');
assert.deepEqual(by('p1').people, by('p2').people, 'Pat and Patrick Surtain II are one person');
assert.notDeepEqual(by('p3').people, by('p2').people, 'father and son stay apart');
const used = new Set<string>();
T.markClueUsed(by('s1'), used);
assert.ok(T.clueOverlaps(by('s2'), used), 'Matthew Stafford clue is held back once Matt Stafford was used');
assert.ok(T.clueOverlaps(by('t1'), used), 'a clue naming him is held back too');
const used2 = new Set<string>();
T.markClueUsed(by('s2'), used2);
assert.ok(T.clueOverlaps(by('s1'), used2), 'and the other way round');
const used3 = new Set<string>();
T.markClueUsed(by('p3'), used3);
assert.ok(!T.clueOverlaps(by('p2'), used3), "the father's clue does not hold back the son's");
assert.equal(T.personKey('Matt Stafford'), T.personKey('Matthew Stafford'));
ok('nicknamed first names are one person for repeats, and a Jr./II keeps father and son apart');

// 5. Multiple choice compares the way options are shown ---------------------------------
const goat = clueFor('Tom Brady (GOAT)');
const options = T.buildQuestionOptions({...goat, distractors: ['Peyton Manning', 'Joe Montana', 'Kurt Warner']}, 'STANDARD');
assert.ok(options.includes('Tom Brady'), 'the option is shown without the parenthesis');
assert.ok(R.isRightChoice('Tom Brady', goat), 'tapping the shown option is right');
assert.ok(R.isRightChoice('tom brady', goat));
assert.ok(!R.isRightChoice('Peyton Manning', goat));
assert.ok(R.isFinalAnswerRight('Tom Brady', goat, options, 0.75), 'the Final in multiple choice agrees');
assert.ok(!R.isFinalAnswerRight('Joe Montana', goat, options, 0.75));
ok('a multiple-choice tap is graded on the option as shown (no parenthesis trouble)');

// 6. A drafted round survives a reload ---------------------------------------------------
const col = (id: string) => ({id, title: id, sport: 'NFL' as const, clues: [{id: `${id}1`, value: 200, isBonusWager: id === 'c0'}]}) as any;
const board = Array.from({length: 9}, (_, i) => col(`c${i}`));
const players = ['player', 'coach', 'analyst'] as const;
const scores: any = {player: {score: 400}, coach: {score: 0}, analyst: {score: 200}, player2: {score: 0}};
assert.ok(D.needsDraft(9, 6) && !D.needsDraft(6, 6) && !D.needsDraft(9, 0));
const saved = S.makeSavedGame({
  roomCode: 'SPORT-TEST', currentRound: 'ROUND_1', round1Board: board, round2Board: [], answeredClueIds: [], activeSelector: 'player',
  contestants: {
    coach: {score: 0}, player: {score: 0}, analyst: {score: 0}, player2: {score: 0},
  } as any,
  finalClue: null, difficulty: 'MEDIUM', answerMode: 'STANDARD', gameLength: 'FULL', episodeCode: '', isTwoPlayerMode: false,
  isClientConnected: false, hostPlays: true, matchStats: {}, bigPlay: null, introducedRounds: [], phoneSeats: {}, seatDevices: {},
  draftKeep: 6,
});
S.saveGame(saved);
const back = S.loadSavedGame()!;
assert.ok(back, 'the oversized board saved before the draft loads back');
assert.equal(S.savedDraftKeep(back), 6, 'the number of columns to keep comes back');
assert.ok(D.needsDraft(back.round1Board.length, S.savedDraftKeep(back)), 'so the draft starts again after the reload');
assert.equal(S.savedDraftKeep({}), 0, 'an old save without it plays on as before');
assert.equal(S.savedDraftKeep({draftKeep: -3}), 0);
let d = D.startDraft('ROUND_1', 9, 6, [...players], scores);
assert.deepEqual(d.order, ['coach', 'analyst', 'player'], 'lowest score strikes first');
assert.equal(d.strikes, 3);
assert.equal(D.strikeColumn(d, 'c1', board, 'player').kind, 'ignored', 'not your turn');
const picks = ['c1', 'c2', 'c3'];
let kept: any[] = [];
for (let i = 0; i < 3; i++) {
  const seat = d.order[d.turn % d.order.length];
  const r = D.strikeColumn(d, picks[i], board, seat);
  if (r.kind === 'next') d = r.draft;
  else if (r.kind === 'done') kept = r.kept;
  else assert.fail('strike ignored');
}
assert.equal(kept.length, 6, 'a normal board is left');
assert.ok(kept.every((c) => !picks.includes(c.id)), 'the struck columns are gone');
assert.ok(kept.every((c) => c.clues.every((q: any) => !q.isBonusWager)), 'Daily Doubles are cleared until the draft is over');
assert.equal(D.strikeColumn(d, 'nfl_custom_column', [...board, col('nfl_custom_column')], d.order[0]).kind, 'ignored', 'your own column is never struck');
assert.equal(D.draftDailyDoubles('ROUND_1', true), 1);
assert.equal(D.draftDailyDoubles('CHAMPIONSHIP', true), 2);
assert.equal(D.draftDailyDoubles('CHAMPIONSHIP', false), 1);
ok('a game saved before its draft ran gets its draft back; the draft rules strike down to a normal board');

// 7. Room codes ---------------------------------------------------------------------------
const codes = new Set(Array.from({length: 2000}, () => RC.newRoomCode()));
assert.equal(codes.size, 2000, 'no repeats');
for (const c of codes) assert.match(c, /^SPORT-[A-HJ-NP-Z2-9]{8}$/);
assert.equal(RC.normalizeRoomCode('  sport-1234 '), 'SPORT-1234', 'old short codes and typed codes still join');
ok('room codes are 8 random characters (about a trillion), and any typed or older code still works');

console.log(`     ${n} typed-answer checks passed`);
