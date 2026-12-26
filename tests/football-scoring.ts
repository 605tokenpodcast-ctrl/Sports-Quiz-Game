// Football scoring: pick-six pays 1.5x after a rival's miss, and go for two finds a follow-up at the same level.
// Usage: npm run test:football
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {ActiveClueState} from '../game/types';

type OptionalKeys<T> = {[K in keyof T]-?: object extends Pick<T, K> ? K : never}[keyof T];

const store: Record<string, string> = {};
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => (store[k] = String(v)),
  removeItem: (k: string) => delete store[k],
};
const bank = JSON.parse(readFileSync(new URL('../public/questions/nfl.json', import.meta.url), 'utf8'));
(globalThis as any).fetch = async () => ({ok: true, json: async () => bank});

const R = await import('../game/rules');
const T = await import('../triviaData');
await T.loadExternalQuestionBank();

const clue = (value: number, extra: object = {}) =>
  ({
    clue: {id: 'x', clue: 'c', correctAnswer: 'a', aliases: [], sport: 'NFL', difficulty: 5, value, category: 'Test'},
    catIndex: 0, clueIndex: 4, phase: 'ANSWERING', buzzedContestantId: 'player', buzzerLockout: {coach: false, player: false, analyst: false, player2: false},
    options: [], isBonusWager: false, bonusSelectingPlayerId: 'player', bonusWagerInput: value, bonusWagerLocked: false,
    selectedOption: null, typedInput: '', feedbackText: '', endsAt: null, leftMs: 0, ...extra,
  }) as any;

assert.equal(R.pickSixPayout(clue(400), 400), null, 'nobody missed: no bonus');
assert.equal(R.pickSixPayout(clue(400, {buzzerLockout: {coach: true, player: false, analyst: false, player2: false}}), 400), 600);
assert.equal(R.pickSixPayout(clue(1000, {isBonusWager: true, buzzerLockout: {coach: true}}), 1000), null, 'never on a Daily Double');
console.log('ok   pick-six pays 1.5x only right after someone missed');

assert.ok(R.earnsGoForTwo(clue(1000), 1000, true));
assert.ok(!R.earnsGoForTwo(clue(800), 1000, true), 'only the top-dollar row');
assert.ok(!R.earnsGoForTwo(clue(1000), 1000, false), 'AI players never go for two');
assert.ok(!R.earnsGoForTwo(clue(1000, {isBonusWager: true}), 1000, true), 'not on a Daily Double');
assert.ok(!R.earnsGoForTwo(clue(1000, {goForTwo: {who: 'player', stage: 'playing'}}), 1000, true), 'not twice in a row');
console.log('ok   go for two only after a human gets a top-dollar tile right');

// A miss costs half the tile; an ordinary miss and a Daily Double still cost all of it.
{
  const playing = clue(1500, {isBonusWager: true, goForTwo: {who: 'player', stage: 'playing'}});
  assert.equal(R.missCost(playing), 750);
  assert.equal(R.missCost(clue(1500)), 1500);
  assert.equal(R.missCost(clue(1500, {isBonusWager: true})), 1500);
  const ctx = {name: 'Ann', buzzerSeats: ['player', 'coach', 'analyst'] as any, now: 0};
  assert.ok(R.resolveAnswer(playing, 'player', false, {kind: 'player', answer: 'z'}, ctx).feedbackText.includes('(-$750)'));
  assert.ok(R.resolveAnswer(playing, 'player', true, {kind: 'player', answer: 'a'}, ctx).feedbackText.includes('+$1,500'));
}
console.log('ok   a missed go-for-two costs half of what a right one pays');

