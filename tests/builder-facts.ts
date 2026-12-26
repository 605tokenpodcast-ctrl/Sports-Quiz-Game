// Checks the small pieces the question builder leans on to get its facts right:
// downloads that fail loudly, wording helpers, coaching stints and careers.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { download, DownloadError } from '../scripts/download';
import { fixArticles, roughCount, roughSacks, roughYards, takesAn } from '../scripts/wording';

// ---- Downloads ---------------------------------------------------------------
{
  const realFetch = globalThis.fetch;
  const cache = mkdtempSync(join(tmpdir(), 'builder-facts-'));
  let calls = 0;
  /** The next answers the pretend server gives: a status, or 'down' for no answer at all. */
  const serve = (...answers: (number | 'down')[]) => {
    calls = 0;
    (globalThis as any).fetch = async () => {
      const a = answers[Math.min(calls++, answers.length - 1)];
      if (a === 'down') throw new Error('fetch failed');
      return { ok: a === 200, status: a, arrayBuffer: async () => new TextEncoder().encode(`fresh ${calls}`).buffer };
    };
  };
  const failure = async (run: () => Promise<unknown>): Promise<DownloadError> => {
    try {
      await run();
    } catch (e) {
      assert.ok(e instanceof DownloadError, `a DownloadError, not ${e}`);
      return e;
    }
    return assert.fail('the download should have failed');
  };

  // A good download lands in the cache under its own name, with no half-written file left behind.
  serve(200);
  assert.equal((await download(cache, 'games.csv', 'https://example.test/games.csv', false, 1)).toString(), 'fresh 1');
  assert.deepEqual(readdirSync(cache), ['games.csv']);

  // Offline, a file that is already there is used as it is; one that is missing is still fetched.
  serve(200);
  assert.equal((await download(cache, 'games.csv', 'https://example.test/games.csv', true, 1)).toString(), 'fresh 1');
  assert.equal(calls, 0, 'offline: no download for a cached file');
  assert.equal((await download(cache, 'draft.csv', 'https://example.test/draft.csv', true, 1)).toString(), 'fresh 1');
  assert.equal(calls, 1);

  // "No such file" fails at once, names the file and the address, and leaves the old copy alone.
  serve(404);
  const missing = await failure(() => download(cache, 'games.csv', 'https://example.test/games.csv', false, 1));
  assert.equal(missing.status, 404);
  assert.match(missing.message, /404/);
  assert.match(missing.message, /games\.csv from https:\/\/example\.test\/games\.csv/);
  assert.equal(calls, 1, 'a 404 is not tried again');
  assert.equal(readFileSync(join(cache, 'games.csv'), 'utf8'), 'fresh 1', 'the cached copy survives a failed download');
  await failure(() => download(cache, 'never.csv', 'https://example.test/never.csv', true, 1));
  assert.equal(existsSync(join(cache, 'never.csv')), false, 'nothing is written for a failed download');

  // A busy server gets two more tries.
  serve(503, 503, 200);
  assert.equal((await download(cache, 'games.csv', 'https://example.test/games.csv', false, 1)).toString(), 'fresh 3');
  assert.equal(calls, 3);
  serve(503);
  assert.equal((await failure(() => download(cache, 'games.csv', 'https://example.test/games.csv', false, 1))).status, 503);
  assert.equal(calls, 3, 'three tries, then it gives up');

  // No answer at all: the same, and the message says why.
  serve('down');
  const down = await failure(() => download(cache, 'trades.csv', 'https://example.test/trades.csv', false, 1));
  assert.equal(down.status, 0);
  assert.match(down.message, /fetch failed.*trades\.csv/);
  assert.equal(calls, 3);
  serve('down', 200);
  assert.equal((await download(cache, 'trades.csv', 'https://example.test/trades.csv', false, 1)).toString(), 'fresh 2');

  // Whatever happened above, only whole files are in the cache.
  assert.deepEqual(readdirSync(cache).sort(), ['draft.csv', 'games.csv', 'trades.csv']);
  globalThis.fetch = realFetch;
}

