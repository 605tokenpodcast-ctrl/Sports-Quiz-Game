// An episode code deals the exact same boards (columns, clues, Final) on any device, whatever
// that device has already seen, and a different code deals a different game.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createFullGameSession, dealWith, rememberGameColumns, resetSeenQuestions, loadExternalQuestionBank, markQuestionsSeen, getActiveCategories} from '../triviaData';
import {episodeLength, newEpisodeCode, normalizeEpisodeCode, seededRandom} from '../utils/episode';
import {liveColumns} from './live-columns';

const bank = JSON.parse(readFileSync(new URL('../public/questions/nfl.json', import.meta.url), 'utf8'));
(globalThis as any).fetch = async () => ({ok: true, json: async () => bank});
await loadExternalQuestionBank();

const deal = (code: string) => {
  const s = dealWith(seededRandom(code), () => createFullGameSession('MEDIUM', episodeLength(code)));
  return JSON.stringify([s.round1Board, s.round2Board].map((b) => b.map((c) => [c.id, c.clues.map((q) => q.id)])).concat([[s.finalClue.id]]));
};

const first = deal('F-7KQ2');
const codes = Array.from({length: 24}, (_, i) => `${i % 3 ? 'F' : 'S'}-${String(i).padStart(4, 'A')}`);
const fresh = codes.map(deal);
const live = liveColumns(bank);
fresh.forEach((game, i) => {
  const boards = JSON.parse(game).slice(0, 2) as [string, string[]][][];
  // With a code nothing counts as seen, so both current columns are always on while they are in season.
  assert.equal(boards[0].some(([id]) => id === 'nfl_this_week'), live.thisWeek, `${codes[i]}: This Week in the NFL ${live.thisWeek ? 'is missing' : 'out of season'}`);
  assert.equal(boards[1].some(([id]) => id === 'nfl_this_season'), live.season, `${codes[i]}: the season so far ${live.season ? 'is missing' : 'out of season'}`);
  // With or without them the boards are full.
  const [columns, tiles] = codes[i].startsWith('S') ? [5, 3] : [6, 5];
  for (const b of boards) assert.ok(b.length === columns && b.every(([, ids]) => ids.length === tiles), `${codes[i]}: a board with holes`);
});
console.log(`ok   coded boards are full, ${live.thisWeek ? 'with' : 'and out of season without'} This Week in the NFL and ${live.season ? 'with' : 'without'} the season so far`);
// A device that has seen half the bank still gets the same game.
markQuestionsSeen(getActiveCategories().flatMap((c) => c.clues.filter((_, i) => i % 2 === 0).map((q) => q.id)));
assert.equal(deal('F-7KQ2'), first);
// So does one that has seen the whole bank, and has just played those very columns.
rememberGameColumns(getActiveCategories().map((c) => c.id));
markQuestionsSeen(getActiveCategories().flatMap((c) => c.clues.map((q) => q.id)));
assert.equal(codes.map(deal).filter((game, i) => game !== fresh[i]).length, 0, 'a coded game changed with what the device has seen');
resetSeenQuestions();
assert.equal(codes.map(deal).filter((game, i) => game !== fresh[i]).length, 0, 'a coded game changed with what the device has seen');
console.log('ok   the same code deals the same boards and Final, whatever this device has seen');
assert.notEqual(deal('F-9ZZ3'), first);
console.log('ok   another code deals another game');
assert.equal(JSON.parse(deal('S-7KQ2'))[0][0][1].length, 3);
console.log('ok   an S code deals a short game');
assert.equal(normalizeEpisodeCode(' f 7kq2 '), 'F-7KQ2');
assert.equal(normalizeEpisodeCode('hello'), '');
assert.match(newEpisodeCode('SHORT'), /^S-[A-Z2-9]{4}$/);
console.log('ok   codes are tidied as typed, and new codes carry the game length');