// The follow-up's clue state holds nothing of the tile before it. Every optional field is filled in on the
// tile; `satisfies` makes this list fail to type-check when a new optional field is added.
{
  const right = 'Tom Brady';
  const optional = {
    buzzMs: 900, hintsShown: 3, stakeAtBuzz: 400, pickSix: true, wrongPicks: [right, 'Joe Montana'],
    goForTwo: {who: 'player2', stage: 'offer'}, totalMs: 7000,
  } satisfies Record<OptionalKeys<ActiveClueState>, unknown>;
  const tile = clue(1000, {
    ...optional, phase: 'REVEALED', buzzedContestantId: 'player2', buzzerLockout: {coach: true, player: true, analyst: true, player2: true},
    options: ['old'], selectedOption: right, typedInput: 'brady', feedbackText: 'old', bonusWagerInput: 5, catIndex: 3, clueIndex: 4, endsAt: 1, leftMs: 1,
  });
  const next = {...tile.clue, id: 'y', correctAnswer: right, value: 1000};
  const after = R.goForTwoFollowUp(tile, next, {who: 'player2', name: 'Ann', stake: 1000, options: [right, 'Joe Montana'], clock: {endsAt: 99, leftMs: 0}});
  for (const key of Object.keys(optional)) if (key !== 'goForTwo') assert.equal((after as any)[key], undefined, `${key} is not carried over`);
  assert.deepEqual(after.goForTwo, {who: 'player2', stage: 'playing'});
  assert.ok(!after.options.some((o: string) => R.isRuledOut(o, after)), 'no choice is greyed out, least of all the right one');
  assert.ok(!Object.values(after.buzzerLockout).some(Boolean));
  assert.deepEqual([after.clue.id, after.catIndex, after.clueIndex, after.phase, after.buzzedContestantId, after.selectedOption, after.typedInput, after.endsAt], ['y', 3, 4, 'ANSWERING', 'player2', null, '', 99]);
  assert.equal(R.clueStake(after), 1000);
}
console.log('ok   nothing of the first tile leaks into the follow-up');

// Every top tile of forty deals gets a follow-up: at the same level (or one off when the column has none),
// not on the board, a new answer, and neither clue names the other's answer. Nor does it give away the answer
// of any other clue in the game, or of the Final, in its text or its choices.
const plain = (t: string) => ` ${t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const names = (text: string, q: any) => [q.correctAnswer, ...(q.aliases ?? [])].some((a: string) => plain(a).trim() && plain(text).includes(plain(a)));
let found = 0, sameColumn = 0, sameLevel = 0, tiles = 0, offered = 0;
for (let g = 0; g < 40; g++) {
  const session = T.createFullGameSession('MEDIUM' as any, (g % 2 ? 'SHORT' : 'FULL') as any);
  const boards = [session.round1Board, session.round2Board] as any[];
  const all = boards.flatMap((b: any[]) => b.flatMap((c) => c.clues)).concat(session.finalClue);
  for (const board of boards) for (const cat of board) {
    const top = cat.clues[cat.clues.length - 1];
    tiles++;
    const f = T.goForTwoClue(top, all);
    if (!f) continue;
    found++;
    assert.ok(Math.abs(f.difficulty - top.difficulty) <= 1, `never more than one level off: ${top.id} ${f.id}`);
    assert.ok(!all.some((q: any) => q.id === f.id), 'not on the board');
    assert.ok(!all.some((q: any) => T.normalizeAnswer(q.correctAnswer) === T.normalizeAnswer(f.correctAnswer)), 'not an answer on the boards');
    assert.ok(!names(top.clue, f), `the clue just played names the follow-up's answer: ${top.id} ${f.id}`);
    assert.ok(!names(f.clue, top), `the follow-up names the answer just played: ${top.id} ${f.id}`);
    for (const q of all) {
      const answer = T.normalizeAnswer(q.correctAnswer);
      assert.ok(!f.subjects?.includes(T.personKey(q.correctAnswer)) && !f.subjects?.includes(answer) && !f.mentions?.includes(answer), `"${f.clue}" gives away ${q.correctAnswer}`);
      if (T.kindOfClue(q) === 'person') assert.ok(!plain(f.clue).includes(plain(q.correctAnswer)), `"${f.clue}" names ${q.correctAnswer}`);
    }
    const kind = T.kindOfClue(f);
    assert.ok(!all.some((q: any) => T.choiceKey(q.correctAnswer, T.kindOfClue(q)) === T.choiceKey(f.correctAnswer, kind)), 'nor under another name');
    const onBoard = new Set(all.map((q: any) => T.choiceKey(q.correctAnswer, T.kindOfClue(q))));
    const options = T.buildQuestionOptions(f, 'STANDARD');
    assert.ok(options.length === 4 || /^Round/.test(f.correctAnswer), `four choices: ${options}`);
    assert.ok(options.some((o: string) => R.isRightChoice(o, f)), 'the right answer is among the choices');
    if (!/^Round/.test(f.correctAnswer) && options.some((o: string) => onBoard.has(T.choiceKey(o, kind)))) offered++;
    if (f.categoryId === top.categoryId) sameColumn++;
    if (f.difficulty === top.difficulty) sameLevel++;
  }
}
assert.equal(found, tiles, 'a follow-up for every top tile');
assert.ok(sameColumn / tiles > 0.85 && sameLevel / tiles > 0.85, `${sameColumn} from the same column, ${sameLevel} at the same level, of ${tiles}`);
assert.ok(offered / tiles < 0.01, `${offered} of ${tiles} follow-ups offer another clue's answer as a wrong choice`);
console.log(`ok   a follow-up for ${found} of ${tiles} top tiles (${sameColumn} from the same column, ${sameLevel} at the same level)`);

