// Checks the hand-written clues (scripts/data/legends.json) and the hand-written Finals
// (triviaData.ts) for the mistakes that are easy to make when writing clues by hand:
// too few or repeated wrong answers, an answer or a wrong answer named in the clue,
// a wrong answer the game would drop or accept as right, clues that are too long.
// It reads the source files, not the built bank, so it needs no rebuild.
// Usage: npx tsx tests/hand-written.ts  (add --list to print every clue by column and level)
import {readFileSync} from 'node:fs';
import {FINAL_SHOWDOWN_QUESTIONS, buildQuestionOptions, checkTypedAnswer} from '../triviaData';
import {unchecked} from '../scripts/fact-check/ledger';
import {answerAliases, answerKind, generateSmartDistractors, normalizeAnswer, sanitizeAnswerChoice, AnswerKind, QuestionClue, TEAM_NICKNAMES_FOR_TESTS} from '../triviaEngine';

interface HandClue {clue: string; answer: string; wrong: string[]; level: number; also?: string[]; kind?: AnswerKind}
interface HandColumn {id: string; title: string; description: string; clues: HandClue[]}

const file = JSON.parse(readFileSync(new URL('../scripts/data/legends.json', import.meta.url), 'utf8')) as {categories: HandColumn[]};
const problems: string[] = [];
const fail = (where: string, msg: string) => problems.push(`${where}: ${msg}`);

const MAX_CLUE_LENGTH = 220;
const MIN_PER_LEVEL = 5;
const GENERIC_LAST_WORDS = new Set(['Defense', 'Offense', 'Rule', 'Line', 'Catch', 'Play', 'Club', 'City']);
// Older clues kept as they are. The first hands over half its answer on purpose; in the others a wrong answer
// is a fair choice on the board, but so close to the right one that the typed-answer checker lets it through.
const KNOWN_GIVEAWAYS = new Set(['Air Coryell']);
const KNOWN_CLOSE_CALLS = new Set(['Helmet Catch|The Catch', 'Fail Mary|Hail Mary', 'James Harrison|James Farrior']);
const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
/** The same test the builder and the game use: a wrong answer the clue names is a free elimination. */
const namedIn = (clue: string, option: string) => {
  const nick = TEAM_NICKNAMES_FOR_TESTS.find((n) => option.endsWith(` ${n}`));
  return (option.length > 3 && words(clue).includes(words(option))) || Boolean(nick && words(clue).includes(words(nick)));
};
/** The part of an answer a clue must not give away: a person's last name, a team's nickname, or all of it. */
const giveaway = (answer: string, given?: AnswerKind): string => {
  const kind = given ?? answerKind(answer);
  if (kind === 'team') return TEAM_NICKNAMES_FOR_TESTS.find((n) => answer === n || answer.endsWith(` ${n}`)) ?? answer;
  // Two or three capitalized words read as a person's name, but "Tuck Rule" and "Doomsday Defense" are not people:
  // a clue may say "this rule" or "this defense".
  const last = answer.replace(/\s+(Jr\.|Sr\.|II|III|IV)$/, '').split(' ').pop()!;
  if (kind === 'person' && !GENERIC_LAST_WORDS.has(last)) return last;
  return answer.replace(/^The /, '');
};

