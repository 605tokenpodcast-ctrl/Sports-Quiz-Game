// Your own column from a Google Sheet: links, CSV, and the column landing on the Round 1 board.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {liveColumns} from './live-columns';

const store: Record<string, string> = {};
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => (store[k] = String(v)),
  removeItem: (k: string) => delete store[k],
};
const bank = JSON.parse(readFileSync(new URL('../public/questions/nfl.json', import.meta.url), 'utf8'));
const sheet = [
  'Clue,Answer,Wrong 1,Wrong 2,Wrong 3,Level',
  '"Our host\'s favorite team, ""America\'s Team""",Dallas Cowboys,New York Giants,Philadelphia Eagles,Washington Commanders,1',
  'The co-host was born in this city,Sioux Falls,Rapid City,Pierre,Brookings,2',
  'Our first guest played here,South Dakota State,North Dakota State,Montana,Montana State,3',
  'The podcast started in this year,2021,2019,2020,2022,4',
  '"This QB, our producer\'s idol, wore No. 4",Brett Favre,Dan Marino,John Elway,Joe Montana,5',
  ',,,,,',
].join('\r\n');
(globalThis as any).fetch = async (url: string) =>
  String(url).includes('docs.google.com')
    ? {ok: true, text: async () => sheet}
    : {ok: true, json: async () => bank};

const C = await import('../utils/customColumn');
const T = await import('../triviaData');
const {seededRandom} = await import('../utils/episode');
await T.loadExternalQuestionBank();

// ---- Links -------------------------------------------------------------------
assert.equal(C.sheetCsvUrl('https://docs.google.com/spreadsheets/d/abc_123-XY/edit#gid=42'), 'https://docs.google.com/spreadsheets/d/abc_123-XY/gviz/tq?tqx=out:csv&gid=42');
assert.equal(C.sheetCsvUrl('https://docs.google.com/spreadsheets/d/abc/edit?usp=sharing'), 'https://docs.google.com/spreadsheets/d/abc/gviz/tq?tqx=out:csv');
assert.equal(C.sheetCsvUrl('https://docs.google.com/spreadsheets/d/e/2PACX-1v/pubhtml'), 'https://docs.google.com/spreadsheets/d/e/2PACX-1v/pub?output=csv');
assert.equal(C.sheetCsvUrl('https://example.com/sheet.csv'), null);
assert.equal(C.sheetCsvUrl('not a link'), null);
console.log('ok   shared and published Google Sheets links become CSV addresses; other links are refused');

