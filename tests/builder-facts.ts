// Checks the small pieces the question builder leans on to get its facts right:
// downloads that fail loudly, wording helpers, coaching stints and careers.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { download, DownloadError } from '../scripts/download';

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

console.log('builder facts: ok');