function checkClue(where: string, clue: string, answer: string, wrong: string[], aliases: string[], kind?: AnswerKind) {
  if (!clue.trim() || !answer.trim()) return fail(where, 'empty clue or answer');
  if (clue.length > MAX_CLUE_LENGTH) fail(where, `clue is ${clue.length} characters (limit ${MAX_CLUE_LENGTH})`);
  if (!/[.!?]["']?$/.test(clue)) fail(where, 'clue does not end with a full stop');
  if (/\s{2,}|\s[.,]/.test(clue)) fail(where, 'stray spacing in the clue');
  if (words(clue).includes(words(giveaway(answer, kind))) && !KNOWN_GIVEAWAYS.has(answer)) fail(where, `the clue gives away "${giveaway(answer, kind)}"`);
  if (wrong.length !== 7) return fail(where, `${wrong.length} wrong answers (want 7)`);
  const seen = new Set<string>([normalizeAnswer(answer), ...aliases.map(normalizeAnswer)]);
  for (const w of wrong) {
    const n = normalizeAnswer(w);
    if (!n) fail(where, 'an empty wrong answer');
    else if (seen.has(n) && !KNOWN_CLOSE_CALLS.has(`${answer}|${w}`)) fail(where, `wrong answer "${w}" repeats the answer, an alias or another wrong answer`);
    seen.add(n);
    if (w !== sanitizeAnswerChoice(w)) fail(where, `wrong answer "${w}" has parentheses or stray spaces`);
    if (namedIn(clue, w)) fail(where, `wrong answer "${w}" is named in the clue`);
  }
  // What the game will really offer: nothing dropped for being the wrong kind of answer (a team among people).
  const offered = generateSmartDistractors(answer, 'NFL', '', wrong, clue, kind);
  if (offered.length !== wrong.length || offered.some((o, i) => o !== wrong[i])) {
    fail(where, `the game would drop ${wrong.filter((w) => !offered.includes(w)).join(', ') || 'or reorder a wrong answer'}`);
  }
  // In typed and spoken modes a wrong answer must not be close enough to count as right.
  const asClue: QuestionClue = {id: where, category: '', value: 0, clue, correctAnswer: answer, distractors: wrong, aliases, sport: 'NFL', difficulty: 3, kind};
  for (const w of wrong) if (checkTypedAnswer(w, asClue) && !KNOWN_CLOSE_CALLS.has(`${answer}|${w}`)) fail(where, `typing the wrong answer "${w}" would count as right`);
  for (const mode of ['STANDARD', 'HARD'] as const) {
    const options = buildQuestionOptions(asClue, mode);
    if (options.length !== (mode === 'HARD' ? 8 : 4) || !options.includes(sanitizeAnswerChoice(answer))) fail(where, `${mode} shows ${options.length} options`);
  }
}

// ---- The hand-written columns ----------------------------------------------
const list = process.argv.includes('--list');
const columnIds = new Set<string>();
for (const col of file.categories) {
  if (!/^[a-z][a-z0-9_]*$/.test(col.id) || columnIds.has(col.id)) fail(col.id, 'column id must be unique lower_snake_case');
  columnIds.add(col.id);
  if (!col.title.trim() || !col.description.trim()) fail(col.id, 'column needs a title and a description');
  const keys = new Set<string>();
  const texts = new Set<string>();
  const levels = [0, 0, 0, 0, 0];
  for (const c of col.clues) {
    const where = `${col.title} "${c.clue.slice(0, 50)}..."`;
    if (![1, 2, 3, 4, 5].includes(c.level)) {
      fail(where, `level ${c.level} is not 1 to 5`);
      continue;
    }
    levels[c.level - 1]++;
    // The builder makes a clue's id from its answer and the first 24 characters of the clue: two alike would collapse into one.
    const key = `${c.answer}_${c.clue.slice(0, 24)}`;
    if (keys.has(key)) fail(where, 'same answer and same first 24 characters as another clue in this column');
    keys.add(key);
    if (texts.has(c.clue)) fail(where, 'the same clue twice');
    texts.add(c.clue);
    for (const a of c.also ?? []) if (a !== a.toLowerCase().trim()) fail(where, `also "${a}" should be lower case`);
    checkClue(where, c.clue, c.answer, c.wrong, answerAliases(sanitizeAnswerChoice(c.answer), [c.answer, ...(c.also ?? [])]), c.kind);
  }
  levels.forEach((n, i) => {
    if (n < MIN_PER_LEVEL) fail(col.title, `only ${n} clues at level ${i + 1} (want at least ${MIN_PER_LEVEL})`);
  });
  console.log(`  ${col.title.padEnd(20)} ${String(col.clues.length).padStart(4)} clues  (levels 1-5: ${levels.join('/')})`);
  if (list) for (let level = 1; level <= 5; level++) for (const c of col.clues.filter((x) => x.level === level)) console.log(`    L${level} ${c.answer.padEnd(28)} ${c.clue}`);
}

// The same fact asked twice, anywhere in the file: same answer and nearly the same words.
const all = file.categories.flatMap((col) => col.clues.map((c) => ({col: col.title, ...c})));
const content = (s: string) => new Set(words(s).split(' ').filter((w) => w.length > 3 && !['this', 'that', 'with', 'from', 'were', 'team', 'known', 'named', 'after'].includes(w)));
for (let i = 0; i < all.length; i++) {
  for (let j = i + 1; j < all.length; j++) {
    if (normalizeAnswer(all[i].answer) !== normalizeAnswer(all[j].answer)) continue;
    const a = content(all[i].clue), b = content(all[j].clue);
    const shared = [...a].filter((w) => b.has(w)).length;
    if (shared / Math.min(a.size, b.size) >= 0.6) fail(`${all[i].col} / ${all[j].col}`, `the same fact twice? "${all[i].clue}" and "${all[j].clue}"`);
  }
}

// ---- The hand-written Finals -----------------------------------------------
const finalIds = new Set<string>();
for (const q of FINAL_SHOWDOWN_QUESTIONS) {
  const where = `Final ${q.id}`;
  if (!/^final_nfl_[a-z0-9_]+$/.test(q.id) || finalIds.has(q.id)) fail(where, 'id must be unique and look like final_nfl_<short_name>');
  finalIds.add(q.id);
  if (q.category !== q.category.toUpperCase() || !q.category.trim()) fail(where, 'category must be in capitals');
  if (q.value !== 0 || q.sport !== 'NFL' || q.difficulty !== 5) fail(where, 'a Final has value 0, sport NFL and difficulty 5');
  if (q.aliases.some((a) => a !== a.toLowerCase().trim())) fail(where, 'aliases must be lower case');
  if (!q.aliases.map(normalizeAnswer).includes(normalizeAnswer(q.correctAnswer))) fail(where, 'aliases must include the full answer');
  if (!q.aliases.map(normalizeAnswer).includes(normalizeAnswer(giveaway(q.correctAnswer, q.kind)))) fail(where, `aliases must include "${giveaway(q.correctAnswer, q.kind).toLowerCase()}"`);
  checkClue(where, q.clue, q.correctAnswer, q.distractors, q.aliases, q.kind);
}
const finalAnswers = new Map<string, number>();
for (const q of FINAL_SHOWDOWN_QUESTIONS) finalAnswers.set(q.correctAnswer, (finalAnswers.get(q.correctAnswer) ?? 0) + 1);
console.log(`  ${'Final Showdown'.padEnd(20)} ${String(FINAL_SHOWDOWN_QUESTIONS.length).padStart(4)} hand-written Finals, ${finalAnswers.size} different answers`);
if (list) for (const q of FINAL_SHOWDOWN_QUESTIONS) console.log(`    ${q.category.padEnd(24)} ${q.correctAnswer.padEnd(22)} ${q.clue}`);

// ---- Held against a source --------------------------------------------------
for (const c of unchecked('nfl')) fail(`${c.where} [${c.answer}]`, `nobody has checked this clue against a source as it stands now (npm run fact-check -- pending nfl): "${c.clue}"`);

if (problems.length) {
  console.error(`hand-written clues: ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`hand-written clues ok: ${all.length} clues in ${file.categories.length} columns and ${FINAL_SHOWDOWN_QUESTIONS.length} Finals`);
