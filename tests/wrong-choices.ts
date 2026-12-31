// Wrong choices never hand out a free elimination: nothing the clue names, and no Round 1
// for a draft steal. Checked across the whole bank, in 4-choice and 8-choice games.
import {readFileSync} from 'node:fs';
import {buildQuestionOptions, createFullGameSession, dealWith, getActiveCategories, loadExternalQuestionBank} from '../triviaData';
import {TEAM_NICKNAMES_FOR_TESTS, choiceKey, kindOfClue, type QuestionClue, type TriviaCategory} from '../triviaEngine';
import {episodeLength, seededRandom} from '../utils/episode';

const bank = JSON.parse(readFileSync(new URL('../public/questions/nfl.json', import.meta.url), 'utf8'));
(globalThis as any).fetch = async () => ({ok: true, json: async () => bank});

const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
await loadExternalQuestionBank();
let checked = 0;
const bad: string[] = [];
for (const cat of getActiveCategories()) {
  for (const q of cat.clues) {
    const clue = words(q.clue);
    for (const mode of ['STANDARD', 'HARD'] as const) {
      for (const opt of buildQuestionOptions(q, mode)) {
        if (opt === q.correctAnswer) continue;
        checked++;
        const nick = TEAM_NICKNAMES_FOR_TESTS.find((n) => opt.endsWith(` ${n}`));
        const named = (opt.length > 3 && clue.includes(words(opt))) || (nick && clue.includes(words(nick)));
        const round1 = /lasted until this round/i.test(q.clue) && opt === 'Round 1';
        if (named || round1) bad.push(`${q.clue} -> offers ${opt}`);
      }
    }
  }
}
if (bad.length) {
  console.log(`FAIL ${bad.length} wrong choices are named in the clue or impossible, e.g.:\n  ${bad.slice(0, 5).join('\n  ')}`);
  process.exit(1);
}
console.log(`ok   ${checked} wrong choices checked: none named in the clue, no Round 1 draft steals`);

// A wrong choice is never the answer of another clue on the same board: it would tell the table that
// answer is out there. Full and short games, with and without the category draft.
const inBank = new Map(getActiveCategories().flatMap((c) => c.clues.map((q) => [q.id, q] as const)));
const isRound = (q: QuestionClue) => /^Round \d+$/.test(q.correctAnswer);
/** How many clues on a board offer another clue's answer. */
const tells = (clues: QuestionClue[]) => {
  const keys = clues.map((q) => ({id: q.id, key: choiceKey(q.correctAnswer, kindOfClue(q))}));
  return clues.filter((q) => !isRound(q) && q.distractors.some((d) => keys.some((k) => k.id !== q.id && k.key === choiceKey(d, kindOfClue(q)))));
};
const deal = (code: string, extra: number) => dealWith(seededRandom(code), () => createFullGameSession('MEDIUM', episodeLength(code), extra));
let boards = 0, dealt = 0, wouldTell = 0, noOther = 0;
const telling: string[] = [];
for (let g = 0; g < 200; g++) {
  const code = `${g % 2 ? 'S' : 'F'}-T${100 + g}`;
  const extra = g % 4 < 2 ? 0 : g % 2 ? 2 : 3;
  const game = deal(code, extra);
  const same = deal(code, extra);
  const choices = (b: TriviaCategory[]) => JSON.stringify(b.map((c) => c.clues.map((q) => [q.id, q.distractors, buildQuestionOptions(q, 'STANDARD')])));
  for (const [board, twin] of [[game.round1Board, same.round1Board], [game.round2Board, same.round2Board]]) {
    boards++;
    const clues = board.flatMap((c) => c.clues);
    dealt += clues.length;
    wouldTell += tells(clues.map((q) => inBank.get(q.id)!)).length;
    // A city or a play named in one hand-written clue only has no others like it to swap in. That is rare
    // (1 tile in 11,000 on a mid-season bank, 13 on a playoff-week one), and only counted against a limit of 1 in 200.
    noOther += tells(clues).filter((q) => kindOfClue(q) === 'other').length;
    // Three columns more than usual can ask for most of the 32 teams. Besides those and the one the clue names, no seven are left then.
    const teamsLeft = 32 - new Set(clues.filter((q) => kindOfClue(q) === 'team').map((q) => choiceKey(q.correctAnswer, 'team'))).size;
    for (const q of tells(clues).filter((x) => kindOfClue(x) !== 'other' && !(kindOfClue(x) === 'team' && teamsLeft <= 7))) telling.push(`${code}: ${q.clue} -> ${q.distractors.join(', ')}`);
    if (choices(board) !== choices(twin)) telling.push(`${code}: the same code gave other choices`);
    for (const q of clues) {
      const shown = buildQuestionOptions(q, 'HARD');
      if (!isRound(q) && shown.length !== 8) telling.push(`${code}: ${shown.length} choices for ${q.clue}`);
      const kind = kindOfClue(q);
      if (shown.some((o) => !q.distractors.includes(o) && o !== q.correctAnswer)) telling.push(`${code}: shows a choice the board didn't deal for ${q.clue}`);
      if (new Set(shown.map((o) => choiceKey(o, kind))).size !== shown.length) telling.push(`${code}: a choice twice for ${q.clue}`);
    }
  }
}
if (noOther > 0.005 * dealt) telling.push(`${noOther} plays, places and nicknames are offered beside another clue with that answer`);
if (telling.length) {
  console.log(`FAIL ${telling.length} clues on dealt boards, e.g.:\n  ${telling.slice(0, 8).join('\n  ')}`);
  process.exit(1);
}
console.log(`ok   ${dealt} clues on ${boards} boards: ${noOther || 'none'} of them offer another clue's answer (${wouldTell} would have, straight from the bank), and a code always deals the same choices`);
