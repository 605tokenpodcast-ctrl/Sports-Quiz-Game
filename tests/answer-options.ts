// Checks every question in the game: the 8 choices must all be the same kind of answer
// (no player name offered for a "how many" or "what year" question) and never repeat.
import { existsSync, readFileSync } from 'node:fs';
import { buildQuestionOptions } from '../triviaData';
import { getAllCompiledCategories, normalizeAnswer, answerKind, choiceKey, kindOfClue, setCustomColumn, FRANCHISE_NAMES, PEER_BANKS } from '../triviaEngine';
import { franchiseKey, learnTeams, People, samePerson } from '../scripts/choices';

// Load the nflverse bank the same way the game does, without fetch.
const bank = JSON.parse(readFileSync(new URL('../public/questions/nfl.json', import.meta.url), 'utf8'));
(globalThis as any).fetch = async () => ({ ok: true, json: async () => bank });
const { loadExternalQuestionBank } = await import('../triviaEngine');
await loadExternalQuestionBank();

const hasLetters = (s: string) => /[A-Za-z]{2,}/.test(s);
const handWritten = (cat: string) => /^nfl_(legends_lore|greatest_hits|said_it|nickname_game)$/.test(cat);
const TEAMS = [...PEER_BANKS.nfl_teams, 'Los Angeles Chargers', 'Atlanta Falcons', 'Carolina Panthers', 'Cincinnati Bengals', 'Cleveland Browns', 'Houston Texans', 'Jacksonville Jaguars', 'New York Giants', 'New York Jets', ...FRANCHISE_NAMES.flat()];
const numericLike = (s: string) => /\d/.test(s) && !hasLetters(s);