// ---- "a" or "an" ---------------------------------------------------------------
{
  const cases: [string, string][] = [
    // Numbers said with a vowel first: eight, eighty-five, eleven, eighteen.
    ['broke loose for a 85-yard touchdown', 'broke loose for an 85-yard touchdown'],
    ['a 8-8 finish, a 11-5 season and a 18-point deficit', 'an 8-8 finish, an 11-5 season and an 18-point deficit'],
    ['won a 8-below-zero deep freeze', 'won an 8-below-zero deep freeze'],
    ['a 8th-round pick with a 8.5-sack season', 'an 8th-round pick with an 8.5-sack season'],
    ['A 85-yard punt return. A 11-play drive.', 'An 85-yard punt return. An 11-play drive.'],
    // Numbers that are not: one, one hundred ten, one eighty, seven, ninety.
    ['a 1-yard run, a 110-yard game, a 180-yard game, a 7-9 team, a 90-yard return, a 4.22-second dash', 'a 1-yard run, a 110-yard game, a 180-yard game, a 7-9 team, a 90-yard return, a 4.22-second dash'],
    // Schools and teams filled into a template.
    ['Cowboys receiver CeeDee Lamb, a Oklahoma product, plays', 'Cowboys receiver CeeDee Lamb, an Oklahoma product, plays'],
    ['a Alabama product, a Iowa product, a Ohio State product, a Ole Miss product, a East Carolina product', 'an Alabama product, an Iowa product, an Ohio State product, an Ole Miss product, an East Carolina product'],
    ['a LSU product, a SMU product, a N.C. State product', 'an LSU product, an SMU product, an N.C. State product'],
    ['a Eagles mainstay for 9 seasons, a Oilers mainstay', 'an Eagles mainstay for 9 seasons, an Oilers mainstay'],
    ['jumped a Eagles pass', 'jumped an Eagles pass'],
    // A consonant sound behind a vowel letter, or a spelled-out U: these stay.
    ['a USC product, a Utah product, a UCLA product, a UNLV product, a BYU product, a TCU product', 'a USC product, a Utah product, a UCLA product, a UNLV product, a BYU product, a TCU product'],
    ['a one-handed catch, a once-in-a-lifetime play, a Ouachita Baptist product, a European tour', 'a one-handed catch, a once-in-a-lifetime play, a Ouachita Baptist product, a European tour'],
    ['a 49ers pass, a Lions mainstay, a Notre Dame product', 'a 49ers pass, a Lions mainstay, a Notre Dame product'],
    // What is already right is left alone, and a capital A inside a sentence is not the article.
    ['an upset, an 85-yard run, an hour later, an All-Pro', 'an upset, an 85-yard run, an hour later, an All-Pro'],
    ['Texas A&M, a Texas A&M product, and Plan A if it rains', 'Texas A&M, a Texas A&M product, and Plan A if it rains'],
    ['He ran for 1,000 yards: A Eagles record.', 'He ran for 1,000 yards: An Eagles record.'],
    ['a All-Pro and a NFL record', 'an All-Pro and an NFL record'],
  ];
  for (const [from, to] of cases) assert.equal(fixArticles(from), to);
  for (const w of ['Eagles', 'Oilers', 'Ohio', '85-yard', '8', '11-5', '18th', 'LSU', 'N.C.', 'interception']) assert.equal(takesAn(w), true, w);
  // The last three start with U: those are left as the template wrote them.
  for (const w of ['one-yard', 'once', '110-yard', '118', '1,800', 'Ouachita', 'Lions', '49ers', 'NCState', 'SMUT', 'USC', 'Utah', 'undrafted']) assert.equal(takesAn(w), false, w);
}


// ---- Season totals that stay true when the source is a little off ---------------------
// The totals are added up from play-by-play and can miss the official figure by a few yards or half a sack.
{
  // Arian Foster, 2010: 1,614 here, 1,616 officially. Both are "more than 1,600".
  assert.equal(roughYards(1614), 'more than 1,600');
  assert.equal(roughYards(1616), 'more than 1,600');
  // Mike Anderson, 2000: 1,500 here, 1,487 officially. Neither is "more than 1,500".
  assert.equal(roughYards(1500), 'about 1,500');
  assert.equal(roughYards(1509), 'about 1,500');
  assert.equal(roughYards(1491), 'about 1,500');
  assert.equal(roughYards(1510), 'more than 1,500');
  assert.equal(roughYards(1574), 'more than 1,500');
  assert.equal(roughYards(1575), 'nearly 1,600');
  assert.equal(roughYards(1590), 'nearly 1,600');
  assert.equal(roughYards(2105), 'about 2,100');
  assert.equal(roughYards(5477), 'nearly 5,500');
  assert.equal(roughYards(842), 'more than 800');
  assert.equal(roughYards(999), 'about 1,000');
  assert.equal(roughYards(64), 'about 60');
  // A figure ten yards off in either direction never turns a true clue false.
  for (let y = 300; y <= 5600; y++) for (const off of [-9, 9]) {
    const [, word, n] = roughYards(y).match(/^(more than|nearly|about) ([\d,]+)$/)!;
    const said = Number(n.replace(/,/g, '')), real = y + off;
    assert.ok(word === 'more than' ? real > said : word === 'nearly' ? real < said && real >= said - 40 : Math.abs(real - said) < 20, `${y} said as "${roughYards(y)}" when it is really ${real}`);
  }
  // Elvis Dumervil, 2009: 16.5 here, 17 officially.
  assert.equal(roughSacks(16.5), 'more than 16');
  assert.equal(roughSacks(17), 'more than 16');
  assert.equal(roughSacks(22.5), 'more than 22');
  assert.equal(roughSacks(8), 'more than 7');

  // Counts from play-by-play, one to three off: Kitna's sacks in 2007 (51 officially), Forte's 2008 catches (63), Bell's 2017 (85).
  assert.equal(roughCount(48), 'more than 40');
  assert.equal(roughCount(64), 'more than 60');
  assert.equal(roughCount(86), 'more than 80');
  assert.equal(roughCount(50), 'more than 45');
  assert.equal(roughCount(13), '');
  for (let n = 20; n < 160; n++) assert.ok(Number(roughCount(n).split(' ').pop()) < n - 3, `${n} said as "${roughCount(n)}"`);
}

console.log('builder facts: ok');
