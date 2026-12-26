// Opens the host's board (short and full game) at phone sizes, upright and sideways, and checks
// that nothing spills off screen, the podiums don't cover any tile, and tiles aren't towers.
// Then, at each size: the Final on a phone that hosts (its action button is in view without
// scrolling) and its results screen (opens at the top, Enter doesn't start a new game), and every
// screen a player's phone shows. Every button on those screens is at least 44 by 44 pixels.
// Usage: npm run test:phone-fit   (needs Chromium for Playwright; pass a folder to save screenshots)
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createServer} from 'vite';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
const outDir = process.argv[2];

const server = await createServer({server: {port: 5198, strictPort: true, host: '127.0.0.1'}, logLevel: 'error'});
await server.listen();
const browser = await chromium.launch();
let failed = false;
const sizes = [
  {name: 'iphone-se', width: 375, height: 667},
  {name: 'iphone-15', width: 393, height: 852},
  {name: 'android-small', width: 360, height: 740},
  {name: 'iphone-landscape', width: 852, height: 393},
  {name: 'android-landscape', width: 740, height: 360},
  {name: 'android-360x640', width: 360, height: 640},
  {name: 'android-640x360', width: 640, height: 360},
];
const report = (label, problems) => {
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${label}${problems.length ? '\n     ' + problems.slice(0, 8).join('\n     ') : ''}`);
  if (problems.length) failed = true;
};
/** Buttons under 44 by 44 pixels (a laid-out button counts even when it has to be scrolled to). */
const smallButtons = (page) =>
  page.evaluate(() =>
    [...new Set([...document.querySelectorAll('button')].flatMap((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') return [];
      // Cut off at the side, where there is no scrolling to it (tables and carousels don't hold buttons here).
      if (r.right > innerWidth + 1 || r.left < -1) return [`cut off at the side: "${(el.getAttribute('aria-label') || el.textContent).trim().slice(0, 30)}"`];
      // A phone that hosts sideways fits five rows of tiles in what the bar leaves: wide, but only this tall.
      if (el.dataset.tile && innerHeight <= 500 && el.offsetHeight >= 34 && el.offsetWidth >= 44) return [];
      // offsetWidth ignores entrance animations that scale a button up from nothing.
      return el.offsetWidth < 44 || el.offsetHeight < 44 ? [`small button (${el.offsetWidth}x${el.offsetHeight}): "${(el.getAttribute('aria-label') || el.textContent).trim().slice(0, 30)}"`] : [];
    }))]
  );
/** Why this button can't be tapped without scrolling, if it can't. */
const outOfView = (page, text) =>
  page.evaluate((t) => {
    const el = [...document.querySelectorAll('button')].find((b) => b.textContent.includes(t));
    if (!el) return [`no "${t}" button`];
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) return [`"${t}" is out of view (${Math.round(r.top)} to ${Math.round(r.bottom)} of ${innerHeight})`];
    const covered = [r.top + 3, r.bottom - 3].some((y) => !el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
    return covered ? [`"${t}" is covered`] : [];
  }, text);
const sideways = (page) => page.evaluate(() => (document.documentElement.scrollWidth > innerWidth + 1 ? ['the page scrolls sideways'] : []));
// The longest clue a phone can be asked to show: the longest in the question bank (a Who Am I? with
// every hint up runs to nearly 300 characters), and never shorter than this made-up one.
const MADE_UP_CLUE = 'This quarterback threw for more than 300 yards in the conference championship and again two weeks later, then watched from the sideline as his defense held on fourth and goal with under a minute left to win it all.';
const bankClues = JSON.parse(readFileSync(new URL('../public/questions/nfl.json', import.meta.url), 'utf8')).categories.flatMap((c) => c.entries);
const longest = bankClues.reduce((a, b) => (b.clue.length > a.clue.length ? b : a));
const LONG_CLUE = longest.clue.length > MADE_UP_CLUE.length ? longest.clue : MADE_UP_CLUE;
// Who Am I? clues as their hints, the longest of every 20 characters, shortest first. With all of its hints up a
// phone shows the whole clue under a "Hint 4 of 4" line, and the buzzer gives way to a long one: whichever lengths
// get the full-size buzzer, one of these is the tightest fit.
const HINTED = Object.values(
  bankClues.filter((q) => q.hints?.length > 1).reduce((bands, q) => {
    const band = Math.floor(q.clue.length / 20);
    if (!bands[band] || q.clue.length > bands[band].clue.length) bands[band] = q;
    return bands;
  }, {}),
).map((q) => q.hints);
const LONG_HINTS = HINTED.at(-1);
/** The room left under each buzzer that was checked, to say how close the closest was. */
const spareRoom = [];
const CHOICES = ['Tom Brady', 'Joe Montana', 'Patrick Mahomes', 'Ben Roethlisberger', 'Aaron Rodgers', 'Peyton Manning', 'Drew Brees', 'Russell Wilson'];
let saved = null; // a saved Full Game, the starting point for the screens below

/** A phone that hosts, in the Final: both steps, then the results. */
async function hostFinal(size, answerMode) {
  const page = await browser.newPage({viewport: {width: size.width, height: size.height}, isMobile: size.width < size.height, hasTouch: true});
  const label = `${size.name} host ${answerMode}`;
  await page.addInitScript((game) => {
    if (!sessionStorage.getItem('put')) localStorage.setItem('sportsarena_saved_game', JSON.stringify(game));
    sessionStorage.setItem('put', '1');
  }, {
    ...saved,
    savedAt: Date.now(),
    answerMode,
    currentRound: 'FINAL_SHOWDOWN',
    finalClue: {...saved.finalClue, clue: LONG_CLUE},
    contestants: Object.fromEntries(Object.entries(saved.contestants).map(([id, c]) => [id, {...c, score: id === 'player' ? 2000 : 9000}])),
  });
  await page.goto('http://127.0.0.1:5198/');
  await page.getByRole('button', {name: /resume/i}).first().click({timeout: 15000});
  await page.waitForSelector('[data-final-wager]', {timeout: 10000});
  await page.waitForTimeout(500);
  if (outDir) await page.screenshot({path: `${outDir}/${size.name}-host-${answerMode}-wager.png`});
  // Sideways the podiums are hidden, so the top bar has to show every name and score by itself.
  const crowded = await page.evaluate(() => {
    const money = [...document.querySelectorAll('header .font-mono')].map((el) => el.getBoundingClientRect());
    return money.some((r, i) => i > 0 && r.left < money[i - 1].right) ? ['scores overlap in the top bar'] : [];
  });
  report(`${label}: Final wager`, [...crowded, ...(await outOfView(page, 'LOCK IN WAGER')), ...(await smallButtons(page)), ...(await sideways(page))]);
  await page.click('text=ALL IN');
  await page.click('text=LOCK IN WAGER');
  await page.waitForSelector('text=SUBMIT FINAL ANSWER');
  await page.waitForTimeout(500);
  if (outDir) await page.screenshot({path: `${outDir}/${size.name}-host-${answerMode}-clue.png`});
  report(`${label}: Final answer`, [...(await outOfView(page, 'SUBMIT FINAL ANSWER')), ...(await smallButtons(page)), ...(await sideways(page))]);
  if (answerMode === 'STANDARD') {
    // No answer given, so the player loses the whole bank and an AI wins.
    await page.click('text=SUBMIT FINAL ANSWER');
    await page.waitForSelector('text=PLAY AGAIN', {timeout: 40000});
    await page.waitForTimeout(1200);
    if (outDir) await page.screenshot({path: `${outDir}/${size.name}-host-results.png`});
    const problems = await page.evaluate(() => {
      const out = [];
      const title = document.querySelector('[data-result-title]');
      const r = title.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight) out.push(`the winner is out of view (${Math.round(r.top)})`);
      if (!/(wins!|tie!)/i.test(title.textContent)) out.push(`the title doesn't name a winner: "${title.textContent}"`);
      // Where the player ends up depends on how the AI players' own Final wagers went: second or
      // third behind a winner, or level with them when everybody lost everything.
      const line = document.querySelector('[data-result-line]').textContent;
      if (!/You finished (2nd|3rd) with \$0\.|\bChampion\b.* finished level on \$0\./.test(line)) out.push(`wrong line: "${line}"`);
      if (/best score|on the leaderboard!/i.test(document.body.innerText)) out.push('a losing score is called a record');
      if (document.activeElement?.tagName === 'BUTTON') out.push(`"${document.activeElement.textContent.trim()}" has focus`);
      return out;
    });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    if (!(await page.locator('text=PLAY AGAIN').count())) problems.push('Enter started a new game');
    report(`${label}: results`, [...problems, ...(await smallButtons(page)), ...(await sideways(page))]);
  }
  await page.close();
}

