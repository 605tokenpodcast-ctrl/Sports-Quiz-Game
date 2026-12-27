/**
 * Reads the hand-written categories of the Pop Culture and Classic modes from
 * scripts/data/topics/<pop|classic>/*.txt. scripts/build-topic-banks.ts turns them into
 * public/questions/pop.json and classic.json.
 *
 * As on TV, a category is five clues written for it, easiest first. One file is one subject
 * family ("movies", "geography"): a board never has two categories from the same file.
 *
 *   == '80s Action Heroes | Big muscles and bigger explosions.
 *   clue | answer | wrong; wrong; ... (7 of them) | other names that count; ... | kind
 *   (four more)
 *
 * Kind is p for a person, n for a number, y for a year, and nothing for anything else. The last
 * two fields can be left off. Files named finals*.txt hold Final Showdown clues instead, any
 * number of them, under "== CATEGORY OF THE FINAL" lines. Lines that start with # are notes.
 */
import {readdirSync, readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import type {AnswerKind} from '../triviaEngine';

export type TopicFolder = 'pop' | 'classic';
export const TOPIC_FOLDERS: TopicFolder[] = ['pop', 'classic'];

export interface WrittenClue {
  id: string;
  clue: string;
  answer: string;
  distractors: string[];
  aliases?: string[];
  difficulty: number;
  kind: AnswerKind;
  /** A Final's own category ("MOVIE MAGIC"). */
  category?: string;
}
export interface WrittenColumn {
  id: string;
  title: string;
  description: string;
  family: string;
  entries: WrittenClue[];
}

const KINDS: Record<string, AnswerKind> = {'': 'other', o: 'other', p: 'person', n: 'number', y: 'year'};
export const CLUES_PER_CATEGORY = 5;
const dir = (topic: TopicFolder) => new URL(`./data/topics/${topic}/`, import.meta.url);
const list = (field: string) => field.split(';').map((x) => x.trim()).filter(Boolean);
const slug = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f']/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
/** A slug no longer than `max`, told apart from others that start the same by a bit of hash. */
const short = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 5).replace(/_+$/, '')}_${createHash('sha1').update(text).digest('hex').slice(0, 4)}`);

/**
 * Reads one file. A clue's id is its category and answer, so fixing a typo in a clue doesn't make
 * it a new question to the groups who have already seen it. Throws with the line number when a
 * line can't be read.
 */
export function parseFamily(topic: TopicFolder, family: string, text: string): WrittenColumn[] {
  const isFinals = family.startsWith('finals');
  const columns: WrittenColumn[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const where = `${topic}/${family}.txt line ${i + 1}`;
    if (line.startsWith('==')) {
      const [title, about = ''] = line.slice(2).split('|').map((x) => x.trim());
      if (!title || (!about && !isFinals)) throw new Error(`${where}: want "== Title | one line about it"`);
      columns.push({id: `${topic}_${short(slug(title), 24)}`, title, description: about, family, entries: []});
      return;
    }
    const column = columns[columns.length - 1];
    if (!column) throw new Error(`${where}: a clue before the first "== Title" line`);
    const f = line.split('|').map((x) => x.trim());
    if (f.length < 3 || f.length > 5) throw new Error(`${where}: ${f.length} fields (want clue | answer | wrong | aliases | kind)`);
    const [clue, answer, wrong, also = '', kind = ''] = f;
    if (!(kind in KINDS)) throw new Error(`${where}: kind "${kind}" is not p, n, y or empty`);
    const aliases = list(also).map((a) => a.toLowerCase());
    column.entries.push({
      id: `${isFinals ? `final_${topic}` : column.id}__${createHash('sha1').update(slug(answer)).digest('hex').slice(0, 8)}`,
      clue,
      answer,
      distractors: list(wrong),
      ...(aliases.length ? {aliases} : {}),
      difficulty: isFinals ? 5 : Math.min(5, column.entries.length + 1),
      kind: KINDS[kind],
      ...(isFinals ? {category: column.title.toUpperCase()} : {}),
    });
  });
  return columns;
}

/** Every category of a mode, in file order, and its Finals. `only`: just these files (by name). */
export function readTopic(topic: TopicFolder, only?: string[]): {columns: WrittenColumn[]; finals: WrittenClue[]} {
  const names = readdirSync(dir(topic))
    .filter((f) => f.endsWith('.txt'))
    .map((f) => f.slice(0, -4))
    .filter((n) => !only || only.includes(n))
    .sort();
  const read = (some: string[]) => some.flatMap((name) => parseFamily(topic, name, readFileSync(new URL(`${name}.txt`, dir(topic)), 'utf8')));
  return {
    columns: read(names.filter((n) => !n.startsWith('finals'))),
    finals: read(names.filter((n) => n.startsWith('finals'))).flatMap((c) => c.entries),
  };
}
