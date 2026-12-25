// The wager boxes have to do what you type. Plays solo games on a tiny board in a headless
// browser and checks:
//  - a Daily Double wager locked right away doesn't leave the gold splash on the screen;
//  - the host's Daily Double box can be cleared, typing 300 leaves 300, nothing is clamped while
//    typing, the lock button is off while the box is empty, the allowed range is shown, and the
//    amount is clamped when it is locked;
//  - the Final Showdown box starts empty (not at the whole bank), LOCK IN is off until an amount
//    is entered, and there are quick buttons for $0, half and all in;
//  - a player too far behind gets a HAIL MARY button, and the Final is played for that amount.
// Usage: node tests/wager-boxes.mjs   (needs Chromium for Playwright)
import {createRequire} from 'node:module';
import {createServer} from 'vite';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');

const PORT = 5193;
const server = await createServer({server: {port: PORT, strictPort: true, host: '127.0.0.1'}, logLevel: 'error'});
await server.listen();
const browser = await chromium.launch();
const errors = [];
let failed = false;
const check = (ok, label) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failed = true;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const letters = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const choiceText = (s) => letters((s || '').replace(/\s*\([^)]*\)/g, ''));
const LOCK = 'button:has-text("LOCK IN WAGER & REVEAL CLUE")';

/** A solo game on the 2x2 board: the Daily Double is the last tile of the first column, and the human picks first. */
async function newGame() {
  const ctx = await browser.newContext({viewport: {width: 1000, height: 800}});
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  // The easiest AI, so the human usually keeps the board and has money for the Final.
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
  /** Clicks the right choice for the open clue (or the first one when the answer isn't known). */
  const answer = async () => {
    const clue = await page.locator('.anim-clue-in p').first().innerText().catch(() => '');
    const right = answerTo(clue.replace(/^Hint \d+ of \d+/i, ''));
    const buttons = page.locator('button[aria-label^="Answer "]');
    const n = await buttons.count();
    for (let i = 0; i < n; i++) {
      const label = (await buttons.nth(i).getAttribute('aria-label').catch(() => '')) || '';
      if (right !== null && choiceText(label.replace(/^Answer [A-H]: /, '')) === choiceText(right)) {
        await buttons.nth(i).click({timeout: 1500}).catch(() => {});
        return;
      }
    }
    if (n) await buttons.first().click({timeout: 1500}).catch(() => {});
  };
  await page.goto(`http://127.0.0.1:${PORT}/?board=2x2`);
  await page.click('text=4-Choice');
  await page.click('text=ENTER THE ARENA', {timeout: 20000});
  await page.waitForSelector('button[data-tile="0-1"]:not([disabled])', {timeout: 15000});
  return {ctx, page, visible, tap, answer};
}

/** B3: lock the Daily Double wager while the splash is still up. */
async function quickLock() {
  const {ctx, page} = await newGame();
  try {
    await page.click('button[data-tile="0-1"]');
    await page.waitForSelector('[data-splash="DAILY_DOUBLE"]', {timeout: 5000});
    await page.click(LOCK, {timeout: 5000}); // well inside the splash's 1.7 s
    await sleep(3000);
    check((await page.locator('[data-splash]').count()) === 0, 'the Daily Double splash is gone 3 s after a quick wager lock');
  } finally {
    await ctx.close();
  }
}