let checked = 0;
let fewer = 0;
const problems: string[] = [];
for (const cat of getAllCompiledCategories()) {
  for (const clue of cat.clues) {
    const opts = buildQuestionOptions(clue, 'HARD');
    checked++;
    if (!opts.includes(clue.correctAnswer)) problems.push(`${cat.title}: answer missing for "${clue.clue}"`);
    if (new Set(opts.map(normalizeAnswer)).size !== opts.length) problems.push(`${cat.title}: repeated option ${opts.join(' / ')}`);
    // Every clue shows 8 choices, except a draft round: a draft has 7 rounds these days, and Round 1 can't be right.
    if (opts.length < 8) {
      fewer++;
      if (!/^Round \d+$/.test(clue.correctAnswer)) problems.push(`${cat.title}: only ${opts.length} choices in 8-Choice for "${clue.clue}"`);
    }
    const keys = opts.map((o) => choiceKey(o, kindOfClue(clue)));
    if (new Set(keys).size !== opts.length) problems.push(`${cat.title}: the same person or team twice in ${opts.join(' / ')}`);
    const again = buildQuestionOptions(clue, 'HARD');
    if (again.join() !== opts.join()) problems.push(`${cat.title}: other choices the second time for "${clue.clue}"`);
    if (opts.length < 4) problems.push(`${cat.title}: only ${opts.length} options for "${clue.clue}"`);
    const wantNumber = numericLike(clue.correctAnswer);
    const odd = opts.filter((o) => numericLike(o) !== wantNumber);
    if (odd.length) problems.push(`${cat.title}: "${clue.correctAnswer}" offered with ${odd.join(', ')}`);
    // A score like 23-16 needs score options; a round like "Round 2" needs round options.
    const shape = (s: string) => s.replace(/\d+/g, '#').replace(/,/g, '');
    if (wantNumber) {
      const odd2 = opts.filter((o) => shape(o) !== shape(clue.correctAnswer) && !/^#$/.test(shape(o)) );
      if (odd2.length && shape(clue.correctAnswer) !== '#') problems.push(`${cat.title}: "${clue.correctAnswer}" offered with ${odd2.join(', ')}`);
    }
    const kind = answerKind(clue.correctAnswer);
    if (kind === 'team' || kind === 'person') {
      const clash = opts.filter((o) => answerKind(o) === (kind === 'team' ? 'person' : 'team'));
      if (clash.length) problems.push(`${cat.title}: "${clue.correctAnswer}" offered with ${clash.join(', ')}`);
    }
    if (/^Round \d+$/.test(clue.correctAnswer) && opts.some((o) => !/^Round \d+$/.test(o))) {
      problems.push(`${cat.title}: "${clue.correctAnswer}" offered with ${opts.join(', ')}`);
    }
  }
}

// The same clue has the same choices however often the bank is loaded, with or without a host's own column.
const choicesNow = () => new Map(getAllCompiledCategories().filter((c) => c.id !== 'nfl_custom_column').flatMap((c) => c.clues.map((q) => [q.id, [q.distractors, buildQuestionOptions(q, 'STANDARD')].join('|')] as const)));
const before = choicesNow();
setCustomColumn({id: 'nfl_custom_column', title: 'Ours', sport: 'NFL', description: '', entries: [
  {id: 'own_1', clue: 'He throws for us.', answer: 'Tom Brady', distractors: ['Bart Starr', 'Joe Namath', 'Dan Fouts'], difficulty: 1},
  {id: 'own_2', clue: 'We won this many.', answer: '12', distractors: [], difficulty: 1},
]});
const own = getAllCompiledCategories().find((c) => c.id === 'nfl_custom_column')!.clues;
for (const q of own) if (buildQuestionOptions(q, 'HARD').length !== 8) problems.push(`host's own column: ${buildQuestionOptions(q, 'HARD').length} choices for ${q.correctAnswer}`);
for (const [id, list] of choicesNow()) if (before.get(id) !== list) problems.push(`${id} has other choices with a host's own column loaded`);
setCustomColumn(null);
let changed = 0;
for (const [id, list] of choicesNow()) if (before.get(id) !== list) changed++;
if (changed) problems.push(`${changed} clues get other choices when the bank loads again`);

const unique = [...new Set(problems)];
if (unique.length) {
  console.error(`${unique.length} mismatched option sets:`);
  unique.slice(0, 40).forEach((p) => console.error('  ' + p));
  process.exit(1);
}
console.log(`answer options ok: ${checked} option sets checked, ${fewer} show fewer than 8 choices (draft rounds)`);

// ---- What the bank itself lists (before the game pads it) -------------------
// A bank says `choices: 'fair'` when its builder ran every clue through scripts/choices.ts. An older
// bank is only measured, not held to it.
const fair = bank.choices === 'fair';
const problemsHere: string[] = [];
const entries: {cat: string; e: any}[] = bank.categories.flatMap((c: any) => c.entries.map((e: any) => ({cat: c.id, e})));
const percent = (n: number, of: number) => `${((100 * n) / Math.max(1, of)).toFixed(1)}%`;

// The same person or franchise twice among one clue's choices.
const twice: string[] = [];
for (const {cat, e} of entries) {
  const all: string[] = [e.answer, ...e.distractors];
  const same = (a: string, b: string) =>
    normalizeAnswer(a) === normalizeAnswer(b) || (e.kind === 'person' && samePerson(a, b)) || (e.kind === 'team' && franchiseKey(a) === franchiseKey(b));
  all.forEach((a, i) => all.slice(i + 1).forEach((b) => same(a, b) && twice.push(`${cat} ${e.id}: ${a} / ${b}`)));
}
console.log(`bank: ${twice.length} clues list a person or franchise twice`);
if (twice.length) problemsHere.push(`the same one twice: ${twice.slice(0, 5).join('; ')}`);

// The right year's (and score's, and count's) place among the sorted choices.
const value = (s: string) => (/^\d+-\d+$/.test(s) ? s.split('-').reduce((sum, n) => sum + Number(n), 0) : Number(s.replace(/,/g, '')));
for (const kind of ['year', 'score', 'number']) {
  const some = entries.filter(({e}) => e.kind === kind);
  for (const shown of [7, 3]) {
    const places = new Array(shown + 1).fill(0);
    for (const {e} of some) places[e.distractors.slice(0, shown).filter((d: string) => value(d) < value(e.answer)).length]++;
    const most = Math.max(...places);
    console.log(`bank: the right ${kind}'s place among ${shown + 1} choices, lowest to highest: ${places.join(' ')} (most ${percent(most, some.length)} of ${some.length})`);
    // A count is asked only of 15-win and one-win teams, which sit at the ends of what a season allows.
    // There are only 27 scores, so chance alone can put 11 of them in one place.
    const limit = kind === 'score' ? 0.5 : 0.4;
    if (kind !== 'number' && some.length >= 20 && most > limit * some.length) problemsHere.push(`the right ${kind} is in the same place in ${percent(most, some.length)} of clues`);
  }
  if (kind === 'year') {
    const thisYear = new Date(bank.generatedAt).getFullYear();
    const off = some.filter(({cat, e}) => !handWritten(cat) && e.distractors.some((d: string) => Number(d) > thisYear || Number(d) < 1920 || Math.abs(Number(d) - Number(e.answer)) > 10));
    if (off.length) problemsHere.push(`${off.length} year clues offer a year that can't be: ${off[0].e.clue}`);
  }
}

// People: the same position group and the same era as the answer. The builder leaves who played what
// and when in .cache, so this part only runs where a bank was just built.
const peopleFile = new URL('../.cache/choice-people.json', import.meta.url);
if (existsSync(peopleFile)) {
  const saved = JSON.parse(readFileSync(peopleFile, 'utf8'));
  learnTeams([...TEAMS]);
  const people = new People(saved.all, saved.coached);
  const season = Number(bank.dataThrough.slice(0, 4));
  let clues = 0, wrongAnswers = 0, bad = 0;
  const unfit: string[] = [];
  for (const {cat, e} of entries) {
    if (e.kind !== 'person' || handWritten(cat)) continue;
    const facts = {clue: e.clue, categoryId: cat, season};
    const s = people.subject(facts, e.answer);
    if (!s) {
      unfit.push(`${cat}: ${e.answer} is not in the data`);
      clues++;
      continue;
    }
    clues++;
    const out = e.distractors.filter((d: string) => {
      const p = people.find(d, s.groups, s.seasons);
      return !p || !people.fits(facts, s, p);
    });
    wrongAnswers += e.distractors.length;
    bad += out.length;
    if (out.length) unfit.push(`${cat} ${e.id} ${e.answer} (${s.groups.join('/')}, from ${s.who.first}): ${out.join(', ')}`);
  }
  console.log(`bank: ${unfit.length} of ${clues} person clues (${percent(unfit.length, clues)}) list someone of another position or era; ${bad} of ${wrongAnswers} wrong answers`);
  if (fair) unfit.forEach((u) => console.log(`  ${u}`));
  if (unfit.length > 0.05 * clues) problemsHere.push(`only ${percent(clues - unfit.length, clues)} of person clues have fair wrong answers`);
} else {
  console.log('bank: positions and eras not checked (build the bank first: npx tsx scripts/build-nfl-questions.ts --offline)');
}
if (problemsHere.length) {
  console.log(`${fair ? 'FAIL' : 'bank from an older builder, not held to it'}:\n  ${problemsHere.join('\n  ')}`);
  if (fair) process.exit(1);
}
