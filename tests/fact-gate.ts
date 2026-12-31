// Checks the gate that keeps unchecked clues out of the game (scripts/fact-check): the record of
// checked clues, the comparison of coaches, and that every road into the game goes through it.
// Usage: npx tsx tests/fact-gate.ts
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {badProof, bankMark, clueHash, readBook, unchecked, writtenClues} from '../scripts/fact-check/ledger';
import {readCoaches} from '../scripts/fact-check/coaches';

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

// Any change to a clue makes it a new clue to check; the order of its wrong answers doesn't.
const h = clueHash('It is the capital of France.', 'Paris', ['Lyon', 'Nice'], ['paree']);
assert.equal(h, clueHash('It is the capital of France.', 'Paris', ['Nice', 'Lyon'], ['Paree']));
for (const other of [
  clueHash('It was the capital of France.', 'Paris', ['Lyon', 'Nice'], ['paree']), clueHash('It is the capital of France.', 'Lyon', ['Lyon', 'Nice'], ['paree']),
  clueHash('It is the capital of France.', 'Paris', ['Lyon', 'Lille'], ['paree']), clueHash('It is the capital of France.', 'Paris', ['Lyon', 'Nice'], []),
]) assert.notEqual(h, other);

// What counts as proof.
assert.equal(badProof({clue: 'It opened in 1889.', answer: 'Eiffel Tower'}, 'S', 'Eiffel Tower: opened 31 March 1889'), '');
assert.match(badProof({clue: 'It opened in 1889.', answer: 'Eiffel Tower'}, 'K', 'everybody knows that it did'), /source/);
assert.match(badProof({clue: 'It opened in 1889.', answer: 'Eiffel Tower'}, 'S', 'yes'), /what proves it/);
assert.match(badProof({clue: 'It opened in 1889.', answer: 'Eiffel Tower'}, 'V', 'Eiffel Tower: opened 31 March 1889'), /S .*K/);

// Every hand-written clue of the three modes has its line, and the lines are for the right clue.
for (const book of ['pop', 'classic', 'nfl'] as const) {
  assert.deepEqual(unchecked(book).map((c) => c.clue), [], `${book}: clues nobody has checked`);
  const lines = readBook(book);
  for (const c of writtenClues(book)) assert.equal(lines.get(c.hash)!.answer, c.answer.replace(/\s+/g, ' ').trim());
  console.log(`${book}: ${writtenClues(book).length} hand-written clues, each with its proof (${[...lines.values()].filter((l) => l.how === 'S').length} from a source)`);
}

// The football bank carries the mark of the check, and one changed letter breaks it.
const bank = JSON.parse(read('public/questions/nfl.json'));
assert.equal(bank.checked, bankMark(bank), 'the football bank has not passed the fact check');
bank.categories[0].entries[0].answer += 'x';
assert.notEqual(bank.checked, bankMark(bank));

// The weekly refresh checks before it tests, and tests before it commits.
const flow = read('.github/workflows/refresh-questions.yml');
const order = ['npm run questions', 'npm run fact-check -- --prune', 'npm test', 'git push'].map((s) => flow.indexOf(`${s}\n`));
assert.ok(order.every((x, i) => x > 0 && (!i || x > order[i - 1])), 'the weekly refresh skips the fact check');

// Wikipedia's coach field, in the ways it is written.
assert.deepEqual(readCoaches('| coach = [[Mike Tomlin]]\n| record = 1'), ['Mike Tomlin']);
assert.deepEqual(readCoaches('| coach = [[Brian Callahan]] (fired October 13, 1–5 record)<br>[[Mike McCoy (American football coach)|Mike McCoy]] (interim)<ref>[[The Tennessean]]</ref>\n'), ['Brian Callahan', 'Mike McCoy']);
assert.deepEqual(readCoaches('| head_coach = Joe Smith (interim)<br />Al Jones\n'), ['Joe Smith', 'Al Jones']);
assert.deepEqual(readCoaches('nothing here'), []);
console.log('fact gate ok');