/** Every screen a player's own phone shows, fed to it as the host would send them. */
async function playerPhone(size) {
  const {startCountdown, countdownForSync} = await server.ssrLoadModule('/game/rules.ts');
  const page = await browser.newPage({viewport: {width: size.width, height: size.height}, isMobile: size.width < size.height, hasTouch: true});
  await page.goto('http://127.0.0.1:5198/?room=TEST-1234&role=join');
  await page.waitForFunction(() => window.__p2p, null, {timeout: 15000});
  // No host: the test speaks for it.
  await page.evaluate(() => {
    const p = window.__p2p;
    p.destroy();
    window.__host = (payload) => p.callbacks.onMessage({type: 'STATE_SYNC', payload}, 'host');
    p.callbacks.onStatus('connected');
  });
  const clock = () => countdownForSync(startCountdown(60, Date.now()), Date.now());
  const people = Object.fromEntries(Object.entries(saved.contestants).map(([id, c]) => [id, {...c, score: {player: 7200, player2: 2000, analyst: -5000, coach: 0}[id], name: {player: 'Bartholomew T. (P1)', player2: 'Ann', analyst: 'Maximilian Jones', coach: 'Coach Dave'}[id]}]));
  const base = {
    contestants: people,
    lineup: ['player', 'player2', 'analyst'],
    round1Board: saved.round1Board,
    round2Board: saved.round2Board,
    answeredClueIds: [],
    activeSelector: 'player2',
    currentRound: 'ROUND_1',
    activeClue: null,
    categoryIntro: null,
    answerMode: 'STANDARD',
    finalLocks: {wager: {}, answer: {}},
  };
  const tile = saved.round1Board[0].clues[4];
  const open = (over) => ({
    ...clock(),
    clue: {...tile, clue: LONG_CLUE, hints: undefined},
    options: CHOICES.slice(0, 4),
    phase: 'ANSWERING',
    buzzedContestantId: 'player2',
    buzzerLockout: {player: false, player2: false, analyst: false, coach: false},
    isBonusWager: false,
    bonusWagerLocked: false,
    bonusSelectingPlayerId: 'player2',
    bonusWagerInput: 5,
    feedbackText: 'Ann buzzed in!',
    typedInput: '',
    ...over,
  });
  const final = {currentRound: 'FINAL_SHOWDOWN', finalTimer: clock(), finalClue: {...saved.finalClue, clue: LONG_CLUE}};
  const wagered = {...base.contestants, player2: {...people.player2, wager: 1500}};
  const show = async (name, payload, {button, status = 'PLAYING', extra = async () => []} = {}) => {
    await page.evaluate((p) => window.__host(p), {...base, ...payload, gameState: {...{status, score: 0, level: 1}}});
    await page.waitForTimeout(400);
    if (outDir) await page.screenshot({path: `${outDir}/${size.name}-phone-${name.replace(/\W+/g, '-')}.png`});
    report(`${size.name} phone: ${name}`, [...(button ? await outOfView(page, button) : []), ...(await smallButtons(page)), ...(await sideways(page)), ...(await extra())]);
  };
  await page.waitForSelector('[data-name-form]');
  await page.getByLabel('Your name').fill('Ann');
  report(`${size.name} phone: name`, await outOfView(page, 'JOIN AS Ann'));
  await show('pick a tile, Full Game', {});
  await show('pick a tile, Short Game', {round1Board: saved.round1Board.slice(0, 5).map((c) => ({...c, clues: c.clues.slice(0, 3)}))});
  await show('wait for the light', {activeClue: open({phase: 'READING', buzzedContestantId: null})}, {button: 'WAIT FOR THE LIGHT'});
  await show('buzzer', {activeClue: open({phase: 'BUZZER_OPEN', buzzedContestantId: null})}, {button: 'TAP TO BUZZ IN!'});
  await show('Daily Double wager', {activeClue: open({isBonusWager: true, phase: 'READING', buzzedContestantId: null})});
  await show('go for two', {activeClue: open({phase: 'REVEALED', goForTwo: {stage: 'offer', who: 'player2', stake: 1000}})});
  await show('4 choices, one ruled out', {activeClue: open({wrongPicks: ['joe montana']})}, {
    extra: () => page.evaluate(() => {
      const off = [...document.querySelectorAll('button[aria-label^="Answer: "]')].filter((b) => b.disabled).map((b) => b.textContent);
      return off.join() === 'Joe Montana' ? [] : [`greyed out: "${off}"`];
    }),
  });
  await show('8 choices', {answerMode: 'HARD', activeClue: open({options: CHOICES})});
  if (LONG_HINTS) {
    const whoAmI = (hints, over) => open({clue: {...tile, clue: hints.join(' '), hints}, hintsShown: hints.length, ...over});
    const buzzer = () => page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('TAP TO BUZZ IN!'))?.getBoundingClientRect().toJSON());
    // Fonts differ from one phone (and one test machine) to the next by a line or so of a long clue, which is enough
    // to push a buzzer that only just fits off the screen: upright, it keeps this much room under it.
    const spare = (name) => async () => {
      const r = await buzzer();
      if (!r || size.height <= 500) return [];
      const room = Math.round(size.height - r.bottom);
      spareRoom.push({room, where: `${size.name} ${name}`});
      return room < 30 ? [`only ${room}px to spare under the buzzer`] : [];
    };
    for (const hints of HINTED) {
      const name = `Who Am I? buzzer, every hint up, ${hints.join(' ').length} characters`;
      await show(name, {activeClue: whoAmI(hints, {phase: 'BUZZER_OPEN', buzzedContestantId: null})}, {button: 'TAP TO BUZZ IN!', extra: spare(name)});
    }
    const allUp = (await buzzer())?.height;
    // The buzzer is sized by the whole clue, so that it does not shrink under a thumb as the hints come up.
    await show('Who Am I? buzzer, first hint up', {activeClue: whoAmI(LONG_HINTS, {hintsShown: 1, phase: 'BUZZER_OPEN', buzzedContestantId: null})}, {
      button: 'TAP TO BUZZ IN!',
      extra: async () => {
        const one = (await buzzer())?.height;
        return one === allUp ? [] : [`the buzzer is ${one}px tall with one hint up and ${allUp}px with them all up`];
      },
    });
    await show('Who Am I? 8 choices, every hint up', {answerMode: 'HARD', activeClue: whoAmI(LONG_HINTS, {options: CHOICES})});
  }
  await show('typed answer', {answerMode: 'EXPERT', activeClue: open({options: []})});
  await show('Final wager', {...final, finalShowdownPhase: 'WAGER', finalOptions: []}, {button: 'LOCK WAGER'});
  await show('Final, 4 choices', {...final, contestants: wagered, finalShowdownPhase: 'CLUE', finalOptions: CHOICES.slice(0, 4)}, {button: 'LOCK IN ANSWER'});
  await show('Final, 8 choices', {...final, contestants: wagered, finalShowdownPhase: 'CLUE', finalOptions: CHOICES}, {button: 'LOCK IN ANSWER'});
  // Scrolled down when the game ends: the results still open at the top.
  await page.evaluate(() => document.querySelector('.fixed.inset-0.overflow-y-auto').scrollTo(0, 9999));
  await show('results', {...final, finalShowdownPhase: 'RESULTS'}, {
    status: 'VICTORY',
    extra: () => page.evaluate(() => {
      const title = document.querySelector('[data-result-title]');
      const r = title.getBoundingClientRect();
      const out = [];
      if (r.top < 0 || r.bottom > innerHeight) out.push(`the winner is out of view (${Math.round(r.top)})`);
      if (title.textContent !== 'Bartholomew T. (P1) wins!') out.push(`wrong title: "${title.textContent}"`);
      if (!document.body.innerText.includes('-$5,000') || document.body.innerText.includes('$-')) out.push('negative money is not written -$5,000');
      return out;
    }),
  });
  await page.close();
}

