// Fixes from the Pop Culture and Classic playtest: every category can be dealt as a full
// five-clue column, clues and titles that gave answers away, repeated facts, and typed answers
// that were too loose or too strict (Roman numerals, "Mt.", a title in front of another name).
// Usage: npm run test:pop-classic
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readTopic} from '../scripts/topic-columns';

const store: Record<string, string> = {};
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => (store[k] = String(v)),
  removeItem: (k: string) => delete store[k],
};
(globalThis as any).fetch = async (url: string) => ({ok: true, json: async () => JSON.parse(readFileSync(new URL(`../public/${url}`, import.meta.url), 'utf8'))});

const T = await import('../triviaData');
const E = await import('../triviaEngine');
const J = await import('../judging');

let n = 0;
const ok = (msg: string) => console.log(`ok   ${msg}`);

type Topic = 'POP' | 'CLASSIC';
const banks = new Map<Topic, any[]>();
async function cluesOf(topic: Topic): Promise<any[]> {
  if (!banks.has(topic)) {
    assert.ok(await T.loadTopicBank(topic));
    T.setActiveTopic(topic);
    banks.set(topic, [
      ...T.getActiveCategories().flatMap((c: any) => c.clues.map((q: any) => ({...q, cat: c.title}))),
      ...T.getBankFinals().map((q: any) => ({...q, cat: 'FINAL ' + q.category})),
    ]);
  }
  T.setActiveTopic(topic);
  return banks.get(topic)!;
}
async function typed(topic: Topic, answer: string, input: string, want: boolean) {
  const found = (await cluesOf(topic)).filter((q) => q.correctAnswer === answer);
  assert.ok(found.length, `${topic} has no clue answered "${answer}"`);
  for (const q of found) {
    n++;
    assert.equal(T.checkTypedAnswer(input, q), want, `${topic} [${q.cat}] "${answer}": typed "${input}" should be ${want ? 'right' : 'wrong'}`);
  }
}

// 1. Every category can be dealt as a full five-clue column -------------------------------
for (const topic of ['POP', 'CLASSIC'] as const) {
  await cluesOf(topic);
  const cats = T.getActiveCategories();
  // The weekly top-up adds categories, so the count comes from the source files. It never drops below the first 400.
  const written = readTopic(topic === 'POP' ? 'pop' : 'classic').columns.length;
  assert.ok(written >= 400, `${topic} has only ${written} categories in scripts/data/topics`);
  assert.equal(cats.length, written, `${topic} has ${cats.length} categories, but ${written} are written`);
  const blocked: string[] = [];
  for (const c of cats) {
    assert.equal(c.clues.length, 5, `${topic} "${c.title}" has ${c.clues.length} clues`);
    for (let i = 0; i < c.clues.length; i++) {
      for (let j = i + 1; j < c.clues.length; j++) {
        const used = new Set<string>();
        E.markClueUsed(c.clues[i], used);
        if (E.clueOverlaps(c.clues[j], used)) blocked.push(`${c.title}: "${c.clues[i].correctAnswer}" and "${c.clues[j].correctAnswer}"`);
      }
    }
  }
  assert.deepEqual(blocked, [], `${topic} categories that can't be dealt in full: ${blocked.join('; ')}`);
  ok(`${topic}: all ${cats.length} categories can be dealt as a full five-clue column`);
}

// "Prince Akeem" and "Prince Humperdinck" are not the singer Prince.
await cluesOf('POP');
{
  const map = T.getActiveCategories().find((c: any) => c.title === 'Not on Any Map');
  assert.ok(map, 'Not on Any Map is in the Pop Culture bank');
  for (const q of map!.clues.filter((q: any) => /Prince (Akeem|Humperdinck)/.test(q.clue))) {
    assert.ok(!(q.people ?? []).includes('prince'), `"${q.clue}" is tagged as the singer Prince`);
  }
  // A real mention of the singer still counts.
  const princeClues = T.getActiveCategories().flatMap((c: any) => c.clues).filter((q: any) => q.kind === 'person' && q.correctAnswer === 'Prince');
  assert.ok(princeClues.length > 0);
  ok('a title "Prince" in front of another name is not the singer Prince');
}

// 2. Giveaways, wording and repeated facts ------------------------------------------------
{
  const fox = (await cluesOf('POP')).filter((q) => q.correctAnswer === 'Michael J. Fox');
  assert.ok(fox.length);
  for (const q of fox) assert.ok(!/\bfox\b/i.test(q.clue), `the Michael J. Fox clue says his name: "${q.clue}"`);
  ok('the Michael J. Fox clue no longer says "fox"');

  await cluesOf('CLASSIC');
  const titles = T.getActiveCategories().map((c: any) => c.title);
  assert.ok(!titles.includes('Rock Paper Scissors Lizard'), 'the old giveaway title is still there');
  const renamed = T.getActiveCategories().find((c: any) => c.title === 'On the Count of Three');
  assert.ok(renamed, 'the renamed category is missing');
  const titleWords = ` ${renamed!.title.toLowerCase()} `;
  for (const q of renamed!.clues) assert.ok(!titleWords.includes(` ${q.correctAnswer.toLowerCase()} `), `the title gives away ${q.correctAnswer}`);
  ok('the Classic category title no longer names its answers');

  const dog = (await cluesOf('CLASSIC')).filter((q) => q.correctAnswer === 'Dog' && /guau/.test(q.clue));
  assert.equal(dog.length, 1);
  assert.ok(!/mail is here/.test(dog[0].clue), 'the Dog clue still says "the mail is here"');
  ok('the Dog clue reads sensibly');

  const nails = (await cluesOf('POP')).filter((q) => q.correctAnswer === '9 to 5' && /nail/i.test(q.clue));
  assert.ok(nails.length <= 1, 'the Dolly Parton fingernail fact is still asked twice');
  const flags = (await cluesOf('CLASSIC')).filter((q) => /^vexillology$/i.test(q.correctAnswer) && /study of flags/i.test(q.clue));
  assert.ok(flags.length <= 1, `"the study of flags" is still asked ${flags.length} times`);
  ok('the repeated fingernail and "study of flags" clues are cleaned up');
}

