// Plays a solo game in Typed mode in a headless browser, on a tiny 2x2 board, and checks the judge
// from the outside: a right answer in Jeopardy phrasing ("who is brady?", "what are the chiefs?")
// counts, and one of the clue's own wrong choices, typed exactly, does not.
// Usage: node tests/typed-game.mjs   (needs Chromium for Playwright)
import {createRequire} from 'node:module';
import {createServer} from 'vite';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');

const server = await createServer({server: {port: 5187, strictPort: true, host: '127.0.0.1'}, logLevel: 'error'});
await server.listen();
const browser = await chromium.launch();
const errors = [];
let failed = false;

const flat = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const NICKNAMES = /^(.*) (Cardinals|Falcons|Ravens|Bills|Panthers|Bears|Bengals|Browns|Cowboys|Broncos|Lions|Packers|Texans|Colts|Jaguars|Chiefs|Raiders|Chargers|Rams|Dolphins|Vikings|Patriots|Saints|Giants|Jets|Eagles|Steelers|49ers|Seahawks|Buccaneers|Titans|Commanders|Oilers|Redskins)$/;

/** A right answer the way a player might put it. */
function rightReply(entry) {
  const team = entry.answer.match(NICKNAMES);
  if (team) return `what are the ${team[2].toLowerCase()}?`;
  if (entry.kind === 'person') {
    const words = entry.answer.split(' ').filter((w) => !/^(Jr\.?|Sr\.?|II|III|IV|V)$/.test(w));
    return `who is ${words[words.length - 1].toLowerCase()}?`;
  }
  return `what is ${entry.answer.toLowerCase()}?`;
}

try {
  const page = await browser.newPage({viewport: {width: 1000, height: 800}});
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  // The bank the page gets is the bank the test looks answers up in.
  const clues = [];
  await page.route('**/questions/nfl.json', async (route) => {
    const res = await route.fetch();
    const bank = await res.json();
    for (const c of bank.categories) for (const e of c.entries) clues.push({key: flat(e.clue), entry: e});
    await route.fulfill({response: res, json: bank});
  });
  await page.goto('http://127.0.0.1:5187/?board=2x2');
  await page.click('text=Typed Text');
  await page.click('text=ENTER THE ARENA', {timeout: 20000});

  const visible = async (selector) => {
    const el = page.locator(selector).first();
    return (await el.count()) > 0 && (await el.isVisible()) && (await el.isEnabled());
  };
  const tap = async (selector) => {
    if (!(await visible(selector))) return false;
    await page.locator(selector).first().click({timeout: 2000}).catch(() => {});
    return true;
  };
  // The host keeps the game in localStorage for a reload: the player's right and wrong counts are in it.
  const counts = () =>
    page.evaluate(() => {
      try {
        const g = JSON.parse(localStorage.getItem('sportsarena_saved_game') || 'null');
        return g ? [g.matchStats.playerCorrect, g.matchStats.playerWrong] : null;
      } catch {
        return null;
      }
    });

  const typedBox = 'input[placeholder="Type player, team, or stat..."]';
  const tally = {right: 0, wrong: 0, unknown: 0};
  const misses = [];
  let turn = 0;
  const deadline = Date.now() + 5 * 60 * 1000;
  while (Date.now() < deadline) {
    if (await visible('text=PLAY AGAIN')) break;
    const body = flat(await page.locator('body').innerText());
    if (await tap('button:has-text("LOCK IN WAGER & REVEAL CLUE")')) continue;
    if (await tap('button:has-text("BUZZ IN NOW")')) continue;
    if (await tap('[data-go-for-two] button:has-text("Go for two")')) continue;
    if (await visible(typedBox)) {
      const found = clues.find((c) => body.includes(c.key))?.entry;
      // Every other clue gets one of its own wrong choices instead of the answer.
      const wantRight = Boolean(found) && turn++ % 2 === 0;
      const reply = !found ? 'no idea' : wantRight ? rightReply(found) : found.distractors[0];
      const before = await counts();
      await page.fill(typedBox, reply);
      await page.press(typedBox, 'Enter');
      let after = before;
      for (let i = 0; i < 60 && String(after) === String(before); i++) {
        await page.waitForTimeout(200);
        after = (await counts()) ?? after;
      }
      if (!found || !before || !after || String(after) === String(before)) {
        tally.unknown++;
        continue;
      }
      const judgedRight = after[0] > before[0];
      if (judgedRight === wantRight) tally[wantRight ? 'right' : 'wrong']++;
      else misses.push(`"${reply}" for "${found.answer}" was judged ${judgedRight ? 'right' : 'wrong'}`);
      continue;
    }
    const finalBox = 'input[placeholder*="final answer"]';
    if (await visible('button:has-text("SUBMIT FINAL ANSWER")')) {
      if (await visible(finalBox)) await page.fill(finalBox, 'who is tom brady?');
      await tap('button:has-text("SUBMIT FINAL ANSWER")');
      continue;
    }
    if (await tap('button:has-text("SHOW RESULTS"), button:has-text("SEE FINAL RESULTS")')) continue;
    if (body.includes('your turn! select any clue tile.') && (await tap('button:has-text("$"):not([disabled])'))) continue;
    await page.waitForTimeout(250);
  }

  const finished = await visible('text=PLAY AGAIN');
  console.log(finished ? 'ok   a Typed game reached the results screen' : 'FAIL the Typed game did not finish in 5 minutes');
  console.log(`     right answers in Jeopardy phrasing judged right: ${tally.right}; own wrong choices judged wrong: ${tally.wrong}; not checked: ${tally.unknown}`);
  for (const m of misses) console.log(`FAIL ${m}`);
  if (!tally.right) console.log('FAIL no right answer was typed and judged right');
  if (!tally.wrong) console.log('FAIL no wrong choice was typed and judged wrong');
  if (!finished || misses.length || !tally.right || !tally.wrong) failed = true;
  if (errors.length) {
    failed = true;
    console.log('FAIL page errors:\n  ' + errors.join('\n  '));
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