// ---- CSV ---------------------------------------------------------------------
const rows = C.parseCsv(sheet);
assert.equal(rows.length, 6, 'the blank row is dropped');
assert.equal(rows[1][0], `Our host's favorite team, "America's Team"`);
assert.equal(rows[5][1], 'Brett Favre');
const spec = C.columnFromRows(rows, 'Listener Questions');
assert.equal(spec.entries.length, 5);
assert.deepEqual(spec.entries.map((e) => e.difficulty), [1, 2, 3, 4, 5]);
assert.deepEqual(spec.entries[1].distractors, ['Rapid City', 'Pierre', 'Brookings']);
// Without levels, top rows are cheap and bottom rows expensive.
const plain = C.columnFromRows([['clue', 'answer'], ...Array.from({length: 10}, (_, i) => [`Clue ${i}`, `Answer ${i}`])], '');
assert.deepEqual(plain.entries.map((e) => e.difficulty), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
assert.equal(plain.title, 'Our Column');
assert.throws(() => C.columnFromRows([['Question', 'Reply'], ['a', 'b']], ''), /Clue column and an Answer column/);
assert.throws(() => C.columnFromRows([['Clue', 'Answer'], ['a', 'b']], ''), /at least 3 clues/);
console.log('ok   CSV with quotes and commas, levels given or spread top to bottom, and clear errors');

// ---- On the board -----------------------------------------------------------
T.setCustomColumn(await C.loadCustomColumn({url: 'https://docs.google.com/spreadsheets/d/abc/edit', title: 'Listener Questions'}));
for (const length of ['FULL', 'SHORT'] as const) {
  for (let g = 0; g < 5; g++) {
    const s = T.createFullGameSession('MEDIUM', length);
    const col = s.round1Board.find((c) => c.id === C.CUSTOM_COLUMN_ID);
    assert.ok(col, `${length} game ${g + 1}: the custom column is on the Round 1 board`);
    assert.equal(col!.title, 'Listener Questions');
    assert.ok(!s.round2Board.some((c) => c.id === C.CUSTOM_COLUMN_ID));
    assert.equal(s.round1Board.length, length === 'FULL' ? 6 : 5);
    // Tiles go up in level with the money.
    const levels = col!.clues.map((q) => q.difficulty);
    assert.deepEqual(levels, [...levels].sort((a, b) => a - b));
  }
}
const sb = T.createFullGameSession('MEDIUM').round1Board.find((c) => c.id === C.CUSTOM_COLUMN_ID)!.clues.find((q) => q.correctAnswer === 'Sioux Falls');
if (sb) {
  assert.ok(T.checkTypedAnswer('sioux falls', sb, 0.75));
  assert.ok(sb.distractors.includes('Rapid City'));
}
console.log('ok   the column is on every Round 1 board (full and short), never Round 2, tiles in level order');

const coded = T.dealWith(seededRandom('CODE-1'), () => T.createFullGameSession('MEDIUM'));
assert.ok(![...coded.round1Board, ...coded.round2Board].some((c) => c.id === C.CUSTOM_COLUMN_ID));
console.log('ok   an episode code leaves the column out, so every device deals the same game');

// Nor may the sheet change what the bank's clues are about: names only the sheet knows
// ("Monday Night" looks like a person, and many clues say it) once changed half the coded games.
const codes = Array.from({length: 30}, (_, i) => `${i % 3 ? 'F' : 'S'}-TAG${i}`);
const day = '2026-12-25';
const dealAll = () => [
  ...codes.map((code) => {
    const s = T.dealWith(seededRandom(code), () => T.createFullGameSession('MEDIUM', code.startsWith('S') ? 'SHORT' : 'FULL'));
    return JSON.stringify([s.round1Board, s.round2Board].map((b) => b.map((c) => [c.id, c.clues.map((q) => q.id)])).concat([[s.finalClue.id]] as any));
  }),
  JSON.stringify(T.dailyDriveClues(day).map((q) => q.id)),
];
const entry = (answer: string, i: number) => ({id: `own_${i}`, clue: 'Our host likes this one.', answer, distractors: ['Aa', 'Bb', 'Cc'], difficulty: (i % 5) + 1});
const own = (answers: string[]) => ({id: C.CUSTOM_COLUMN_ID, title: 'Ours', description: '', sport: 'NFL' as const, entries: answers.map(entry)});
T.setCustomColumn(null);
const without = dealAll();
T.setCustomColumn(own(['Super Bowl', 'Monday Night', 'Pro Bowl', 'Hall of Fame', 'Regular Season']));
const changed = dealAll().filter((game, i) => game !== without[i]).length;
assert.equal(changed, 0, `${changed} coded games changed with the host's sheet`);
console.log("ok   the host's sheet changes no episode code's boards, nor the Daily Drive");

// A sheet of exactly five clues that asks for the same stars as the season's column still gets its place.
// Out of season it shares its answers with the quarterbacks of the playoffs instead.
const inSeason = liveColumns(bank).season;
const rivalId = inSeason ? T.CURRENT_CATEGORY_IDS.ROUND_2 : 'nfl_playoff_qbs';
const season = T.getActiveCategories().find((c) => c.id === rivalId);
assert.ok(season, `${rivalId} is not in the bank`);
const stars = [...new Set(season.clues.map((q) => q.correctAnswer))];
for (let g = 0; g < 40; g++) {
  T.setCustomColumn(own(Array.from({length: 5}, (_, i) => stars[(g * 5 + i) % stars.length])));
  const s = T.createFullGameSession('MEDIUM', 'FULL', g % 2 ? 3 : 0);
  const col = s.round1Board.find((c) => c.id === C.CUSTOM_COLUMN_ID);
  assert.equal(col?.clues.length, 5, `game ${g + 1}: the host's column lost its place to a clue with the same answer`);
  const answers = [...s.round1Board, ...s.round2Board].flatMap((c) => c.clues.map((q) => T.normalizeAnswer(q.correctAnswer)));
  assert.equal(new Set(answers).size, answers.length, 'no answer twice');
}
// In another mode the column comes along, with wrong answers that don't give it away: football ones for
// a football clue, and the sheet's own for the rest.
const popBank = JSON.parse(readFileSync(new URL('../public/questions/pop.json', import.meta.url), 'utf8'));
(globalThis as any).fetch = async () => ({ok: true, json: async () => popBank});
await T.loadTopicBank('POP');
T.setCustomColumn(null);
T.setActiveTopic('POP');
const mixed = ['Dallas Cowboys', 'Tom Brady', 'Sioux Falls', 'Pizza', 'Sandy Host'];
T.setCustomColumn({...own(mixed), entries: mixed.map((a, i) => ({...entry(a, i), distractors: []}))});
const popColumn = T.createFullGameSession('MEDIUM').round1Board.find((c) => c.id === C.CUSTOM_COLUMN_ID);
assert.equal(popColumn?.clues.length, 5, 'the column is on a Pop Culture board too');
const allowed: Record<string, (name: string) => boolean> = {
  'Dallas Cowboys': (n) => T.kindOfClue({correctAnswer: n} as any) === 'team',
  'Tom Brady': (n) => T.kindOfClue({correctAnswer: n} as any) === 'person',
};
for (const q of popColumn!.clues) {
  const options = T.buildQuestionOptions(q, 'STANDARD').filter((o) => o !== q.correctAnswer);
  assert.ok(options.length >= 3, `${q.correctAnswer}: only ${options.length} wrong answers`);
  if (allowed[q.correctAnswer]) for (const o of options) assert.ok(allowed[q.correctAnswer](o), `${q.correctAnswer} is offered with ${o}`);
}
T.setCustomColumn(null);
T.setActiveTopic('NFL');
console.log("ok   in Pop Culture the host's football clues still get football's wrong answers");
console.log(`ok   a five-clue sheet is on every Round 1 board, also when it shares answers with ${inSeason ? "the season's column" : 'the playoff quarterbacks (the season column is not in this bank)'}, and in a draft`);

// The Wrong columns are optional. An answer the bank has nothing like gets the sheet's other answers as
// wrong choices, on the board too, and a town is not offered among football players.
{
  const answers = ['Pizza', '12th Man', 'Week 3', 'South Dakota State', 'Sioux Falls', 'Snoop Dogg', 'Dallas Cowboys', 'Tom Brady', '2021'];
  const players = new Set(T.getActiveCategories().flatMap((c) => c.clues).filter((q) => T.kindOfClue(q) === 'person').map((q) => q.correctAnswer));
  const noWrong = (list: string[]) => T.setCustomColumn(C.columnFromRows([['Clue', 'Answer'], ...list.map((a, i) => [`Clue number ${'abcdefghij'[i]}`, a])], 'Mine'));
  const optionsOf = (q: any, list: string[]) => {
    for (const mode of ['STANDARD', 'HARD'] as const) {
      const options = T.buildQuestionOptions(q, mode);
      assert.ok(options.length >= Math.min(4, list.length), `${q.correctAnswer} has ${options.length} choices in ${mode}: ${options.join(', ')}`);
      assert.equal(new Set(options.map(T.normalizeAnswer)).size, options.length, 'no choice twice');
      assert.equal(options.filter((o) => T.normalizeAnswer(o) === T.normalizeAnswer(q.correctAnswer)).length, 1);
      if (q.correctAnswer === 'Sioux Falls') for (const o of options) assert.ok(list.includes(o) || !players.has(o), `Sioux Falls is offered with ${o}`);
      if (q.correctAnswer === 'Dallas Cowboys') assert.ok(options.every((o) => T.answerKind(o) === 'team'), 'a team still gets teams');
      if (q.correctAnswer === '2021') assert.ok(options.every((o) => /^\d{4}$/.test(o)), 'a year still gets years');
    }
  };
  for (const list of [answers, ['Pizza', '12th Man', 'Sioux Falls'], ['Pizza', '2021', '2022', '2023'], ['Sioux Falls', 'Dallas Cowboys', 'Green Bay Packers', '7']]) {
    noWrong(list);
    for (const q of T.getActiveCategories().find((c) => c.id === C.CUSTOM_COLUMN_ID)!.clues) optionsOf(q, list);
  }
  noWrong(answers);
  for (let g = 0; g < 10; g++) for (const q of T.createFullGameSession('MEDIUM').round1Board.find((c) => c.id === C.CUSTOM_COLUMN_ID)!.clues) optionsOf(q, answers);
}
console.log('ok   a sheet without wrong answers still gives every clue a set of choices');

T.setCustomColumn(null);
assert.ok(!T.createFullGameSession('MEDIUM').round1Board.some((c) => c.id === C.CUSTOM_COLUMN_ID));
console.log('ok   removing the column takes it off the board');
