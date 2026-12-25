// A phone that is not there must never hold the game up. Three short games on a one-tile board,
// with real phones on a local PeerJS server:
//  A1. A phone that joined the lobby and left before the start: its seat is skipped. With a
//      playing host whose P2 left, the first pick of Round 2 goes to someone who is there; with a
//      laptop host whose P1 left, someone who is there gets the first pick of the game.
//  A2. Daily Double: the host can lock the usual wager for a phone it has waited on for 15 s,
//      and does so by itself, 5 s after the wagering phone dropped.
//  A3. Final Showdown: a 60 s wager clock on the host, the phones and the stream screen. An idle
//      phone's wager locks as entered when it runs out, an away phone sits out with its score,
//      and neither the away phone nor a seat nobody sat in is waited for or gets leaderboard rows.
// Usage: node tests/phone-stalls.mjs   (needs the `peer` package: npm i --no-save peer@1)
//        ONLY=A2 node tests/phone-stalls.mjs runs one of the three games.
import {createRequire} from 'node:module';
import {createServer} from 'vite';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
const {PeerServer} = require('peer');

const PEER_PORT = 9075;
const PORT = 5194;
const ONLY = (process.env.ONLY || 'A1,A2,A3').split(',');
const peerServer = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
Object.assign(process.env, {
  VITE_PEER_HOST: '127.0.0.1',
  VITE_PEER_PORT: String(PEER_PORT),
  VITE_PEER_PATH: '/',
  VITE_PEER_SECURE: 'false',
});
const server = await createServer({server: {port: PORT, strictPort: true, host: '127.0.0.1'}, logLevel: 'error'});
await server.listen();
// On a machine (or in a private network) with only the loopback interface, Chromium offers a
// phone no address to reach the host on unless loopback is allowed, and it only allows that for
// a page that may use the microphone. Harmless where there is a real network.
const browser = await chromium.launch({args: ['--allow-loopback-in-peer-connection']});
const errors = [];
let failed = false;
const check = (ok, label) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failed = true;
  return ok;
};

const base = `http://127.0.0.1:${PORT}/`;
const desktop = {width: 1280, height: 800};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const newRoom = () => `TEST-${Math.floor(1000 + Math.random() * 9000)}`;
const letters = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const choiceText = (s) => letters((s || '').replace(/\s*\([^)]*\)/g, ''));

