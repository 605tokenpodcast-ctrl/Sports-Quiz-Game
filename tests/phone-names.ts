// Checks the names players type on their phones: tidying, length, and telling equal names apart.
// Usage: npx tsx tests/phone-names.ts
import assert from 'node:assert/strict';
import {cleanPhoneName, isUnnamed, PHONE_NAME_MAX, seatName} from '../game/names';

assert.equal(cleanPhoneName('  Mike \n  T  '), 'Mike T');
assert.equal(cleanPhoneName('   '), '');
for (const junk of [undefined, null, 7, {}, ['x']]) assert.equal(cleanPhoneName(junk), '', 'only text is a name');
assert.equal(cleanPhoneName('Bartholomew the Great'), 'Bartholomew the');
assert.ok(cleanPhoneName('x'.repeat(500)).length === PHONE_NAME_MAX);
assert.equal(cleanPhoneName('123456789012345🏈'), '123456789012345', 'an emoji is kept whole or left out');
assert.equal(cleanPhoneName('🏈 José O\'Neil'), "🏈 José O'Neil");
console.log('ok   typed names are tidied and cut to length');

assert.equal(seatName('Mike', '2', ['Ann (P1)', 'Stats Riley']), 'Mike');
assert.equal(seatName('mike', '3', ['Mike', 'Ann']), 'mike 3', 'the scoreboard shows capitals, so case does not tell names apart');
assert.equal(seatName('Stats Riley', '2', ['Stats Riley']), 'Stats Riley 2');
console.log('ok   equal names are told apart');

assert.ok(isUnnamed('Friend') && isUnnamed('Friend 2') && isUnnamed('Friend (P2)'));
assert.ok(!isUnnamed('Friendly') && !isUnnamed('Mike'));
console.log('ok   only the default name counts as unnamed');