/** B1 on the first Daily Double, then B2 at the Final. Returns false when the human had no money for the Final. */
async function boxes(lastTry) {
  const {ctx, page, visible, tap, answer} = await newGame();
  try {
    await page.click('button[data-tile="0-1"]');
    const box = page.locator('input[aria-label="Daily Double wager in dollars"]');
    await box.waitFor({timeout: 5000});
    const lock = page.locator(LOCK);
    await box.fill('');
    check((await box.inputValue()) === '', `the Daily Double box can be cleared (it shows "${await box.inputValue()}")`);
    check(await lock.isDisabled(), 'the Daily Double lock button is off while the box is empty');
    await box.click();
    await page.keyboard.type('300');
    check((await box.inputValue()) === '300', `typing 300 leaves 300 (it shows "${await box.inputValue()}")`);
    const range = (await page.locator('[data-wager-range]').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    check(/\$5\b.*\$400\b/.test(range), `the allowed range is shown next to the box ("${range}")`);
    await box.fill('99999');
    check((await box.inputValue()) === '99999', `nothing is clamped while typing (it shows "${await box.inputValue()}")`);
    check(await lock.isEnabled(), 'the lock button is on once an amount is typed');
    await lock.click();
    const locked = await page
      .waitForSelector('text=/Wager locked at \\$400!/', {timeout: 4000})
      .then(() => true, () => false);
    check(locked, 'locking $99,999 with $0 in the bank locks the most allowed, $400');

    // Play on to the Final Showdown, answering right.
    const finalBox = page.locator('input[aria-label="Player 1 Final Showdown wager in dollars"]');
    const deadline = Date.now() + 5 * 60 * 1000;
    let atFinal = false;
    while (Date.now() < deadline) {
      if ((await finalBox.count()) > 0) {
        atFinal = true;
        break;
      }
      const body = await page.locator('body').innerText();
      if (body.includes('THE FINAL SHOWDOWN')) break; // the human sits out, or nobody plays
      if (await tap('[data-halftime] button:has-text("Start Round 2")')) continue;
      if (await tap('[data-go-for-two] button:has-text("Take the points")')) continue;
      if (await tap(LOCK)) continue; // a second Daily Double
      if (await tap('button:has-text("BUZZ IN NOW")')) continue;
      if (await visible('button[aria-label^="Answer "]')) {
        await answer();
        await sleep(150);
        continue;
      }
      if (body.includes('Your turn! Select any clue tile.') && (await tap('button[data-tile]:not([disabled])'))) continue;
      await sleep(100);
    }
    if (!atFinal) {
      if (lastTry) check(false, 'the human reached the Final Showdown with money in the bank');
      return false;
    }

    // At $0 or below the human plays a Hail Mary (checked on its own), and there is no bank to go all in with.
    if (!(await page.locator('text=/\\(Bank: \\$[1-9]/').count())) {
      if (lastTry) check(false, 'the human reached the Final Showdown with money in the bank');
      return false;
    }
    const bankText = await page.locator('text=/\\(Bank: \\$[\\d,]+\\)/').first().innerText();
    const bank = Number(bankText.match(/Bank: \$([\d,]+)/)[1].replace(/,/g, ''));
    check((await finalBox.inputValue()) === '', `the Final wager box starts empty with $${bank} in the bank (it shows "${await finalBox.inputValue()}")`);
    check(await page.locator(LOCK).isDisabled(), 'LOCK IN is off until an amount is entered');
    const quick = (label) => page.locator('[data-final-wager] button', {hasText: new RegExp(`^${label}$`)}).first();
    await quick('ALL IN').click({timeout: 2000}).catch(() => {});
    check((await finalBox.inputValue()) === String(bank), `ALL IN fills in the whole bank (it shows "${await finalBox.inputValue()}")`);

    // A host reload during the wagers: the Final starts over at the wagers, with an empty box and a fresh clock.
    await sleep(4000);
    const before = (await page.locator('[data-final-clock]').first().innerText().catch(() => '')).trim();
    check(/^0:5\d$/.test(before), `the Final wager clock is counting down (${before || 'no clock'})`);
    await page.reload();
    await page.waitForSelector('text=RESUME GAME', {timeout: 15000});
    await page.click('text=RESUME GAME');
    await finalBox.waitFor({timeout: 10000});
    check((await finalBox.inputValue()) === '', `after a host reload the Final wager box is empty again (it shows "${await finalBox.inputValue()}")`);
    const after = (await page.locator('[data-final-clock]').first().innerText().catch(() => '')).trim();
    check(/^(1:00|0:59)$/.test(after), `and the wager clock starts over (${after || 'no clock'})`);
    check(await page.locator(LOCK).isDisabled(), 'and LOCK IN is off until an amount is entered again');
    await quick('\\$0').click({timeout: 2000}).catch(() => {});
    check((await finalBox.inputValue()) === '0', `$0 fills in 0 (it shows "${await finalBox.inputValue()}")`);
    check(await page.locator(LOCK).isEnabled().catch(() => false), 'LOCK IN is on with $0 entered');
    await quick('HALF').click({timeout: 2000}).catch(() => {});
    const half = Math.floor(bank / 2);
    check((await finalBox.inputValue()) === String(half), `HALF fills in half the bank (it shows "${await finalBox.inputValue()}")`);
    await page.locator(LOCK).click({timeout: 2000}).catch(() => {});
    // Answer the Final and read the wager off the results.
    await page.waitForSelector('button:has-text("SUBMIT FINAL ANSWER")', {timeout: 5000}).catch(() => {});
    await tap('button:has(span:text-matches("^[A-H]$"))');
    await tap('button:has-text("SUBMIT FINAL ANSWER")');
    const result = await page
      .waitForSelector(`text=/^[+-]\\$${half.toLocaleString('en-US')}$/`, {timeout: 30000})
      .then(() => true, () => false);
    check(result, `the Final was played for the $${half.toLocaleString('en-US')} that was locked`);
    return true;
  } finally {
    await ctx.close();
  }
}

/** HAIL MARY: a saved game put at the Final with the human in the red, picked up again. */
async function hailMary() {
  const {ctx, page} = await newGame();
  try {
    await page.waitForFunction(() => localStorage.getItem('sportsarena_saved_game'), null, {timeout: 10000});
    // Before the page's own scripts run, so the running game can't save over it.
    await page.addInitScript(() => {
      const g = JSON.parse(localStorage.getItem('sportsarena_saved_game') || 'null');
      if (!g) return;
      g.currentRound = 'FINAL_SHOWDOWN';
      g.contestants.player.score = -500;
      g.contestants.coach.score = 5000;
      g.contestants.analyst.score = 2000;
      localStorage.setItem('sportsarena_saved_game', JSON.stringify(g));
    });
    await page.reload();
    await page.click('text=RESUME GAME', {timeout: 15000});
    const box = page.locator('input[aria-label="Player 1 Final Showdown wager in dollars"]');
    await box.waitFor({timeout: 10000});
    check(await page.locator('text=(Bank: -$500)').first().isVisible().catch(() => false), 'a player with -$500 plays the Final, and the bank reads -$500');
    const hail = page.locator('[data-hail-mary] button');
    check(/HAIL MARY \$5,501/.test(await hail.innerText().catch(() => '')), 'HAIL MARY offers $5,501 against a leader with $5,000');
    await box.fill('99999');
    check((await box.inputValue()) === '5501', `typing more stops at the Hail Mary (it shows "${await box.inputValue()}")`);
    await box.fill('');
    await hail.click();
    check((await box.inputValue()) === '5501', `HAIL MARY fills in its amount (it shows "${await box.inputValue()}")`);
    for (const [width, height] of [[360, 640], [640, 360]]) {
      await page.setViewportSize({width, height});
      await sleep(300);
      await hail.scrollIntoViewIfNeeded();
      const b = await hail.boundingBox();
      check(b && b.x >= 0 && b.x + b.width <= width && b.height >= 44, `HAIL MARY fits a ${width}x${height} phone`);
      if (process.env.SHOT) await page.screenshot({path: `${process.env.SHOT}-${width}.png`});
    }
    await page.locator(LOCK).click({timeout: 3000});
    await page.waitForSelector('button:has-text("SUBMIT FINAL ANSWER")', {timeout: 5000});
    await page.locator('button:has(span:text-matches("^[A-H]$"))').first().click({timeout: 3000});
    await page.click('button:has-text("SUBMIT FINAL ANSWER")');
    const result = await page
      .waitForSelector('text=/^[+-]\\$5,501$/', {timeout: 30000})
      .then(() => true, () => false);
    check(result, 'the Final was played for the $5,501 Hail Mary');
  } finally {
    await ctx.close();
  }
}

try {
  await quickLock();
  await hailMary();
  // The human answers everything right, but can still end Round 2 with no money: play again then.
  for (let attempt = 1; attempt <= 3; attempt++) if (await boxes(attempt === 3)) break;
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (e) {
  failed = true;
  console.log(`FAIL ${e.message.split('\n')[0]}`);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
