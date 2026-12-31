// Checks the hand-written columns of the Pop Culture and Classic modes
// (scripts/data/topics/) for the mistakes that are easy to make when writing clues by hand.
// It reads the source files, so it needs no rebuild. With no arguments it also checks that the
// built banks in public/questions are up to date with them.
// Usage: npx tsx tests/topic-banks.ts [--sources | pop | classic] [file ...]
import {readFileSync} from 'node:fs';
import {CLUES_PER_CATEGORY, readTopic, TOPIC_FOLDERS, TopicFolder, WrittenClue} from '../scripts/topic-columns';
import {buildQuestionOptions, checkTypedAnswer, wrongChoicesThatAreRight} from '../triviaData';
import {answerAliases, generateSmartDistractors, normalizeAnswer, sanitizeAnswerChoice, QuestionClue} from '../triviaEngine';
import {topicFrom} from '../game/topics';
import {bankFile, topicQuestions} from '../scripts/build-topic-banks';
import {unchecked} from '../scripts/fact-check/ledger';

const args = process.argv.slice(2);
const sourcesOnly = args[0] === '--sources';
const [topicArg, ...only] = sourcesOnly ? [] : args;
const topics = topicArg ? [topicArg as TopicFolder] : TOPIC_FOLDERS;
const problems: string[] = [];
const MAX_CLUE = 180;
const MAX_ANSWER = 34;
const MAX_TITLE = 26;
const words = (s: string) => ` ${s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
const SMALL = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'on', 'to', 'for', 'at', 'de', 'la', 'is', 'it', 'my', 'you', 'i']);

function check(where: string, c: WrittenClue, sport: ReturnType<typeof topicFrom>, wordplay: boolean) {
  const fail = (msg: string) => problems.push(`${where} [${c.answer}]: ${msg}`);
  if (c.clue.length > MAX_CLUE) fail(`the clue is ${c.clue.length} characters (limit ${MAX_CLUE})`);
  if (c.answer.length > MAX_ANSWER) fail(`the answer is ${c.answer.length} characters (limit ${MAX_ANSWER})`);
  if (!/[.!?]["')]?$/.test(c.clue)) fail('the clue does not end with a full stop');
  if (/\s{2,}|\s[.,]|[\u2013\u2014]|[\u2018\u2019\u201c\u201d]/.test(c.clue)) fail('stray spacing, a long dash or curly quotes in the clue');
  if (/^(who|what|which|where|when|how)\b.*\?$/i.test(c.clue)) fail('a clue is a statement, not a question');
  if (c.answer !== sanitizeAnswerChoice(c.answer)) fail('the answer has parentheses or stray spaces');
  if (c.kind === 'other' && /^\d[\d,]*$/.test(c.answer) && !/novel|book|film|movie|show|series|song|album/i.test(c.clue)) fail('a number needs the kind n (or y for a year)');
  // Neither the whole answer, a person's last name, nor any telling word of the answer may be in the clue.
  const text = words(c.clue);
  const telling = words(c.answer).trim().split(' ').filter((w) => w.length > 3 && !SMALL.has(w));
  if (text.includes(words(c.answer.replace(/^The /, '')))) fail('the clue gives the whole answer away');
  else if (!wordplay) for (const w of telling) if (text.includes(` ${w} `)) fail(`the clue says "${w}", which is in the answer`);
  if (c.distractors.length !== 7) return fail(`${c.distractors.length} wrong answers (want 7)`);
  const aliases = answerAliases(sanitizeAnswerChoice(c.answer), c.aliases ?? [], false, c.kind);
  const seen = new Set([normalizeAnswer(c.answer), ...aliases.map(normalizeAnswer)]);
  for (const w of c.distractors) {
    if (seen.has(normalizeAnswer(w))) fail(`wrong answer "${w}" repeats the answer, an alias or another wrong answer`);
    seen.add(normalizeAnswer(w));
    if (w !== sanitizeAnswerChoice(w)) fail(`wrong answer "${w}" has parentheses`);
    if (w.length > MAX_ANSWER + 6) fail(`wrong answer "${w}" is too long`);
  }
  const offered = generateSmartDistractors(c.answer, sport, '', c.distractors, c.clue, c.kind, c.id);
  const dropped = c.distractors.filter((w) => !offered.includes(w));
  if (dropped.length) fail(`the game would drop ${dropped.map((d) => `"${d}"`).join(', ')} (named in the clue, or the same as the answer)`);
  const asClue: QuestionClue = {id: c.id, category: '', value: 0, clue: c.clue, correctAnswer: c.answer, distractors: c.distractors, aliases, sport, difficulty: c.difficulty, kind: c.kind};
  for (const w of wrongChoicesThatAreRight(asClue)) fail(`typing the wrong answer "${w}" would count as right`);
  if (!checkTypedAnswer(c.answer, asClue)) fail('typing the answer itself is not accepted');
  for (const a of c.aliases ?? []) if (!checkTypedAnswer(a, asClue)) fail(`typing the accepted name "${a}" is not accepted`);
  for (const mode of ['STANDARD', 'HARD'] as const) {
    const n = buildQuestionOptions(asClue, mode).length;
    if (!dropped.length && n !== (mode === 'HARD' ? 8 : 4)) fail(`${mode} shows ${n} options`);
  }
  if (c.id.split('__').length !== 2) fail(`the id ${c.id} needs exactly one "__", between the category and the answer (utils/questionHistory.ts)`);
  if (c.id.length > 64) fail(`the id ${c.id} is too long for the question history`);
}

for (const topic of topics) {
  const sport = topicFrom(topic);
  const {columns, finals} = readTopic(topic, only.length ? only : undefined);
  const ids = new Set<string>();
  const facts: {where: string; c: WrittenClue}[] = [];
  const titles = new Set<string>();
  const perFamily = new Map<string, number>();
  for (const col of columns) {
    const where = `${col.family} / ${col.title}`;
    // Before & After and the like hide the answer in the clue on purpose.
    const wordplay = /wordplay/.test(col.family);
    if (col.title.length > MAX_TITLE) problems.push(`${where}: the title is ${col.title.length} characters (limit ${MAX_TITLE}, it has to fit a board header)`);
    if (col.description.length > 90 || !/[.!?]$/.test(col.description)) problems.push(`${where}: the line about it is over 90 characters or has no full stop`);
    if (titles.has(col.id)) problems.push(`${where}: another category has this title`);
    titles.add(col.id);
    if (col.entries.length !== CLUES_PER_CATEGORY) problems.push(`${where}: ${col.entries.length} clues (want ${CLUES_PER_CATEGORY})`);
    for (const c of col.entries) {
      check(where, c, sport, wordplay);
      if (ids.has(c.id)) problems.push(`${where}: two clues with the answer ${c.answer}`);
      ids.add(c.id);
      facts.push({where, c});
    }
    perFamily.set(col.family, (perFamily.get(col.family) ?? 0) + 1);
  }
  for (const [family, n] of perFamily) console.log(`  ${`${topic}/${family}`.padEnd(30)} ${String(n).padStart(3)} categories`);
  for (const c of finals) {
    check(`${topic} finals`, c, sport, false);
    if (ids.has(c.id)) problems.push(`finals: two Finals with the answer ${c.answer}`);
    ids.add(c.id);
    if (!c.category || c.category.length > 28) problems.push(`finals [${c.answer}]: the category is missing or longer than 28 characters`);
    facts.push({where: 'finals', c});
  }
  // The same fact asked twice anywhere in the mode: same answer and mostly the same words.
  const LITTLE = new Set(['this', 'that', 'with', 'from', 'were', 'known', 'named', 'after', 'film', 'movie', 'song', 'show', 'series', 'band', 'city', 'country', 'novel']);
  const content = (s: string) => new Set(words(s).split(' ').filter((w) => w.length > 3 && !LITTLE.has(w)));
  const byAnswer = new Map<string, typeof facts>();
  for (const f of facts) byAnswer.set(normalizeAnswer(f.c.answer), [...(byAnswer.get(normalizeAnswer(f.c.answer)) ?? []), f]);
  for (const group of byAnswer.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = content(group[i].c.clue), b = content(group[j].c.clue);
        const shared = [...a].filter((w) => b.has(w)).length;
        if (shared / Math.max(1, Math.min(a.size, b.size)) >= 0.6) problems.push(`${group[i].where} / ${group[j].where}: the same fact twice? "${group[i].c.clue}" and "${group[j].c.clue}"`);
      }
    }
  }
  console.log(`  ${topic}: ${columns.reduce((n, c) => n + c.entries.length, 0)} clues in ${columns.length} columns, ${finals.length} Finals, ${byAnswer.size} different answers`);
}

// A clue goes into the game only once someone has held it, as it stands now, against a source.
if (!topicArg) for (const topic of topics) {
  const open = unchecked(topic);
  for (const c of open.slice(0, 10)) problems.push(`${topic} / ${c.where} [${c.answer}]: not checked against a source yet`);
  if (open.length) problems.push(`${topic}: ${open.length} clue(s) to check: npm run fact-check -- pending ${topic}`);
}

if (!topicArg && !sourcesOnly) {
  for (const topic of topics) {
    const {categories, finals} = JSON.parse(readFileSync(bankFile(topic), 'utf8'));
    if (JSON.stringify({categories, finals}) !== JSON.stringify(topicQuestions(topic))) problems.push(`public/questions/${topic}.json is not up to date: run npm run questions:topics`);
  }
}

if (problems.length) {
  console.error(`${problems.length} problem(s):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('hand-written columns ok');