/** Opens a device. `name`: the player's name on that device. `withBank`: also returns answerTo(clue text). */
const open = async (url, {viewport = desktop, name, withBank = false} = {}) => {
  // Each device gets its own context, so each has its own storage and device id.
  const ctx = await browser.newContext({viewport, permissions: ['microphone']});
  if (name) await ctx.addInitScript((n) => localStorage.setItem('contestant_name', n), name);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  const entries = [];
  if (withBank) {
    // Read the question bank as the host loads it, to know every right answer.
    await page.route('**/questions/nfl.json', async (route) => {
      const res = await route.fetch();
      const bank = await res.json();
      for (const c of bank.categories) for (const e of c.entries) entries.push(e);
      await route.fulfill({response: res, json: bank});
    });
  }
  const answerTo = (shown) => {
    const t = letters(shown);
    if (!t) return null;
    const hit =
      entries.find((e) => letters(e.clue) === t) ||
      entries.find((e) => e.hints?.length && t.startsWith(letters(e.hints[0]))) ||
      entries.find((e) => letters(e.clue).includes(t) || t.includes(letters(e.clue)));
    return hit ? hit.answer : null;
  };
  await page.goto(url);
  return {page, ctx, answerTo};
};
const phone = async (room, name) => {
  const p = await open(`${base}?room=${room}&role=join`, {viewport: {width: 390, height: 844}, name});
  await p.page.waitForSelector('text=/CONNECTED AS PLAYER/', {timeout: 20000});
  return p;
};
const visible = async (page, selector) => {
  // Phones re-render several times a second, so an element can vanish between checks.
  const el = page.locator(selector).first();
  try {
    return (await el.count()) > 0 && (await el.isVisible()) && (await el.isEnabled({timeout: 500}));
  } catch {
    return false;
  }
};
const tap = async (page, selector) => {
  if (!(await visible(page, selector))) return false;
  await page.locator(selector).first().click({timeout: 2000}).catch(() => {});
  return true;
};
/** Waits up to `ms` for `fn` to return something truthy. */
const until = async (fn, ms, step = 250) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => false);
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(step);
  }
};
const text = (page, selector = 'body') => page.locator(selector).first().innerText().catch(() => '');
const joined = async (host) => ((await text(host)).match(/Joined: [^\n]*/) || [''])[0];
const cardOpen = async (host) => (await host.locator('.anim-clue-in').count()) > 0;
/** Clicks the right choice among `buttons` for the clue shown in `clueSelector`. */
const answerRight = async (page, answerTo, buttonSelector, labelPrefix) => {
  if (!(await until(() => visible(page, buttonSelector), 20000))) throw new Error('the answer choices never showed');
  const clue = (await text(page, '.anim-clue-in p')).replace(/^Hint \d+ of \d+/i, '');
  const right = answerTo(clue);
  const buttons = page.locator(buttonSelector);
  const n = await buttons.count();
  for (let i = 0; i < n; i++) {
    const label = ((await buttons.nth(i).getAttribute('aria-label').catch(() => '')) || '').replace(labelPrefix, '');
    if (right !== null && choiceText(label) === choiceText(right)) {
      await buttons.nth(i).click({timeout: 2000});
      return;
    }
  }
  throw new Error(`could not find the right answer to "${clue.slice(0, 70)}"`);
};
const phoneAnswersRight = (p, answerTo) => answerRight(p.page, answerTo, 'button[aria-label^="Answer: "]', /^Answer: /);
/** The lobby: wait for the host to notice that the phone holding `label` (P1, P2, P3) left. */
const leftLobby = async (host, label) => {
  if (!(await until(async () => !(await joined(host)).includes(`(${label})`), 30000))) throw new Error(`the host never noticed that ${label} left the lobby`);
};
const startRound2 = async (host) => {
  if (!(await until(() => visible(host, '[data-halftime]'), 20000))) throw new Error('the game never reached halftime');
  const card = (await text(host, '[data-halftime]')).replace(/\n+/g, ' | ');
  await tap(host, '[data-halftime] button:has-text("Start Round 2")');
  return card;
};

/** A1, playing host: phones P2 and P3 join, P2 leaves in the lobby. Who picks first in Round 2? */
async function playingHostEmptySeat() {
  const room = newRoom();
  const {page: host, ctx, answerTo} = await open(`${base}?board=1x1&dd=0&room=${room}`, {withBank: true});
  await host.click('text=4-Choice');
  const ben = await phone(room, 'Ben');
  const cal = await phone(room, 'Cal');
  try {
    await ben.ctx.close(); // P2 leaves before the game starts
    await leftLobby(host, 'P2');
    await host.click('text=ENTER THE ARENA', {timeout: 5000});
    // Round 1 is one clue. The host answers it right, so the empty seat and P3 both trail at $0.
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline && !(await visible(host, '[data-halftime]'))) {
      if (await tap(host, '[data-go-for-two] button:has-text("Take the points")')) continue;
      if (await tap(host, 'button:has-text("BUZZ IN NOW")')) continue;
      if (await visible(host, 'button[aria-label^="Answer "]')) {
        await answerRight(host, answerTo, 'button[aria-label^="Answer "]', /^Answer [A-H]: /);
        await sleep(300);
        continue;
      }
      if ((await text(host)).includes('Your turn! Select any clue tile.') && (await tap(host, 'button[data-tile]:not([disabled])'))) continue;
      await sleep(150);
    }
    const card = await startRound2(host);
    check(/Cal picks first in Round 2/.test(card), `playing host, P2 left in the lobby: halftime gives the first pick of Round 2 to a player who is there ("${(card.match(/[^|]*picks first[^|]*/) || [card.slice(-80)])[0].trim()}")`);
    check(await until(() => visible(cal.page, 'text=YOU HAVE BOARD CONTROL'), 15000), 'Round 2 starts with that player picking a tile');

    // The Final with everyone there: Cal answers Round 2's clue right, so the host and Cal both have money.
    await cal.page.locator('button:has-text("$400")').first().click();
    if (!(await until(() => tap(cal.page, 'button:has-text("TAP TO BUZZ IN!")'), 40000))) throw new Error('the phone never got to buzz in Round 2');
    await phoneAnswersRight(cal, answerTo);
    const wagerBox = 'input[aria-label="Final Showdown wager in dollars"]';
    const atFinal = await until(async () => {
      await tap(cal.page, '[data-go-for-two] button:has-text("Take the points")');
      return visible(cal.page, wagerBox);
    }, 40000);
    if (!atFinal) throw new Error('the Final wager box never showed on the phone');
    const waiting = host.locator('button:has-text("WAITING FOR WAGERS...")');
    check((await waiting.count()) > 0 && (await waiting.isDisabled()), 'playing host: the reveal button waits while the phone has not locked a wager');
    await cal.page.locator('[data-final-wager] button', {hasText: /^HALF$/}).click();
    await cal.page.locator('button:has-text("LOCK WAGER")').click();
    check(await until(() => visible(cal.page, 'text=/Wager locked at \\$200\\./'), 10000), 'phone: HALF then LOCK WAGER locks half of the $400 bank');
    const reveal = host.locator('button:has-text("LOCK IN WAGER & REVEAL CLUE")');
    check(await until(async () => (await reveal.count()) > 0 && (await reveal.isDisabled()), 10000), 'playing host: with the phone locked, the reveal button still waits for the host\'s own wager');
    await host.locator('[data-final-wager] button', {hasText: /^ALL IN$/}).click();
    await reveal.click({timeout: 5000});
    check(await until(() => visible(cal.page, 'button:has-text("LOCK IN ANSWER")'), 15000), 'the Final clue shows once the host has locked too, well before the wager clock runs out');
    check((await text(cal.page, 'main')).includes('Your wager: $200'), 'the phone plays for the $200 it locked');
  } finally {
    await cal.ctx.close().catch(() => {});
    await ctx.close();
  }
}

