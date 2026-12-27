// Turns the hand-written categories of the Pop Culture and Classic modes
// (scripts/data/topics/, see scripts/topic-columns.ts) into the banks the game loads:
// public/questions/pop.json and classic.json. A bank whose questions did not change is left as it
// is, date included. Run `npx tsx tests/topic-banks.ts` first: it checks the clues.
// Usage: npm run questions:topics
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {readTopic, TOPIC_FOLDERS, type TopicFolder} from './topic-columns';

export const bankFile = (topic: TopicFolder) => new URL(`../public/questions/${topic}.json`, import.meta.url);

/** The questions of a mode's bank, as the game loads them. */
export function topicQuestions(topic: TopicFolder) {
  const {columns, finals} = readTopic(topic);
  return {
    categories: columns.map((c) => ({...c, sport: topic.toUpperCase(), entries: c.entries})),
    finals,
  };
}

/** One category a line, so a week's new categories read as new lines in the history. */
const lines = (list: unknown[]) => (list.length ? `[\n${list.map((x) => JSON.stringify(x)).join(',\n')}\n]` : '[]');

export function writeBank(topic: TopicFolder, now = new Date()): 'written' | 'unchanged' {
  const {categories, finals} = topicQuestions(topic);
  const questions = `"categories":${lines(categories)},\n"finals":${lines(finals)}}\n`;
  const file = bankFile(topic);
  if (existsSync(file) && readFileSync(file, 'utf8').endsWith(`,\n${questions}`)) return 'unchanged';
  const head = {
    generatedAt: now.toISOString(),
    dataThrough: now.toISOString().slice(0, 10),
    source: 'Written for this game',
    questionCount: categories.reduce((n, c) => n + c.entries.length, 0),
  };
  writeFileSync(file, `${JSON.stringify(head).slice(0, -1)},\n${questions}`);
  return 'written';
}

if (process.argv[1]?.endsWith('build-topic-banks.ts')) {
  for (const topic of TOPIC_FOLDERS) console.log(`${topic}: ${writeBank(topic)}`);
}