// 3. Answers that were too loose ------------------------------------------------------------
await typed('POP', 'Ms. Pac-Man', 'Pac-Man', false);
await typed('POP', 'Ms. Pac-Man', 'pacman', false);
await typed('POP', 'Ms. Pac-Man', 'Ms. Pac-Man', true);
await typed('POP', 'Ms. Pac-Man', 'miss pac-man', true);
await typed('POP', 'Return of the Jedi', 'Star Wars', false);
await typed('POP', 'Return of the Jedi', 'Star Wars: Return of the Jedi', true);
await typed('POP', 'Red Dead Redemption 2', 'Red Dead Redemption', false);
await typed('POP', 'Red Dead Redemption 2', 'red dead', false);
await typed('POP', 'Red Dead Redemption 2', 'Red Dead 2', true);
await typed('CLASSIC', 'Achilles tendon', 'Achilles heel', false);
await typed('CLASSIC', 'Achilles tendon', 'Achilles', true);
await typed('CLASSIC', 'Lady Macbeth', 'Macbeth', false);
await typed('CLASSIC', 'Lady Macbeth', 'Lady Macbeth', true);
// The same country under its other names: a table says "Russia" for the one Hitler invaded in 1941.
await typed('CLASSIC', 'Russia', 'Soviet Union', true);
await typed('CLASSIC', 'Russia', 'USSR', true);
await typed('CLASSIC', 'The Soviet Union', 'Russia', true);
await typed('CLASSIC', 'The Soviet Union', 'USSR', true);
ok('loose alternate answers no longer count');

// 4. Answers that were too strict -----------------------------------------------------------
await typed('POP', 'Spider-Man 3', 'Spider-Man III', true);
await typed('POP', 'Spider-Man 3', 'spiderman iii', true);
await typed('POP', 'PlayStation 2', 'PlayStation II', true);
await typed('POP', 'Rocky III', 'Rocky 3', true);
await typed('POP', 'Street Fighter II', 'Street Fighter 2', true);
await typed('CLASSIC', 'Richard III', 'Richard 3', true);
await typed('CLASSIC', 'Henry VIII', 'Henry 8', true);
await typed('CLASSIC', 'Charles II', 'Charles 2', true);
await typed('POP', 'Spider-Man 3', 'Spider-Man II', false);
await typed('CLASSIC', 'Richard III', 'Richard 2', false);
// Typed without the space, and "Li" is a name, not 51.
await typed('CLASSIC', 'Richard III', 'RichardIII', true);
await typed('CLASSIC', 'Henry VIII', 'what is henryviii', true);
await typed('POP', 'Rocky III', 'rockyiii', true);
await typed('POP', 'Chun-Li', 'chunli', true);
await typed('POP', 'Chun-Li', 'Chun Li', true);
// A one-letter numeral is a number too when the answer ends in one.
await typed('POP', 'Grand Theft Auto VI', 'Grand Theft Auto V', false);
await typed('POP', 'Grand Theft Auto VI', 'Grand Theft Auto 5', false);
await typed('POP', 'Grand Theft Auto VI', 'GTA VI', true);
await typed('POP', 'Street Fighter II', 'Street Fighter V', false);
await typed('POP', 'Maroon 5', 'Maroon V', true);
await typed('CLASSIC', 'Mount Everest', 'Mt Everest', true);
await typed('CLASSIC', 'Mount Everest', 'Mt. Everest', true);
await typed('CLASSIC', 'Mount Everest', 'Everest', true);
await typed('CLASSIC', 'Mount Kilimanjaro', 'Mt Kilimanjaro', true);
// "I" and "X" at the end of a name stay words.
assert.deepEqual(J.judgeWords('The King and I'), ['king', 'i']);
assert.deepEqual(J.judgeWords('I'), ['i']);
assert.deepEqual(J.judgeWords('Professor X'), ['professor', 'x']);
assert.deepEqual(J.judgeWords('Boyz II Men'), ['boyz', 'ii', 'men']);
ok('Roman numerals, digits and "Mt." are read consistently');

// NFL suffixes still work.
assert.ok(await T.loadTopicBank('NFL'));
T.setActiveTopic('NFL');
for (const q of T.getActiveCategories().flatMap((c: any) => c.clues).filter((q: any) => / (II|III)$/.test(q.correctAnswer))) {
  const last = q.correctAnswer.replace(/ (II|III)$/, '').split(' ').pop();
  assert.ok(T.checkTypedAnswer(last, q), `NFL "${q.correctAnswer}": last name "${last}" rejected`);
  assert.ok(T.checkTypedAnswer(q.correctAnswer, q), `NFL "${q.correctAnswer}" rejected`);
}
ok('NFL names ending in II or III still accept the last name');

console.log(`pop culture and classic fixes ok: ${n} typed checks`);
