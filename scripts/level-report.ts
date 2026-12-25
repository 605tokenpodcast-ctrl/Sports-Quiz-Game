/**
 * Prints what the levels in a question bank look like, for reading by a fan: per column, how
 * many clues sit at each level and a few of them at every level. The levels are right when a
 * level 1 reads like a gimme and a level 5 like a deep cut in every column, not when a formula ran.
 *
 *   npx tsx scripts/level-report.ts                              # public/questions/nfl.json
 *   npx tsx scripts/level-report.ts --samples 8 --column "Who Am"  # more clues, one column
 *   npx tsx scripts/level-report.ts --before old.json            # what changed since another bank
 *   npx tsx scripts/level-report.ts --finals 20                  # the clues marked as Finals
 *   GRADES_OUT=/tmp/grades.json npx tsx scripts/build-nfl-questions.ts --offline
 *   npx tsx scripts/level-report.ts --grades /tmp/grades.json    # with each clue's score and why
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Entry { id: string; clue: string; answer: string; difficulty: number; final?: boolean }
interface Bank { dataThrough?: string; levels?: string; categories: { id: string; title: string; entries: Entry[] }[] }

const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const bankFile = args[0] && !args[0].startsWith('--') ? args[0] : join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'questions', 'nfl.json');
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const bank = read(bankFile) as Bank;
const before = option('--before') ? (read(option('--before')!) as Bank) : null;
const samples = Number(option('--samples') ?? 4);
const only = option('--column')?.toLowerCase();
const finals = args.includes('--finals') ? Number(option('--finals')) || 20 : 0;
const grades = new Map<string, { score: number; why: string }>(option('--grades') ? read(option('--grades')!).map((g: { id: string; score: number; why: string }) => [g.id, g]) : []);

const LEVELS = [1, 2, 3, 4, 5];
const histogram = (entries: Entry[]) => LEVELS.map((l) => entries.filter((e) => e.difficulty === l).length);
/** The same few clues every run, spread across the column instead of the first ones in it. */
const spread = <T extends { id: string }>(items: T[], n: number) => {
  const sorted = [...items].sort((a, b) => a.id.localeCompare(b.id));
  return sorted.length <= n ? sorted : Array.from({ length: n }, (_, i) => sorted[Math.floor((i * sorted.length) / n)]);
};
/** A board row needs a clue at its level or one next to it. */
const missing = (h: number[]) => LEVELS.filter((l) => !h[l - 1] && !(h[l - 2] ?? 0) && !(h[l] ?? 0));

const oldLevel = new Map<string, number>();
for (const c of before?.categories ?? []) for (const e of c.entries) oldLevel.set(e.id, e.difficulty);

console.log(`${bankFile}${bank.dataThrough ? ` (${bank.dataThrough})` : ''}${bank.levels ? `, levels: ${bank.levels}` : ''}`);
const lopsided: string[] = [];
let moved = 0, compared = 0;
for (const c of bank.categories) {
  const h = histogram(c.entries);
  const was = before?.categories.find((x) => x.id === c.id);
  for (const e of c.entries) {
    const old = oldLevel.get(e.id);
    if (old === undefined) continue;
    compared++;
    if (Math.abs(old - e.difficulty) >= 2) moved++;
  }
  // Lopsided: a column that can't give a fair five-step ladder (a level with nothing at it or next to it), or has no clue at three or more levels.
  const empty = LEVELS.filter((l) => !h[l - 1]);
  if (missing(h).length || empty.length >= 2) lopsided.push(`${c.title} (${h.join('/')})`);
  if (only && !c.title.toLowerCase().includes(only)) continue;
  console.log(`\n== ${c.title}: ${c.entries.length} clues, levels 1-5: ${h.join('/')}${was ? `   (before: ${histogram(was.entries).join('/')})` : ''}`);
  if (!samples) continue;
  for (const l of LEVELS)
    for (const e of spread(c.entries.filter((x) => x.difficulty === l), samples)) {
      const g = grades.get(e.id);
      const old = oldLevel.get(e.id);
      console.log(`  L${l}${old !== undefined && old !== l ? ` (was ${old})` : ''}${e.final ? ' F' : ''}  ${e.clue}  -> ${e.answer}${g ? `   [${g.score} ${g.why}]` : ''}`);
    }
}

const all = bank.categories.flatMap((c) => c.entries);
console.log(`\nWhole bank: ${all.length} clues, levels 1-5: ${histogram(all).join('/')}`);
if (before) console.log(`Moved by two levels or more since ${option('--before')}: ${moved} of ${compared} clues in both banks (${((100 * moved) / Math.max(1, compared)).toFixed(1)}%)`);
console.log(`Lopsided columns (no fair five-step ladder): ${lopsided.length ? '\n  ' + lopsided.join('\n  ') : 'none'}`);

const marked = bank.categories.map((c) => ({ title: c.title, entries: c.entries.filter((e) => e.final) })).filter((c) => c.entries.length);
const total = marked.reduce((n, c) => n + c.entries.length, 0);
console.log(`\nMarked as Finals: ${total}${total ? ' (' + marked.map((c) => `${c.title} ${c.entries.length}`).join(', ') + ')' : ' (a bank built before Finals were marked)'}`);
if (finals) for (const e of spread(marked.flatMap((c) => c.entries), finals)) console.log(`  L${e.difficulty}  ${e.clue}  -> ${e.answer}`);