// With its column used up, the follow-up comes from another column at the same level; and a team's nickname counts as its name.
{
  const cats = T.getActiveCategories();
  const cat = cats.find((c: any) => c.clues.some((q: any) => q.difficulty === 4 && !q.hints))!;
  const top = cat.clues.find((q: any) => q.difficulty === 4 && !q.hints)!;
  const f = T.goForTwoClue(top, cat.clues)!;
  assert.ok(f && f.categoryId !== top.categoryId && f.difficulty === 4);
  const eagles = {...top, clue: 'He retired after beating the Eagles.', subjects: [], mentions: undefined};
  for (let i = 0; i < 300; i++) assert.notEqual(T.goForTwoClue(eagles, cat.clues)!.correctAnswer, 'Philadelphia Eagles');
}
console.log('ok   an empty column hands over to another at the same level, and nicknames count as names');

// A flagged clue never comes up as a follow-up, and one the group saw lately only when nothing else is left.
{
  const {toggleFlag} = await import('../utils/badQuestions');
  const {markShown} = await import('../utils/questionHistory');
  const cats = T.getActiveCategories();
  const near = (c: any, level: number) => c.clues.filter((q: any) => q.difficulty === level && !q.hints);
  const cat = cats.find((c: any) => near(c, 5).length > 25)!;
  const [top, ...rest] = near(cat, 5) as any[];
  const [flagged, unseen] = [rest.slice(0, 10), rest.slice(-8).map((q) => q.id)];
  flagged.forEach((q) => toggleFlag(q));
  markShown(rest.filter((q) => !unseen.includes(q.id)).map((q) => q.id));
  for (let i = 0; i < 200; i++) assert.ok(unseen.includes(T.goForTwoClue(top, [])!.id), 'a clue nobody has seen comes first');
  // Everything seen: still a follow-up, the one seen longest ago, and never a flagged one.
  const day = 86400000;
  const all = cats.flatMap((c: any) => c.clues.map((q: any) => q.id)) as string[];
  T.resetSeenQuestions();
  markShown(all, Date.now() - 5 * day);
  markShown(flagged.map((q) => q.id), Date.now() - 80 * day);
  const oldest = T.goForTwoClue(top, [])!;
  markShown([oldest.id]);
  const second = T.goForTwoClue(top, [])!;
  assert.ok(oldest && second && second.id !== oldest.id, 'the clue seen today gives way to one seen last week');
  assert.ok(![oldest, second].some((q) => flagged.some((f) => f.id === q.id)), 'a flagged clue never comes back');
  flagged.forEach((q) => toggleFlag(q));
  T.resetSeenQuestions();
}
console.log('ok   follow-ups skip flagged clues and prefer ones the group has not seen');
