// The question modes: the picker on the start screen, a Pop Culture game with a phone and a stream
// screen, a reload in the middle (the game keeps its own mode), used categories that are thrown
// away, a result that lands on that mode's own leaderboard, and the Daily Drive and episode codes.
// Uses a local PeerJS signaling server, so it needs the `peer` package:
//   npm i --no-save peer@1 && npm run test:modes
import {createRequire} from 'node:module';
import {createServer} from 'vite';
import {rightAnswers} from './right-answers.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
const {PeerServer} = require('peer');

const PEER_PORT = 9076;
const PORT = 5191;
const peerServer = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
Object.assign(process.env, {VITE_PEER_HOST: '127.0.0.1', VITE_PEER_PORT: String(PEER_PORT), VITE_PEER_PATH: '/', VITE_PEER_SECURE: 'false'});
const server = await createServer({server: {port: PORT, strictPort: true, host: '127.0.0.1'}, logLevel: 'error'});
await server.listen();
const browser = await chromium.launch();
const errors = [];
let failed = false;
const check = (ok, label) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failed = true;
};
const base = `http://127.0.0.1:${PORT}/`;
const room = `TEST-${Math.floor(1000 + Math.random() * 9000)}`;
const answers = rightAnswers();
const open = async (url, viewport, settings = {}) => {
  const ctx = await browser.newContext({viewport});
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  page.on('response', async (res) => {
    if (res.url().includes('questions/pop.json') && res.ok()) answers.learn(await res.json().catch(() => ({categories: []})));
  });
  for (const [k, v] of Object.entries(settings)) await ctx.addInitScript(([key, value]) => localStorage.getItem(key) === null && localStorage.setItem(key, value), [k, v]);
  await page.goto(url);
  return page;
};
const mode = (page) => page.locator('[role="radiogroup"] [aria-checked="true"]').getAttribute('data-topic');
const ready = (page) => page.waitForSelector('button:has-text("ENTER THE ARENA"):not([disabled])', {timeout: 20000});
const freshness = (page) => page.locator('[data-freshness]').innerText();
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('sportsarena_saved_game') || 'null'));
const history = (page) => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('sports_arena_question_history_v1') || '{}')).flat());

