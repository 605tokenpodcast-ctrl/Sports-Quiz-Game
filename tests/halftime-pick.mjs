// Round 2 has to start when an AI player picks first. The trailing player picks first in
// Round 2, so this plays a solo game where the human answers every clue right and an AI trails
// at halftime, then checks the AI really opens a clue once halftime is over: both when the
// halftime screen runs out by itself and when the host taps "Start Round 2".
// (The AI used to wait forever, and the game sat on "Waiting for opponent pick...".)
// Usage: npm run test:halftime   (needs Chromium for Playwright)
import {createRequire} from 'node:module';
import {createServer} from 'vite';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');

const PORT = 5195;
const server = await createServer({server: {port: PORT, strictPort: true, host: '127.0.0.1'}, logLevel: 'error'});
await server.listen();
const browser = await chromium.launch();
const errors = [];
let failed = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const letters = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const choiceText = (s) => letters((s || '').replace(/\s*\([^)]*\)/g, ''));

/** Plays Round 1 with every answer right. Returns 'ai-picked', 'stalled' or 'human-picks' (the human trailed: nothing to check). */
async function play(skipHalftime) {
  const ctx = await browser.newContext({viewport: {width: 1000, height: 800}});
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  // The easiest AI, so the human leads at halftime almost every time.
  await page.addInitScript(() => localStorage.setItem('quiz_ai_difficulty', 'EASY'));
  // Read the question bank as it loads, to know every right answer.
  const entries = [];
  await page.route('**/questions/nfl.json', async (route) => {
    const res = await route.fetch();
    const bank = await res.json();
    for (const c of bank.categories) for (const e of c.entries) entries.push(e);
    await route.fulfill({response: res, json: bank});
  });
  const answerTo = (shown) => {
    const t = letters(shown);
    if (!t) return null;
    const hit =
      entries.find((e) => letters(e.clue) === t) ||
      entries.find((e) => e.hints?.length && t.startsWith(letters(e.hints[0]))) ||
      entries.find((e) => letters(e.clue).includes(t) || t.includes(letters(e.clue)));
    return hit ? hit.answer : null;
  };
  const visible = async (selector) => {
    const el = page.locator(selector).first();
    try {
      return (await el.count()) > 0 && (await el.isVisible()) && (await el.isEnabled({timeout: 300}));
    } catch {
      return false;
    }
  };
  const tap = async (selector) => {
    if (!(await visible(selector))) return false;
    await page.locator(selector).first().click({timeout: 1500}).catch(() => {});
    return true;
  };

  try {
    // A tiny board with no Daily Double, so Round 1 is four quick clues.
    await page.goto(`http://127.0.0.1:${PORT}/?board=2x2&dd=0`);
    await page.click('text=4-Choice');
    await page.click('text=ENTER THE ARENA', {timeout: 20000});

    let sawHalftime = false;
    const deadline = Date.now() + 3 * 60 * 1000;
    while (Date.now() < deadline) {
      if (await visible('[data-halftime]')) {
        sawHalftime = true;
        if (skipHalftime) await tap('[data-halftime] button:has-text("Start Round 2")');
        await sleep(200);
        continue;
      }
      if (sawHalftime) break;
      if (await tap('[data-go-for-two] button:has-text("Take the points")')) continue;
      if (await tap('button:has-text("BUZZ IN NOW")')) continue;
      if (await visible('button[aria-label^="Answer "]')) {
        const clue = await page.locator('.anim-clue-in p').first().innerText().catch(() => '');
        const answer = answerTo(clue.replace(/^Hint \d+ of \d+/i, ''));
        const buttons = page.locator('button[aria-label^="Answer "]');
        for (let i = 0; i < (await buttons.count()); i++) {
          const label = (await buttons.nth(i).getAttribute('aria-label').catch(() => '')) || '';
          if (answer !== null && choiceText(label.replace(/^Answer [A-H]: /, '')) === choiceText(answer)) {
            await buttons.nth(i).click({timeout: 1500}).catch(() => {});
            break;
          }
        }
        await sleep(150);
        continue;
      }
      const body = await page.locator('body').innerText();
      if (body.includes('Your turn! Select any clue tile.') && (await tap('button[data-tile]:not([disabled])'))) continue;
      await sleep(100);
    }
    if (!sawHalftime) throw new Error('the game never reached halftime');

    // Halftime is over. Either the human picks first (they trailed), or an AI has to open a clue.
    const until = Date.now() + 20000;
    while (Date.now() < until) {
      if ((await page.locator('.anim-clue-in').count()) > 0) return 'ai-picked';
      const body = await page.locator('body').innerText();
      if (body.includes('Your turn! Select any clue tile.')) return 'human-picks';
      await sleep(250);
    }
    return 'stalled';
  } finally {
    await ctx.close();
  }
}

try {
  for (const skipHalftime of [false, true]) {
    const how = skipHalftime ? 'after "Start Round 2" is tapped' : 'after halftime runs out';
    let result = 'human-picks';
    // The human answers everything right, but an AI can still win every buzz: play again then.
    for (let attempt = 0; attempt < 4 && result === 'human-picks'; attempt++) result = await play(skipHalftime);
    if (result === 'ai-picked') console.log(`ok   an AI with the first pick of Round 2 opens a clue ${how}`);
    else {
      failed = true;
      console.log(result === 'stalled' ? `FAIL Round 2 never started ${how}: the AI with the first pick did not choose a clue` : `FAIL the human trailed at halftime four games in a row (${how})`);
    }
  }
  if (errors.length) {
    failed = true;
    console.log('FAIL page errors:\n  ' + errors.join('\n  '));
  }
} catch (e) {
  failed = true;
  console.log(`FAIL ${e.message}`);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