/** A1, laptop host: three phones join and P1 leaves in the lobby. Then A2 on the two Daily Doubles. */
async function laptopHostDailyDoubles() {
  const room = newRoom();
  const {page: host, ctx, answerTo} = await open(`${base}?board=1x1&room=${room}`, {withBank: true});
  await host.click('text=4-Choice');
  await host.locator('label:has-text("This device only hosts") input').check();
  const ava = await phone(room, 'Ava');
  const ben = await phone(room, 'Ben');
  const cal = await phone(room, 'Cal');
  try {
    await ava.ctx.close(); // P1 leaves before the game starts
    await leftLobby(host, 'P1');
    check(await visible(host, 'button:has-text("ENTER THE ARENA")'), 'laptop host: two phones still in the lobby are enough to start');
    await host.click('text=ENTER THE ARENA', {timeout: 5000});
    // What each device shows, second by second, in case the pick goes somewhere else: printed only when the check fails.
    const started = Date.now();
    const seen = [];
    const look = async () => {
      const line = async (label, page) => `${label}[${(await text(page)).replace(/\s+/g, ' ').slice(0, 220)}]`;
      seen.push(`     ${((Date.now() - started) / 1000).toFixed(1)}s ${await line('host', host)} ${await line('Ben', ben.page)} ${await line('Cal', cal.page)}`);
    };
    const watch = setInterval(() => look().catch(() => {}), 1000);
    const benPicks = await until(() => visible(ben.page, 'text=YOU HAVE BOARD CONTROL'), 15000);
    if (!benPicks) await sleep(15000); // keep looking a while longer, to tell "late" from "never"
    clearInterval(watch);
    if (!check(benPicks, 'laptop host, P1 left in the lobby: a player who is there gets the first pick')) {
      for (const l of seen) console.log(l);
      return;
    }

    // A2, a phone that is there but slow: Ben opens the Daily Double and doesn't lock a wager.
    await ben.page.locator('button:has-text("$200")').first().click();
    await ben.page.waitForSelector('text=SET YOUR DAILY DOUBLE WAGER', {timeout: 10000});
    const t0 = Date.now();
    await sleep(6000);
    check(!(await visible(host, 'button:has-text("Lock in $")')), 'the host is not offered a lock button in the first seconds of a Daily Double wager');
    const offered = await until(() => visible(host, 'button:has-text("Lock in $200 for Ben")'), 25000);
    if (!check(offered, `after waiting 15 s the host card offers "Lock in $200 for Ben" (${((Date.now() - t0) / 1000).toFixed(0)} s in)`)) return;
    await host.click('button:has-text("Lock in $200 for Ben")');
    await phoneAnswersRight(ben, answerTo);
    check(await until(async () => !(await cardOpen(host)), 20000), 'the clue carries on once the host locked the wager');

    // A2, a phone that drops: Cal (trailing, so first to pick in Round 2) opens the Daily Double and is gone.
    await startRound2(host);
    if (!check(await until(() => visible(cal.page, 'text=YOU HAVE BOARD CONTROL'), 15000), 'Round 2: the trailing player who is there picks first')) return;
    await cal.page.locator('button:has-text("$400")').first().click();
    await cal.page.waitForSelector('text=SET YOUR DAILY DOUBLE WAGER', {timeout: 10000});
    await cal.ctx.close();
    const t1 = Date.now();
    const lockedForCal = await until(async () => (await cardOpen(host)) && !(await text(host, '.anim-clue-in')).includes('WAGER CONFIRMATION REQUIRED'), 30000);
    check(lockedForCal, `the host locks the usual wager for a phone that dropped before locking one (${((Date.now() - t1) / 1000).toFixed(0)} s after it dropped)`);
    check(await until(async () => !(await cardOpen(host)), 35000), `the Daily Double then plays out and closes by itself (${((Date.now() - t1) / 1000).toFixed(0)} s after the phone dropped)`);
  } finally {
    for (const p of [ben, cal]) await p.ctx.close().catch(() => {});
    await ctx.close();
  }
}