try {
  // The picker: football unless told otherwise, and the choice is kept.
  const host = await open(`${base}?board=2x2&dd=0&room=${room}`, {width: 1280, height: 800});
  await ready(host);
  check((await mode(host)) === 'nfl', 'a new device starts on football');
  await host.click('[data-topic="pop"]');
  await ready(host);
  await host.waitForFunction(() => document.querySelector('[data-freshness]')?.textContent.includes('of 4'));
  const before = await freshness(host);
  const [left, all] = (before.match(/\d+/g) || []).map(Number);
  check(left === all && all >= 400, `Pop Culture opens with every category unused (${before})`);
  await host.reload();
  await ready(host);
  check((await mode(host)) === 'pop', 'the picked mode is still picked after a reload');
  await host.click('text=4-Choice');

  // The others are told what they are about to play.
  const phone = await open(`${base}?room=${room}&role=join`, {width: 390, height: 844});
  await phone.waitForSelector('text=/CONNECTED AS PLAYER/', {timeout: 15000});
  const screen = await open(`${base}?room=${room}&role=screen`, {width: 1280, height: 720});
  await phone.waitForSelector('text=/Tonight it.s Pop Culture/', {timeout: 10000}).then(
    () => check(true, 'the phone in the lobby says it is Pop Culture tonight'),
    () => check(false, 'the phone in the lobby says it is Pop Culture tonight')
  );
  await host.click('text=ENTER THE ARENA');
  await phone.waitForSelector('text=YOUR BANK', {timeout: 20000});
  await host.waitForFunction(() => localStorage.getItem('sportsarena_saved_game'), null, {timeout: 20000});
  const game = await saved(host);
  check(game.topic === 'POP', 'the saved game knows its mode');
  const dealt = [...new Set(JSON.stringify(game).match(/"(?:pop|classic|nfl)_[^"]*__[^"]*"/g) || [])];
  check(dealt.length > 0 && dealt.every((id) => id.startsWith('"pop_')), `only Pop Culture clues are dealt (${dealt.length})`);
  await screen.waitForSelector('text=/Pop Culture/i', {timeout: 10000}).then(
    () => check(true, 'the stream screen names the mode'),
    () => check(false, 'the stream screen names the mode')
  );
  check((await screen.evaluate(() => document.documentElement.dataset.topic)) === 'POP', "the stream screen has the mode's own stage");
  const columns = await host.evaluate(() => JSON.parse(localStorage.getItem('sportsarena_saved_game')).round1Board.map((c) => c.title.toUpperCase()));
  const same = await screen
    .waitForFunction((titles) => titles.every((t) => document.body.innerText.toUpperCase().includes(t)), columns, {timeout: 15000})
    .then(() => true, () => false);
  check(columns.length === 2 && same, `the stream screen shows the same categories (${columns.join(', ')})`);

  // Plays on until the host's page passes the test: both seats answer, and the other seat is an AI.
  const seen = new Set();
  const visible = async (page, selector) => {
    const el = page.locator(selector).first();
    return (await el.count()) > 0 && (await el.isVisible()) && (await el.isEnabled({timeout: 500}).catch(() => false));
  };
  const tap = async (page, selector) => (await visible(page, selector)) && (await page.locator(selector).first().click({timeout: 2000}).then(() => true, () => false));
  const playUntil = async (done, ms) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (await done()) return true;
      let acted = false;
      const wager = '[data-final-wager] button:has-text("ALL IN")';
      for (const p of [host, phone]) {
        const box = p.locator('[data-final-wager] input').first();
        if ((await box.count()) && (await box.inputValue({timeout: 500}).catch(() => 'x')) === '' && (await tap(p, wager))) acted = true;
        else if (await tap(p, 'button:has-text("LOCK IN WAGER"), button:has-text("LOCK WAGER"), button:has-text("LOCK IN MY WAGER")')) acted = true;
        else if (await tap(p, 'button:has-text("BUZZ IN NOW"), button:has-text("TAP TO BUZZ IN!")')) acted = true;
        else if (p === host && (await answers.pick(p))) acted = true;
        else if (p === phone && (await tap(p, 'button.border-2.border-amber-400'))) acted = true;
        else if (await tap(p, 'button:has-text("SUBMIT FINAL ANSWER"), button:has-text("SHOW RESULTS"), button:has-text("SEE FINAL RESULTS")')) acted = true;
      }
      if (acted) continue;
      const body = await host.locator('body').innerText();
      if (body.includes('ROUND 2')) seen.add('round 2');
      if (body.includes('Your turn! Select any clue tile.') && (await tap(host, 'button:has-text("$"):not([disabled])'))) continue;
      if ((await visible(phone, 'text=YOU HAVE BOARD CONTROL')) && (await tap(phone, 'button.border-amber-500\\/60:not([disabled])'))) continue;
      await host.waitForTimeout(250);
    }
    return false;
  };
  const one = await playUntil(async () => ((await saved(host))?.answeredClueIds.length ?? 0) >= 1, 60000);
  check(one, 'a Pop Culture clue is played with a phone at the table');
  const used = (await history(host)).filter((id) => id.startsWith('c:pop_'));
  check(used.length >= 1, `its category is marked as used up (${used.join(', ')})`);
  check((await history(phone)).some((id) => used.includes(id)), 'and the phone remembers that too');

  // The device's own choice changes, but a reloaded game stays in the mode it was started in.
  await host.evaluate(() => Object.keys(localStorage).forEach((k) => localStorage.getItem(k) === 'POP' && localStorage.setItem(k, 'CLASSIC')));
  await host.reload();
  await host.waitForSelector('text=RESUME GAME', {timeout: 20000});
  await host.click('text=RESUME GAME');
  await phone.waitForSelector('text=YOUR BANK', {timeout: 30000});
  const resumed = await saved(host);
  check(resumed.topic === 'POP' && (await host.evaluate(() => document.documentElement.dataset.topic)) === 'POP', 'a reloaded game goes on as Pop Culture');

  const over = await playUntil(() => visible(host, 'text=PLAY AGAIN'), 240000);
  if (!over) for (const [name, p] of [['host', host], ['phone', phone]]) console.log(`     ${name}: ${(await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 900)}`);
  check(over && seen.has('round 2'), 'the game reaches round 2 and the results');
  check((await host.locator('[data-open-pickem]').count()) === 0, "NFL Pick'em is not offered after a Pop Culture game");
  const boards = await host.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('sport_trivia_leaderboards_') && localStorage.getItem(k) !== '[]'));
  check(boards.length > 0 && boards.every((k) => k.endsWith('_POP')), `the result is on Pop Culture's own leaderboard (${boards.join(', ')})`);

  // The results lead back to the start screen, where the same room can go on in another mode.
  await host.click('text=CHANGE QUESTION MODE');
  await host.click('[data-topic="classic"]');
  await ready(host);
  await phone.waitForSelector('text=/Tonight it.s Classic/', {timeout: 10000}).then(
    () => check(true, 'after a game the host picks another mode and the phone, still in the room, hears about it'),
    () => check(false, 'after a game the host picks another mode and the phone, still in the room, hears about it')
  );
  await host.click('text=ENTER THE ARENA');
  await phone.waitForSelector('text=YOUR BANK', {timeout: 20000});
  await host.waitForFunction(() => JSON.parse(localStorage.getItem('sportsarena_saved_game') || '{}').topic === 'CLASSIC', null, {timeout: 20000}).catch(() => {});
  const second = await saved(host);
  check(second?.topic === 'CLASSIC' && second.round1Board.every((c) => c.id.startsWith('classic_')), 'and the next game is a Classic one');

  // On another start screen the used categories are gone from the count.
  const later = await open(`${base}?mode=pop`, {width: 390, height: 844}, {sports_arena_question_history_v1: await host.evaluate(() => localStorage.getItem('sports_arena_question_history_v1'))});
  await ready(later);
  const gone = [...new Set((await history(later)).filter((id) => id.startsWith('c:pop_')))].length;
  const after = await freshness(later);
  check(gone >= 4 && Number(after.match(/\d+/)?.[0]) === all - gone, `the ${gone} categories just played are off the list (${after})`);
  await later.click('[data-topic="classic"]');
  await later.waitForFunction((n) => document.querySelector('[data-freshness]')?.textContent.startsWith(String(n)), all, {timeout: 20000}).then(
    () => check(true, 'Classic still has all of its own'),
    async () => check(false, `Classic still has all of its own (${await freshness(later)})`)
  );

  // Daily Drive, from a shared link: that mode's five questions, and its own one-a-day.
  const daily = await open(`${base}?daily=1&mode=classic`, {width: 390, height: 844});
  await daily.waitForSelector('[data-daily-clue="0"]', {timeout: 20000});
  check(/Classic/.test(await daily.locator('[aria-label="Daily Drive"]').innerText()), 'the Daily Drive link opens the Classic drive');
  for (let i = 0; i < 5; i++) {
    await daily.locator('[data-daily-option="right"]').click();
    await daily.locator('button:has-text("Next question"), button:has-text("See my drive")').first().click({timeout: 3000}).catch(() => {});
  }
  check(/3,000/.test(await daily.locator('[data-daily="done"]').innerText()), 'five right answers make a $3,000 drive');
  await daily.click('text=Back to the game');
  await daily.click('[data-topic="pop"]');
  await ready(daily);
  await daily.click('button:has-text("Daily Drive")');
  check(await daily.locator('[data-daily-clue="0"]').isVisible(), "Pop Culture's drive is still to be played");

  // A football drive's link without a mode is from before there were others; a pick beats the link.
  const old = await open(`${base}?daily=1`, {width: 390, height: 844}, {question_mode: 'POP'});
  await old.waitForSelector('[data-daily-clue="0"]', {timeout: 20000});
  check(/Football/.test(await old.locator('[aria-label="Daily Drive"]').innerText()), "a link without a mode is football's drive");
  await old.click('[aria-label="Daily Drive"] >> [aria-label="Close"]');
  await old.click('[data-topic="classic"]');
  await old.reload();
  await ready(old);
  check((await mode(old)) === 'classic', 'a mode picked by hand stays after a reload, whatever the link said');

  // An episode code carries its mode: two devices, one of them set to football, get the same boards.
  const boardOf = async (viewport) => {
    const page = await open(`${base}?episode=FC-7KQ2`, viewport);
    await ready(page);
    const m = await mode(page);
    await page.click('text=ENTER THE ARENA');
    await page.waitForFunction(() => localStorage.getItem('sportsarena_saved_game'), null, {timeout: 20000});
    return `${m}: ${(await saved(page)).round1Board.map((c) => c.title).join(', ')}`;
  };
  const [a, b] = [await boardOf({width: 390, height: 844}), await boardOf({width: 1280, height: 800})];
  check(a === b && a.startsWith('classic: '), `an episode code deals the same Classic board on two devices (${a})`);
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (e) {
  console.log(`FAIL ${e.message}`);
  failed = true;
} finally {
  await browser.close();
  await server.close();
  peerServer.close?.();
}
process.exit(failed ? 1 : 0);
