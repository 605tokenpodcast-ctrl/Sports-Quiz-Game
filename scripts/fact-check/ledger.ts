/**
 * The record of every clue written by hand that was held against a source: scripts/data/checked/
 * pop.txt, classic.txt and nfl.txt. One line a clue, tab-separated:
 *
 *   hash <TAB> date <TAB> S or K <TAB> answer <TAB> what proves it
 *
 * S: the proof was read in a source, which the line names. K: common knowledge no source would dispute.
 * The hash covers the clue, its answer, its wrong answers and its other accepted names, so a clue
 * that is changed in any way has to be checked again. A clue without a line can't get into a bank:
 * build-topic-banks.ts, index.ts and the tests all look here. Lines are added with
 * `npm run fact-check -- approve` (see scripts/data/topics/README.md), never by hand.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readTopic, type TopicFolder } from '../topic-columns';
import { FINAL_SHOWDOWN_QUESTIONS } from '../../triviaData';

export type Book = TopicFolder | 'nfl';
export interface Written { hash: string; where: string; clue: string; answer: string; wrong: string[]; also: string[] }
export interface Line { hash: string; date: string; how: 'S' | 'K'; answer: string; proof: string }

export const clueHash = (clue: string, answer: string, wrong: string[] = [], also: string[] = []) =>
  createHash('sha1').update(JSON.stringify([clue, answer, [...wrong].sort(), also.map((a) => a.toLowerCase()).sort()])).digest('hex').slice(0, 12);
const written = (where: string, clue: string, answer: string, wrong: string[], also: string[] = []): Written => ({ hash: clueHash(clue, answer, wrong, also), where, clue, answer, wrong, also });

/** Every clue of a mode that a person or an agent wrote. */
export function writtenClues(book: Book): Written[] {
  if (book !== 'nfl') {
    const { columns, finals } = readTopic(book);
    return [...columns.flatMap((c) => c.entries.map((e) => written(c.title, e.clue, e.answer, e.distractors, e.aliases))), ...finals.map((e) => written(`Final: ${e.category}`, e.clue, e.answer, e.distractors, e.aliases))];
  }
  const legends = JSON.parse(readFileSync(new URL('../data/legends.json', import.meta.url), 'utf8')) as { categories: { title: string; clues: { clue: string; answer: string; wrong: string[]; also?: string[] }[] }[] };
  return [...legends.categories.flatMap((c) => c.clues.map((e) => written(c.title, e.clue, e.answer, e.wrong, e.also))), ...FINAL_SHOWDOWN_QUESTIONS.map((e) => written(`Final: ${e.category}`, e.clue, e.correctAnswer, e.distractors, e.aliases))];
}

const file = (book: Book) => new URL(`../data/checked/${book}.txt`, import.meta.url);
const HEAD = '# Clues that were held against a source. Made by `npm run fact-check -- approve`: see scripts/fact-check/ledger.ts.\n';
export function readBook(book: Book): Map<string, Line> {
  const m = new Map<string, Line>();
  if (existsSync(file(book))) for (const l of readFileSync(file(book), 'utf8').split('\n')) {
    if (!l || l.startsWith('#')) continue;
    const [hash, date, how, answer, proof = ''] = l.split('\t');
    if (!/^[0-9a-f]{12}$/.test(hash) || !/^\d{4}-\d\d-\d\d$/.test(date) || !/^[SK]$/.test(how) || proof.length < 8) throw new Error(`checked/${book}.txt: can't read the line "${l.slice(0, 80)}"`);
    m.set(hash, { hash, date, how: how as 'S' | 'K', answer, proof });
  }
  return m;
}
export function writeBook(book: Book, lines: Iterable<Line>) {
  writeFileSync(file(book), HEAD + [...lines].map((l) => [l.hash, l.date, l.how, l.answer, l.proof].map((x) => x.replace(/\s+/g, ' ').trim()).join('\t')).join('\n') + '\n');
}
/** The clues of a mode that nobody has checked as they stand now. */
export const unchecked = (book: Book) => { const lines = readBook(book); return writtenClues(book).filter((c) => !lines.has(c.hash)); };

/**
 * A mark of the football questions as they were when they passed scripts/fact-check/index.ts, kept in the
 * bank's header. tests/question-bank.ts compares the two, so a bank that skipped the check can't be published.
 */
export const bankMark = (bank: { categories: unknown }) => createHash('sha1').update(JSON.stringify(bank.categories)).digest('hex').slice(0, 16);

/** What a line has to say to count, or why it doesn't. */
export function badProof(c: { clue: string; answer: string }, how: string, proof: string): string {
  if (how !== 'S' && how !== 'K') return 'say S (read in a source) or K (common knowledge)';
  if (proof.trim().length < 15) return 'say what proves it: the source and its words';
  if (how === 'K' && /\b(1\d|20)\d\d\b|\brecords?\b/i.test(c.clue)) return 'a clue with a year or a record in it needs a source (S)';
  return '';
}
