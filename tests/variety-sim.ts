// A fast cut-down of the 100-game simulation: one group plays four games a week on one host
// device (two a night, Fridays and Tuesdays, from 25 Dec 2026), 70 full and 30 short games, and
// opens every tile. It deals with the real engine on the real bank, marks clues seen the way the
// controller does, and measures what makes game nights feel different: column rotation, how
// evenly the bank is used, repeats, the two current columns, tile levels, how often one team or
// one player comes up, and clues that give another clue away. It fails when a target is missed.
// Usage: npx tsx tests/variety-sim.ts      (fixed seed; SIM_SEED=7 tries another, SIM_GAMES=40 a shorter run)
import {readFileSync} from 'node:fs';

// ---- Seeded randomness and a clock we can move ---------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SEED = Number(process.env.SIM_SEED ?? 20261225);
const GAMES = Number(process.env.SIM_GAMES ?? 100);
Math.random = mulberry32(SEED);
const START = new Date(2026, 11, 25, 20, 0, 0).getTime(); // Friday 25 Dec 2026, 8 pm
let NOW = START;
Date.now = () => NOW;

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
await T.loadExternalQuestionBank();
const {countLadders} = await import('../triviaEngine');
type Clue = import('../triviaData').QuestionClue;
type Column = import('../triviaData').TriviaCategory;

// ---- The bank -------------------------------------------------------------------------------
const CATS = T.getActiveCategories();
const ALL: Clue[] = CATS.flatMap((c) => c.clues);
const CURRENT = new Set<string>(Object.values(T.CURRENT_CATEGORY_IDS));
const ORDINARY = CATS.filter((c) => !CURRENT.has(c.id));
const isCollegeColumn = (id = '') => id.startsWith('nfl_colleges_');
const SCHOOLS = new Set(CATS.filter((c) => isCollegeColumn(c.id)).flatMap((c) => c.clues.map((q) => q.correctAnswer)));
// Answers shaped like a name that are not a person (plays, games, defenses).
const NOT_A_PERSON = new Set([
  'Steel Curtain', 'Purple People Eaters', 'Fearsome Foursome', 'Orange Crush', 'Doomsday Defense', 'No-Name Defense', 'Killer Bees',
  'The Hogs', 'Electric Company', 'American Professional Football Association', 'Air Coryell', 'Immaculate Reception', 'The Catch',
  'The Drive', 'Holy Roller', 'Music City Miracle', 'The Tackle', 'Tuck Rule', 'Helmet Catch', 'Philly Special', 'Minneapolis Miracle',
  'Beast Quake', 'Fail Mary', 'Monday Night Miracle', 'River City Relay', 'Mile High Miracle',
]);
type Kind = 'person' | 'team' | 'school' | 'name' | 'number';
const kindOf = (q: Clue): Kind => {
  const k = T.answerKind(q.correctAnswer);
  if (isCollegeColumn(q.categoryId) || (q.categoryId === 'nfl_common_thread' && SCHOOLS.has(q.correctAnswer))) return 'school';
  if (k === 'team') return 'team';
  if (k === 'person') return NOT_A_PERSON.has(q.correctAnswer) ? 'name' : 'person';
  if (k === 'other') return /^Round \d+$/.test(q.correctAnswer) ? 'number' : 'name';
  return 'number';
};
const SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;
/** A person's name without "Jr." or "III", the way a clue about someone else would write it. */
const plainName = (answer: string) => {
  const w = answer.trim().split(/\s+/);
  while (w.length > 2 && SUFFIX.test(w[w.length - 1])) w.pop();
  return w.join(' ');
};
const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const names = (text: string, phrase: string) => words(phrase).trim().length >= 3 && words(text).includes(words(phrase));