/** A3: the Final with a seat nobody sat in (P2), a phone that drops during the wagers (P1) and an idle phone (P3). */
async function finalWithIdleAndAwayPhones() {
  const room = newRoom();
  const {page: host, ctx, answerTo} = await open(`${base}?board=1x1&room=${room}`, {withBank: true});
  await host.click('text=4-Choice');
  await host.locator('label:has-text("This device only hosts") input').check();
  const {page: screen, ctx: screenCtx} = await open(`${base}?room=${room}&role=screen`, {viewport: {width: 1280, height: 720}});
  const ava = await phone(room, 'Ava');
  const ben = await phone(room, 'Ben');
  const cal = await phone(room, 'Cal');
  const wagerBox = 'input[aria-label="Final Showdown wager in dollars"]';
  try {
    await ben.ctx.close(); // P2 leaves before the game starts
    await leftLobby(host, 'P2');
    await host.click('text=ENTER THE ARENA', {timeout: 5000});

    // Round 1 is one Daily Double, Ava's (P1 picks first).
    if (!(await until(() => visible(ava.page, 'text=YOU HAVE BOARD CONTROL'), 15000))) throw new Error('P1 never got the first pick');
    await ava.page.locator('button:has-text("$200")').first().click();
    await ava.page.waitForSelector('text=SET YOUR DAILY DOUBLE WAGER', {timeout: 10000});
    const waiting = (await text(host, '.anim-clue-in')).replace(/\n+/g, ' | ');
    check(/Waiting for Ava/i.test(waiting) && !/announces a wager/i.test(waiting), 'laptop host: the card says it is waiting for the phone playing P1, not that P1 "announces a wager"');
    // A changed phone app could send an answer before the wager is locked.
    await ava.page.evaluate(() => window.__p2p.send({type: 'CLIENT_ANSWER', contestantId: 'player', answer: 'no idea'}));
    await sleep(1500);
    const afterEarlyAnswer = await text(host, '.anim-clue-in');
    if (!check(afterEarlyAnswer.includes('WAGER CONFIRMATION REQUIRED') && !/incorrect|correct answer/i.test(afterEarlyAnswer), 'a Daily Double answer sent before the wager is locked is ignored')) return;
    await tap(ava.page, 'button:has-text("CONFIRM $")');
    await phoneAnswersRight(ava, answerTo); // Ava: $200

    // Round 2 is one Daily Double too. Cal trails, so Cal picks (not the empty P2 seat).
    await startRound2(host);
    if (!check(await until(() => visible(cal.page, 'text=YOU HAVE BOARD CONTROL'), 15000), 'laptop host, P2 left in the lobby: the first pick of Round 2 goes to a player who is there')) return;
    await cal.page.locator('button:has-text("$400")').first().click();
    await cal.page.waitForSelector('text=SET YOUR DAILY DOUBLE WAGER', {timeout: 10000});
    await tap(cal.page, 'button:has-text("CONFIRM $")');
    await phoneAnswersRight(cal, answerTo); // Cal: $400

    // The Final: Ava and Cal have money, the empty seat sits out.
    if (!(await until(() => visible(cal.page, wagerBox), 30000))) throw new Error('the Final wager box never showed on the phone');
    const t0 = Date.now();
    const calBox = cal.page.locator(wagerBox);
    const calLock = cal.page.locator('button:has-text("LOCK WAGER")');
    check((await calBox.inputValue()) === '', `phone: the Final wager box starts empty (it shows "${await calBox.inputValue()}")`);
    check(await calLock.isDisabled(), 'phone: LOCK WAGER is off until an amount is entered');
    const quick = await cal.page.locator('[data-final-wager] button').allInnerTexts();
    check(['$0', 'HALF', 'ALL IN'].every((label) => quick.includes(label)), `phone: quick buttons for $0, half and all in (${quick.join(', ') || 'none'})`);
    for (const [who, page] of [['host', host], ['phone', cal.page], ['stream screen', screen]]) {
      // A device can be a moment behind the host: give its screen a few seconds to show the Final.
      const clock = await until(async () => {
        const shown = (await page.locator('[data-final-clock]').first().innerText({timeout: 1000})).trim();
        return /^[01]:\d\d$/.test(shown) ? shown : false;
      }, 10000);
      const instead = clock ? '' : `no clock; the screen shows "${(await text(page)).replace(/\s+/g, ' ').slice(0, 160)}"`;
      check(Boolean(clock), `${who}: the Final wager clock is showing (${clock || instead})`);
    }
    // Ava types a wager and her phone drops. Cal types one and then does nothing.
    await ava.page.locator(wagerBox).fill('150').catch(() => {});
    await ava.ctx.close();
    await calBox.fill('100').catch(() => {});
    check(await calLock.isEnabled().catch(() => false), 'phone: LOCK WAGER is on once an amount is typed');
    const moved = await until(() => visible(cal.page, 'button:has-text("LOCK IN ANSWER")'), 85000);
    const took = (Date.now() - t0) / 1000;
    if (!check(moved, `with one phone idle and one away, the Final moves on by itself when the wager clock runs out (${took.toFixed(0)} s)`)) return;
    check(took > 40, `and not before the clock ran out (${took.toFixed(0)} s)`);
    check((await text(cal.page, 'main')).includes('Your wager: $100'), 'the idle phone plays for the $100 it had typed');
    // Cal answers. Ava is away and sits out, so nothing waits for her.
    await tap(cal.page, 'button:has(span:text-matches("^[A-H]$"))');
    await tap(cal.page, 'button:has-text("LOCK IN ANSWER")');
    if (!check(await until(() => visible(host, 'text=PLAY AGAIN'), 45000), 'the game ends without waiting for the away phone')) return;

    const saved = await host.evaluate(() => ({
      season: JSON.parse(localStorage.getItem('sport_trivia_season_v1') || '[]'),
      boards: Object.keys(localStorage)
        .filter((k) => k.startsWith('sport_trivia_leaderboards_'))
        .flatMap((k) => JSON.parse(localStorage.getItem(k) || '[]')),
    }));
    const seasonNames = saved.season.map((r) => r.name).sort().join(', ');
    const boardNames = [...new Set(saved.boards.map((e) => e.playerName))].sort().join(', ');
    check(seasonNames === 'Ava, Cal', `season rows for the two who played, none for the seat nobody sat in (${seasonNames || 'none'})`);
    check(boardNames === 'Ava, Cal', `leaderboard rows for the two who played, none for the seat nobody sat in (${boardNames || 'none'})`);
    const avaRow = saved.season.find((r) => r.name === 'Ava');
    check(avaRow?.money === 200 && avaRow?.finalsPlayed === 0, `Ava, away when the wagers locked, keeps her $200 and is not marked as having played the Final (${JSON.stringify(avaRow ?? null)})`);
  } finally {
    for (const p of [ava, cal]) await p.ctx.close().catch(() => {});
    await screenCtx.close();
    await ctx.close();
  }
}

const games = {A1: playingHostEmptySeat, A2: laptopHostDailyDoubles, A3: finalWithIdleAndAwayPhones};
try {
  for (const key of Object.keys(games)) {
    if (!ONLY.includes(key)) continue;
    try {
      await games[key]();
    } catch (e) {
      failed = true;
      console.log(`FAIL ${key}: ${e.message.split('\n')[0]}`);
    }
  }
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} finally {
  await browser.close();
  await server.close();
  peerServer.close?.();
}
process.exit(failed ? 1 : 0);
