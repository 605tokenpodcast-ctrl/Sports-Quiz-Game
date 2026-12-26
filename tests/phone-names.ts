// Checks the names players type on their phones: tidying, length, and telling equal names apart.
// Usage: npx tsx tests/phone-names.ts
import assert from 'node:assert/strict';
import {cleanPhoneName, isUnnamed, nameKey, PHONE_NAME_MAX, seatName} from '../game/names';

assert.equal(cleanPhoneName('  Mike \n  T  '), 'Mike T');
assert.equal(cleanPhoneName('   '), '');
for (const junk of [undefined, null, 7, {}, ['x']]) assert.equal(cleanPhoneName(junk), '', 'only text is a name');
assert.equal(cleanPhoneName('Bartholomew the Great'), 'Bartholomew the');
assert.ok(cleanPhoneName('x'.repeat(500)).length === PHONE_NAME_MAX);
assert.equal(cleanPhoneName('123456789012345🏈'), '123456789012345', 'an emoji is kept whole or left out');
assert.equal(cleanPhoneName('🏈 José O\'Neil'), "🏈 José O'Neil");
// Characters nobody can see: not a name of their own, no way around the duplicate check, no flipped text.
assert.equal(cleanPhoneName('\u200b\u200b\u2060\ufeff'), '');
assert.equal(cleanPhoneName('Bob\u200b'), 'Bob');
assert.equal(cleanPhoneName('\u202eevaD\u200f'), 'evaD');
assert.equal(cleanPhoneName('B\u200dob'), 'Bob', 'a joiner between letters goes');
for (const emoji of ['👨\u200d👩\u200d👧', '❤\uFE0F\u200d🔥', '🤷🏽\u200d♀\uFE0F']) assert.equal(cleanPhoneName(`Al ${emoji}`), `Al ${emoji}`, 'joined emoji survive');
assert.equal(cleanPhoneName('1234567890123👨\u200d👩'), '1234567890123👨', 'a cut leaves no joiner behind');
console.log('ok   typed names are tidied and cut to length');

assert.equal(seatName('Mike', '2', ['Ann (P1)', 'Stats Riley']), 'Mike');
assert.equal(seatName('mike', '3', ['Mike', 'Ann']), 'mike 3', 'the scoreboard shows capitals, so case does not tell names apart');
assert.equal(seatName('Stats Riley', '2', ['Stats Riley']), 'Stats Riley 2');
assert.equal(seatName('Dave', '2', ['Dave (P1)']), 'Dave 2', "the host's (P1) is not part of the name");
assert.equal(seatName('dave (p1)', '2', ['Dave']), 'dave (p1) 2');
assert.equal(seatName('Bob', '2', ['Bob', 'Bob 2']), 'Bob 3', 'the number goes up until the name is free');
assert.equal(seatName('Bob', '2', ['Bob', 'BOB 2', 'Bob 3 (P1)']), 'Bob 4');
assert.equal(seatName('Bob', '2', ['Bob\u200b']), 'Bob 2');
assert.equal(seatName('Friend (P2)', '2', ['Friend (P1)', 'Friend (P3)']), 'Friend (P2)', 'phones that gave no name are told apart by their seat');
assert.equal(nameKey('Dave (P1)'), nameKey('dave'));
assert.notEqual(nameKey('Friend (P1)'), nameKey('Friend (P2)'));
console.log('ok   equal names are told apart');

assert.ok(isUnnamed('Friend') && isUnnamed('Friend 2') && isUnnamed('Friend (P2)'));
assert.ok(!isUnnamed('Friendly') && !isUnnamed('Mike'));
console.log('ok   only the default name counts as unnamed');