// ---- Tags over the whole bank (no games needed) ---------------------------------------------
const schoolKeys = new Set([...SCHOOLS].map((s) => T.personKey(s)));
const schoolAsPerson = ALL.filter((q) => (q.people ?? []).some((p) => schoolKeys.has(p))).length;
const personKeys = new Set(ALL.filter((q) => kindOf(q) === 'person').map((q) => T.personKey(q.correctAnswer)));
let possessiveMissed = 0;
for (const q of ALL) {
  for (const m of q.clue.matchAll(/([A-Z][A-Za-z.\-]+(?: [A-Z][A-Za-z.\-]+){1,2})['\u2019]s\b/g)) {
    const w = m[1].split(' ');
    if (w.some((_, i) => i + 2 <= w.length && personKeys.has(T.personKey(w.slice(i).join(' '))) && !(q.subjects ?? []).includes(T.personKey(w.slice(i).join(' '))))) possessiveMissed++;
  }
}
const finalsUntagged = T.FINAL_SHOWDOWN_QUESTIONS.filter((q) => kindOf(q) === 'person' && !(q.people ?? []).length).length;

// ---- The games ------------------------------------------------------------------------------
interface Tile {game: number; round: 1 | 2 | 3; cat: string; id: string; level: number; target: number; answer: string; kind: Kind; seenBefore: boolean; heldBack: boolean; people: string[]}
const tiles: Tile[] = [];
const gameColumns: string[][] = [];
const shownOn = new Map<string, number>(); // clue id -> the day it was last shown
const giveaways: string[] = [];
const sameAnswerTwice: string[] = [];
const wrongShape: string[] = [];
const offLevelWithCloser: string[] = [];
const lengths: ('FULL' | 'SHORT')[] = Array.from({length: GAMES}, (_, i) => (i < Math.round(GAMES * 0.7) ? 'FULL' : 'SHORT'));
for (let i = lengths.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [lengths[i], lengths[j]] = [lengths[j], lengths[i]];
}

const started = performance.now();
for (let n = 1; n <= GAMES; n++) {
  const night = Math.floor((n - 1) / 2);
  const day = Math.floor(night / 2) * 7 + (night % 2 ? 4 : 0);
  NOW = START + day * 86400000 + ((n - 1) % 2 ? 75 * 60000 : 0);
  T.setDealDate(new Date(NOW));
  const length = lengths[n - 1];
  const layout = T.BOARD_LAYOUTS[length];
  const session = T.dealWith(null, () => T.createFullGameSession('MEDIUM', length, 0));
  const boards: Column[][] = [session.round1Board, session.round2Board];
  gameColumns.push(boards.flat().map((c) => c.id));

  // The deal, as the group will see it.
  const dealt: {q: Clue; round: 1 | 2 | 3; target: number; cat: string}[] = [];
  boards.forEach((board, b) => {
    if (board.length !== layout.categories) wrongShape.push(`game ${n} round ${b + 1}: ${board.length} columns`);
    if (new Set(board.map((c) => T.categoryFamily(c.id))).size !== board.length) wrongShape.push(`game ${n} round ${b + 1}: two columns of one family`);
    for (const col of board) {
      if (col.clues.length !== layout.difficulties.length) wrongShape.push(`game ${n} ${col.id}: ${col.clues.length} clues`);
      col.clues.forEach((q, row) => {
        if (q.value !== layout.values[b === 0 ? 'ROUND_1' : 'ROUND_2'][row]) wrongShape.push(`game ${n} ${col.id} row ${row}: $${q.value}`);
        if (row > 0 && q.difficulty < col.clues[row - 1].difficulty) wrongShape.push(`game ${n} ${col.id}: levels ${col.clues.map((c) => c.difficulty).join('')} do not rise`);
        dealt.push({q, round: (b + 1) as 1 | 2, target: layout.difficulties[row], cat: col.id});
      });
    }
  });
  if (new Set(gameColumns[n - 1].map(T.categoryType)).size !== gameColumns[n - 1].length) wrongShape.push(`game ${n}: two columns of one type`);
  dealt.push({q: session.finalClue, round: 3, target: 5, cat: 'final'});

  const inGame = new Set<string>();
  for (const {q} of dealt) T.markClueUsed(q, inGame);
  const answers = new Map<string, Clue>();
  for (const {q, round, target, cat} of dealt) {
    const last = shownOn.get(q.id);
    tiles.push({game: n, round, cat, id: q.id, level: q.difficulty, target, answer: q.correctAnswer, kind: kindOf(q), seenBefore: last !== undefined, heldBack: T.isRecentlySeen(q.id), people: q.people ?? []});
    const key = T.normalizeAnswer(q.correctAnswer);
    if (answers.has(key)) sameAnswerTwice.push(`game ${n}: ${q.correctAnswer} (${answers.get(key)!.id}, ${q.id})`);
    answers.set(key, q);
    // A tile two or more levels off its row, although the column had a fresh clue nearer the row's level that no other clue in the game ruled out.
    if (round < 3 && Math.abs(q.difficulty - target) >= 2) {
      const column = CATS.find((c) => c.id === cat)!;
      const closer = column.clues.find((o) => Math.abs(o.difficulty - target) < Math.abs(q.difficulty - target) && !T.isRecentlySeen(o.id) && !T.clueOverlaps(o, inGame));
      if (closer) offLevelWithCloser.push(`game ${n} ${cat}: level ${q.difficulty} on a level ${target} tile, level ${closer.difficulty} was free (${closer.id})`);
    }
    // A clue that names the answer of another clue in the same game.
    for (const other of dealt) {
      if (other.q === q) continue;
      const k = kindOf(other.q);
      const named = k === 'person' ? names(q.clue, plainName(other.q.correctAnswer)) : k === 'name' && other.q.correctAnswer.length >= 5 && names(q.clue, other.q.correctAnswer);
      if (named) giveaways.push(`game ${n}: ${q.id} "${q.clue}" names ${other.q.correctAnswer}, the answer of ${other.q.id}`);
    }
  }

  // Play it: every tile is opened, some top tiles get a go-for-two follow-up, then the Final.
  const show = (q: Clue) => {
    T.markQuestionsSeen([q.id]);
    if (q.people?.length) T.markCluePeopleSeen(q);
    shownOn.set(q.id, day);
  };
  const played: Clue[] = [];
  let remembered = false;
  for (const board of boards) {
    for (const col of board) {
      for (const q of col.clues) {
        show(q);
        if (!remembered) T.rememberGameColumns(boards.flat().map((c) => c.id));
        remembered = true;
        played.push(q);
      }
      if (Math.random() < 0.28) {
        const followUp = T.goForTwoClue(col.clues[col.clues.length - 1], boards.flat().flatMap((c) => c.clues).concat(played), Math.random);
        if (followUp) {
          show(followUp);
          played.push(followUp);
        }
      }
    }
  }
  T.markQuestionsSeen([session.finalClue.id]);
  shownOn.set(session.finalClue.id, day);
}
const seconds = (performance.now() - started) / 1000;

// ---- The numbers ----------------------------------------------------------------------------
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
const board = tiles.filter((t) => t.round < 3);
const rest = board.filter((t) => !CURRENT.has(t.cat));
const short = (id: string) => id.replace(/^nfl_/, '');
const failures: string[] = [];
const line = (ok: boolean | null, text: string) => {
  console.log(`${ok === null ? '    ' : ok ? 'ok  ' : 'FAIL'} ${text}`);
  if (ok === false) failures.push(text);
};
console.log(`${GAMES} games (${lengths.filter((l) => l === 'FULL').length} full, ${GAMES - lengths.filter((l) => l === 'FULL').length} short), seed ${SEED}, ${ALL.length} clues in ${CATS.length} columns, ${seconds.toFixed(1)} s`);
line(wrongShape.length === 0, `boards: every round has its columns, clues and values, one column per family and type, levels rising down a column${wrongShape.length ? `: ${wrongShape.length} faults, first: ${wrongShape[0]}` : ''}`);
line(sameAnswerTwice.length === 0, `no answer twice in one game${sameAnswerTwice.length ? `: ${sameAnswerTwice.length}, first: ${sameAnswerTwice[0]}` : ''}`);

// A. Column rotation
console.log('\nA. Column rotation');
const freq = new Map<string, number[]>(ORDINARY.map((c) => [c.id, []]));
gameColumns.forEach((ids, g) => ids.forEach((id) => freq.get(id)?.push(g + 1)));
const longestRun = (games: number[]) => {
  let best = 0;
  let run = 0;
  games.forEach((g, i) => {
    run = i && g === games[i - 1] + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  });
  return best;
};
const runs = [...freq].map(([id, games]) => [id, longestRun(games)] as const).sort((a, b) => b[1] - a[1]);
line(runs[0][1] <= 2, `longest run of games in a row with the same column: ${runs.slice(0, 4).map(([id, r]) => `${short(id)} ${r}`).join(', ')} (target: 2 at most)`);
const backToBack = gameColumns.slice(1).map((ids, i) => ids.filter((id) => !CURRENT.has(id) && gameColumns[i].includes(id)).length);
line(null, `columns back from the game before: ${backToBack.reduce((a, b) => a + b, 0)} in ${GAMES - 1} games (most in one game: ${Math.max(...backToBack)})`);
const byFreq = [...freq].map(([id, games]) => [id, games.length] as const).sort((a, b) => b[1] - a[1]);
const scale = GAMES / 100;
// Three games need 33 to 36 columns and only 26 kinds may share a board, so the two-game rest gives way now and then.
line(byFreq[0][1] <= 42 * scale, `most-used column: ${byFreq.slice(0, 4).map(([id, f]) => `${short(id)} ${f}`).join(', ')} (target: 42 of 100 at most)`);
// A column is asked for what its levels can give: one with at least eight fair ladders (every tile
// from two levels easier to one harder than its row; the full game's five rows, side by side, from
// all its clues) has to come up. One with fewer runs out of clues for some row, and one with none is
// dealt only when nothing else can fill the board: those are listed, for whoever writes the clues.
const size = new Map(CATS.map((c) => [c.id, c.clues.length]));
const levelCounts = (c: Column) => [0, 1, 2, 3, 4, 5].map((level) => c.clues.filter((q) => q.difficulty === level).length);
const fairLadders = (c: Column, length: 'FULL' | 'SHORT') => countLadders(levelCounts(c), T.BOARD_LAYOUTS[length].difficulties);
const able = new Set(ORDINARY.filter((c) => fairLadders(c, 'FULL') >= 8).map((c) => c.id));
const ableByFreq = byFreq.filter(([id]) => able.has(id)).reverse();
line(ableByFreq[0][1] >= 10 * scale, `least-used of the ${able.size} columns with 8 or more fair ladders: ${ableByFreq.slice(0, 5).map(([id, f]) => `${short(id)} ${f} (${size.get(id)} clues)`).join(', ')} (target: 10 of 100 at least)`);
/** The rows a column has fewer than eight clues for, with the levels that fit them. */
const missing = (c: Column) =>
  T.BOARD_LAYOUTS.FULL.difficulties
    .map((row) => ({row, from: Math.max(1, row - 2), to: Math.min(5, row + 1)}))
    .map(({row, from, to}) => ({row, from, to, n: levelCounts(c).slice(from, to + 1).reduce((x, y) => x + y, 0)}))
    .filter(({n}) => n < 8)
    .map(({row, from, to, n}) => `row ${row} takes levels ${from}-${to}: ${n} clues`)
    .join('; ');
for (const [title, wanted] of [['cannot be dealt fairly at all', (n: number) => n === 0], ['fewer than 8 fair ladders', (n: number) => n > 0 && n < 8]] as const) {
  const listed = CATS.filter((c) => wanted(fairLadders(c, 'FULL')));
  console.log(`     ${title}:${listed.length ? '' : ' none'}`);
  for (const c of listed) {
    console.log(`       ${short(c.id)}: levels 1-5 ${levelCounts(c).slice(1).join('/')}, ${fairLadders(c, 'FULL')} full and ${fairLadders(c, 'SHORT')} short ladders, dealt in ${gameColumns.filter((ids) => ids.includes(c.id)).length} games; ${missing(c) || 'its rows compete for the same clues'}`);
  }
}
console.log(`     games per column: ${byFreq.map(([id, f]) => `${short(id)} ${f}`).join(', ')}`);

// B. The whole bank, evenly
console.log('\nB. Using the whole bank');
const firstRepeat = rest.find((t) => t.seenBefore);
const firstHeld = rest.find((t) => t.heldBack);
line(!firstRepeat || firstRepeat.game > 50 * scale, `first repeated clue outside the current columns: ${firstRepeat ? `game ${firstRepeat.game} (${short(firstRepeat.cat)})` : 'none'} (target: later than game 50)`);
line(!firstHeld, `first clue repeated inside the 90-day hold-back, outside the current columns: ${firstHeld ? `game ${firstHeld.game} (${short(firstHeld.cat)}), ${rest.filter((t) => t.heldBack).length} in all` : 'none'}`);
// Under 15% in games 76-100 can't be had together with the rotation: at 35 games a column and one
// draft or college column a board, the bank has about 970 columns' worth of clues to give without
// a repeat, and 100 games deal about 1,090. The target is what the rules leave room for.
for (const [a, b] of [[1, 25], [26, 50], [51, 75], [76, 100]]) {
  const seg = rest.filter((t) => t.game >= a * scale && t.game <= b * scale);
  const share = seg.filter((t) => t.seenBefore).length / (seg.length || 1);
  line(a === 76 ? share < 0.52 : null, `games ${a}-${b}: ${pct(seg.filter((t) => t.seenBefore).length, seg.length)} of tiles seen before, ${pct(seg.filter((t) => t.heldBack).length, seg.length)} inside the hold-back${a === 76 ? ' (target: under 52% seen before)' : ''}`);
}
const shown = new Set(shownOn.keys());
const usedShare = ORDINARY.map((c) => [c.id, c.clues.filter((q) => shown.has(q.id)).length / c.clues.length] as const).sort((a, b) => a[1] - b[1]);
line(null, `clues shown: ${shown.size} of ${ALL.length}; least-used columns: ${usedShare.slice(0, 4).map(([id, s]) => `${short(id)} ${Math.round(s * 100)}%`).join(', ')}; most-used: ${usedShare.slice(-4).reverse().map(([id, s]) => `${short(id)} ${Math.round(s * 100)}%`).join(', ')}`);

// C. The current columns
console.log('\nC. The current columns');
for (const id of CURRENT) {
  const t = board.filter((x) => x.cat === id);
  const held = t.filter((x) => x.heldBack).length;
  line(held === 0, `${short(id)}: on ${new Set(t.map((x) => x.game)).size} of ${GAMES} boards, ${new Set(t.map((x) => x.id)).size} of its ${size.get(id)} clues dealt, ${held} tiles repeated inside the hold-back (target: 0)`);
}

// D. The Round 1 reserve
console.log('\nD. Round 1 and the Season So Far column');
const teams = [...new Set(ALL.filter((q) => kindOf(q) === 'team' && !CURRENT.has(q.categoryId ?? '')).map((q) => q.correctAnswer))];
const round1Teams = new Set(board.filter((t) => t.round === 1 && t.kind === 'team').map((t) => t.answer));
const common = teams.filter((team) => ALL.filter((q) => q.correctAnswer === team).length >= 20);
const shutOut = common.filter((team) => !round1Teams.has(team));
line(shutOut.length === 0, `teams never a Round 1 answer (of the ${common.length} with 20 or more clues): ${shutOut.join(', ') || 'none'} (target: none)`);

// E. Tags
console.log('\nE. One clue must not give another away');
line(giveaways.length === 0, `clues naming the answer of another clue in the same game: ${giveaways.length} in ${new Set(giveaways.map((g) => g.split(':')[0])).size} games (target: 0)`);
for (const g of giveaways.slice(0, 3)) console.log(`     ${g}`);
line(possessiveMissed === 0, `names before 's left untagged: ${possessiveMissed} (target: 0)`);
line(schoolAsPerson === 0, `clues tagging a school as a person: ${schoolAsPerson} (target: 0)`);
line(finalsUntagged === 0, `hand-written Finals about a person with no people tag: ${finalsUntagged} of ${T.FINAL_SHOWDOWN_QUESTIONS.length} (target: 0)`);

// F. Ladders
console.log('\nF. Tile levels');
const TOO_EASY_SHARE = 0.03;
const off = board.filter((t) => t.level !== t.target);
line(null, `tiles off their row's level: ${off.length} of ${board.length} (${pct(off.length, board.length)})`);
const tooHard = off.filter((t) => t.level - t.target >= 2);
const tooEasy = off.filter((t) => t.target - t.level >= 2);
line(tooHard.length < board.length * 0.01, `tiles two or more levels too hard: ${tooHard.length} (${pct(tooHard.length, board.length)}) (target: under 1%)`);
// 1.1% to 1.6% over 80 seeds on the bank of 7,937 clues; the target leaves room for a weekly rebuild.
// The check below shows that each of these is the closest clue its column had. Fewer would mean
// leaving off the columns with few or no hard clues (Division Champs, Stars of Today ...).
line(tooEasy.length < board.length * TOO_EASY_SHARE, `tiles two or more levels too easy: ${tooEasy.length} (${pct(tooEasy.length, board.length)}), three or more: ${tooEasy.filter((t) => t.target - t.level >= 3).length} (target: under ${100 * TOO_EASY_SHARE}%)`);
const easyBy = new Map<string, number>();
for (const t of tooEasy) easyBy.set(t.cat, (easyBy.get(t.cat) ?? 0) + 1);
line(null, `where the too easy ones are: ${[...easyBy].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${short(id)} ${n}`).join(', ')}`);
line(offLevelWithCloser.length === 0, `tiles two or more levels off while the column had a fresh clue at a closer level: ${offLevelWithCloser.length} (target: 0)`);
for (const o of offLevelWithCloser.slice(0, 3)) console.log(`     ${o}`);

// G. Answers
console.log('\nG. The same answers and people');
const gamesWith = (pick: (t: Tile) => string | undefined) => {
  const out = new Map<string, Set<number>>();
  for (const t of tiles) {
    const k = pick(t);
    if (k) (out.get(k) ?? out.set(k, new Set()).get(k)!).add(t.game);
  }
  return [...out].map(([k, g]) => [k, g.size] as const).sort((a, b) => b[1] - a[1]);
};
const teamGames = gamesWith((t) => (t.kind === 'team' ? t.answer : undefined));
line(teamGames[0][1] <= 72 * scale, `teams as an answer, games out of ${GAMES}: ${teamGames.slice(0, 5).map(([k, g]) => `${k} ${g}`).join(', ')} (target: about 70 at most)`);
const personGames = gamesWith((t) => (t.kind === 'person' ? t.answer : undefined));
const brady = personGames.find(([k]) => k === 'Tom Brady')?.[1] ?? 0;
const bradyKey = T.personKey('Tom Brady');
const bradyNamed = new Set(tiles.filter((t) => t.people.includes(bradyKey) || t.answer === 'Tom Brady').map((t) => t.game)).size;
line(brady < 15 * scale, `Tom Brady: the answer in ${brady} games, the answer or named in a clue in ${bradyNamed} (target: the answer in under 15)`);
line(null, `people most often the answer: ${personGames.slice(0, 6).map(([k, g]) => `${k} ${g}`).join(', ')}`);
const again = (gap: number) => {
  let count = 0;
  const last = new Map<string, number>();
  for (const t of tiles) {
    if (t.kind !== 'team') continue;
    if (last.has(t.answer) && t.game - last.get(t.answer)! === gap) count++;
    last.set(t.answer, t.game);
  }
  return count;
};
line(null, `team answers back from the game before: ${again(1)} of ${tiles.filter((t) => t.kind === 'team').length} team tiles`);

console.log(failures.length ? `\n${failures.length} target(s) missed` : '\nevery target met');
process.exit(failures.length ? 1 : 0);
