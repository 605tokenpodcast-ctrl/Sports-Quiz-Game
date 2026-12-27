/**
 * A second pair of eyes for hand-written clues: someone who hasn't seen the answers says what each
 * clue is asking for, and every clue where that isn't the answer gets a second look.
 *
 *   npx tsx scripts/blind-check.ts sheet <pop|classic> <file>            prints the clues, numbered, without answers
 *   npx tsx scripts/blind-check.ts mark <pop|classic> <file> <answers>   compares a file of "12 answer" lines with the key
 *
 * A line may end in "?? why" when a fact in the clue looks wrong. Those are listed too.
 * With --new at the end, both leave out the clues that are in the built bank already, so run them
 * before `npm run questions:topics`. How the weekly top-up uses this: scripts/data/topics/README.md.
 */
import {readFileSync} from 'node:fs';
import {readTopic, TopicFolder, WrittenClue} from './topic-columns';
import {checkTypedAnswer} from '../triviaData';
import {answerAliases, normalizeAnswer} from '../triviaEngine';
import {topicFrom} from '../game/topics';
import {bankFile} from './build-topic-banks';

const onlyNew = process.argv.includes('--new');
const [what, topic, file, answersFile] = process.argv.slice(2).filter((a) => a !== '--new');
const {columns, finals} = readTopic(topic as TopicFolder, [file]);
const published = new Set<string>();
if (onlyNew) {
  const bank = JSON.parse(readFileSync(bankFile(topic as TopicFolder), 'utf8'));
  for (const c of [...bank.categories.flatMap((x: {entries: {clue: string}[]}) => x.entries), ...bank.finals]) published.add(c.clue);
}
const isNew = (c: WrittenClue) => !published.has(c.clue);
const rows: {n: number; title: string; about: string; c: WrittenClue}[] = [];
for (const col of columns) for (const c of col.entries.filter(isNew)) rows.push({n: rows.length + 1, title: col.title, about: col.description, c});
for (const c of finals.filter(isNew)) rows.push({n: rows.length + 1, title: c.category!, about: '', c});

if (what === 'sheet') {
  let title = '';
  for (const r of rows) {
    if (r.title !== title) console.log(`== ${(title = r.title)}${r.about ? ` | ${r.about}` : ''}`);
    console.log(`${r.n} ${r.c.clue}`);
  }
} else {
  const given = new Map<number, {answer: string; doubt: string}>();
  for (const line of readFileSync(answersFile, 'utf8').split('\n')) {
    const m = line.match(/^(\d+)[.:)]?\s+(.*?)(?:\s*\?\?\s*(.*))?$/);
    if (m) given.set(Number(m[1]), {answer: m[2].trim(), doubt: m[3] ?? ''});
  }
  let right = 0;
  for (const r of rows) {
    const g = given.get(r.n);
    const asClue = {id: r.c.id, category: '', value: 0, clue: r.c.clue, correctAnswer: r.c.answer, distractors: r.c.distractors, sport: topicFrom(topic), difficulty: 3, kind: r.c.kind,
      aliases: answerAliases(r.c.answer, r.c.aliases ?? [], false, r.c.kind)};
    const ok = Boolean(g) && (checkTypedAnswer(g!.answer, asClue) || normalizeAnswer(g!.answer) === normalizeAnswer(r.c.answer));
    if (ok) right++;
    if (!ok) console.log(`${r.n} KEY: ${r.c.answer} | GOT: ${g?.answer ?? 'nothing'} | ${r.title}: ${r.c.clue}`);
    if (g?.doubt) console.log(`${r.n} DOUBT: ${g.doubt} | KEY: ${r.c.answer} | ${r.c.clue}`);
  }
  console.log(`${right} of ${rows.length} agree with the key`);
}