try {
  for (const size of sizes) {
    for (const mode of ['SHORT', 'FULL']) {
      const page = await browser.newPage({viewport: {width: size.width, height: size.height}, isMobile: size.width < size.height, hasTouch: true});
      page.on('dialog', (d) => d.accept());
      await page.goto('http://127.0.0.1:5198/');
      await page.click('text=4-Choice');
      if (mode === 'SHORT') await page.click('text=Short Game');
      if (outDir) await page.screenshot({path: `${outDir}/${size.name}-menu.png`});
      await page.click('text=ENTER THE ARENA', {timeout: 15000});
      await page.waitForSelector('text=Board Control', {timeout: 15000});
      await page.waitForTimeout(6500); // category reveal
      if (outDir) await page.screenshot({path: `${outDir}/${size.name}-${mode.toLowerCase()}.png`});
      // Every tile and header must be fully on screen, and no text may be cut off.
      const problems = await page.evaluate(() => {
        const out = [];
        const vw = innerWidth, vh = innerHeight;
        document.querySelectorAll('header button, main button, main span').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return;
          if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) out.push(`off screen: "${el.textContent.trim().slice(0, 30)}"`);
          if (el.tagName === 'SPAN' && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible' && getComputedStyle(el).textOverflow !== 'ellipsis') out.push(`clipped: "${el.textContent.trim().slice(0, 30)}"`);
        });
        // Board tiles must not be covered (by the podiums) and must not be towers on an upright phone.
        document.querySelectorAll('main button').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (!el.textContent.includes('$')) return;
          const hit = document.elementFromPoint(r.left + r.width / 2, r.bottom - 3);
          if (hit && !el.contains(hit)) out.push(`covered: "${el.textContent.trim()}"`);
          if (r.height > 130) out.push(`tile too tall (${Math.round(r.height)}px)`);
          if (r.height < 24) out.push(`tile too short (${Math.round(r.height)}px)`);
        });
        return [...new Set(out)];
      });
      console.log(`${problems.length ? 'FAIL' : 'ok  '} ${size.name} ${mode}${problems.length ? '\n     ' + problems.slice(0, 8).join('\n     ') : ''}`);
      if (problems.length) failed = true;
      report(`${size.name} ${mode} buttons`, await smallButtons(page));
      if (mode === 'FULL') saved ??= await page.evaluate(() => JSON.parse(localStorage.getItem('sportsarena_saved_game')));
      await page.close();
    }
    await hostFinal(size, 'STANDARD');
    await hostFinal(size, 'HARD');
    await playerPhone(size);
  }
  const tightest = spareRoom.sort((a, b) => a.room - b.room)[0];
  if (tightest) console.log(`     tightest fit: ${tightest.room}px under the buzzer (${tightest.where})`);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
