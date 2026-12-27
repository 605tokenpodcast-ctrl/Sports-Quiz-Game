// Builds the game, serves it from a folder the way GitHub Pages does, and checks that it can be
// installed, that an installed copy always picks up a new release and new questions (also when it
// was left open), that it still opens with no connection, and that friends who join by link are
// left alone.
// Usage: npm run test:install   (needs Chromium for Playwright; pass a folder to save screenshots)
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {extname, join} from 'node:path';
import {build} from 'vite';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
const shots = process.argv[2];
const BASE = '/Sports-Quiz-Game/';
const INSTALL = 'text=Install as an app';
const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.mp3': 'audio/mpeg'};

const dist = await mkdtemp(join(tmpdir(), 'arena-install-'));
await build({logLevel: 'error', build: {outDir: dist, emptyOutDir: true}});

// up: works. error: answers 503. gone: hangs up, as with no connection. moved: sends the page elsewhere.
let site = 'up';
let asked = []; // files asked for since the list was last emptied
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const file = path.slice(BASE.length) || 'index.html';
  asked.push(file);
  if (site === 'gone') return req.socket.destroy();
  if (site === 'error') return res.writeHead(503).end('down');
  if (path === '/new-home/') return res.writeHead(200, {'content-type': 'text/html'}).end('the new home');
  if (site === 'moved' && file === 'index.html') return res.writeHead(301, {location: '/new-home/', 'cache-control': 'no-store'}).end();
  try {
    if (!path.startsWith(BASE)) throw new Error('outside the site');
    const body = await readFile(join(dist, file));
    // The same ten minutes GitHub Pages lets browsers keep a file.
    res.writeHead(200, {'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'max-age=600', vary: 'Accept-Encoding'}).end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}${BASE}`;

const readJson = async (file) => JSON.parse(await readFile(join(dist, file), 'utf8'));
const writeJson = (file, data) => writeFile(join(dist, file), JSON.stringify(data));

/** Publishes a weekly refresh of one question mode: its new bank and nothing else. */
async function publishQuestions(generatedAt, topic = 'NFL') {
  const file = `questions/${topic.toLowerCase()}.json`;
  await writeJson(file, {...(await readJson(file)), generatedAt});
  const build = await readJson('build-files.json');
  await writeJson('build-files.json', {...build, banks: {...build.banks, [topic]: generatedAt}});
}

/** Publishes a release: every built file gets a new name and the old ones are gone, as on the real site. */
async function publishRelease(n) {
  const files = (await readJson('build-files.json')).files.map((f) => f.split('/').pop());
  const renamed = files.map((f) => f.replace(/-[\w-]{8}\./, `-release${n}.`));
  const update = (text) => files.reduce((t, f, i) => t.replaceAll(f, renamed[i]), text);
  for (const [i, f] of files.entries()) {
    await writeFile(join(dist, 'assets', renamed[i]), update(await readFile(join(dist, 'assets', f), 'utf8')));
    await rm(join(dist, 'assets', f));
  }
  for (const f of ['index.html', 'build-files.json']) await writeFile(join(dist, f), update(await readFile(join(dist, f), 'utf8')));
  const at = files.findIndex((f) => /^HostStudio.*\.js$/.test(f));
  return {old: files[at], now: renamed[at]};
}

let failed = false;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) failed = true;
};
const shows = (page, what, timeout = 20000) => page.waitForSelector(what, {timeout}).then(() => true, () => false);
const saved = (page, name) => page.evaluate(async (n) => (await (await caches.open('arena-quiz-v1')).keys()).some((r) => r.url.endsWith(n)), name);
const waitSaved = (page, name) => page.waitForFunction(async (n) => (await (await caches.open('arena-quiz-v1')).keys()).some((r) => r.url.endsWith(n)), name, {timeout: 20000});
const usesRelease = (page, n) => page.evaluate((r) => [...document.scripts].some((s) => s.src.includes(`-release${r}.`)), n);
/** The app comes back to the front, days after it was opened. */
const resume = (page) => page.evaluate(() => {
  const now = Date.now.bind(Date);
  Date.now = () => now() + 3 * 86400000;
  document.dispatchEvent(new Event('visibilitychange'));
});

const phone = {viewport: {width: 393, height: 852}, isMobile: true, hasTouch: true, deviceScaleFactor: 2};
const browser = await chromium.launch();
try {
  // ---- Friends who join by link: nothing extra to download, no offer to install ----
  const friend = await (await browser.newContext(phone)).newPage();
  await friend.goto(`${url}?room=ABCD2345&role=join`);
  await friend.waitForFunction(() => document.body.innerText.trim().length > 20, null, {timeout: 20000});
  await friend.waitForLoadState('load');
  await friend.waitForTimeout(1500);
  const friendText = await friend.evaluate(() => document.body.innerText);
  check('a join link opens the phone screen, with no offer to install', !/ENTER THE ARENA|Install as an app/i.test(friendText));
  check("a friend's phone saves no copy and never downloads the questions",
    (await friend.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)) === 0 && !asked.includes('questions/nfl.json'), asked.join(', '));
  await friend.context().close();

  // ---- Android: installing ----
  const context = await browser.newContext(phone);
  const page = await context.newPage();
  await page.goto(url);
  check('the start screen offers the install link', await shows(page, INSTALL));
  const cdp = await context.newCDPSession(page);
  const {installabilityErrors} = await cdp.send('Page.getInstallabilityErrors');
  const errors = installabilityErrors.map((e) => e.errorId).filter((e) => e !== 'in-incognito'); // test windows are always private
  check('the browser finds the game installable', errors.length === 0, errors.join(', '));
  const promptArrives = (outcome) => page.evaluate((o) => {
    const e = new Event('beforeinstallprompt', {cancelable: true});
    e.prompt = async () => { window.prompted = (window.prompted || 0) + 1; };
    e.userChoice = Promise.resolve({outcome: o});
    window.dispatchEvent(e);
  }, outcome);
  await promptArrives('dismissed');
  await page.click(INSTALL);
  await page.waitForTimeout(200);
  check('the link opens the install prompt, and stays after "not now"', (await page.evaluate(() => window.prompted)) === 1 && (await page.locator(INSTALL).count()) === 1);
  await promptArrives('accepted');
  await page.click(INSTALL);
  check('the link goes away once installed', await page.waitForSelector(INSTALL, {state: 'detached', timeout: 5000}).then(() => true, () => false));

  // ---- No connection, straight after a single visit ----
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, {timeout: 30000});
  await page.goto(`${url}icons/icon-192.png`); // a picture opened by itself must not become the saved page
  await page.goto('about:blank');
  site = 'gone';
  await page.goto(url);
  check('opens with no connection after one visit', await shows(page, INSTALL));
  await page.click('text=ENTER THE ARENA', {timeout: 20000});
  check('a game against the AI starts with no connection', await shows(page, 'text=Board Control'));
  site = 'error';
  await page.goto(url);
  check('opens the saved copy when the site has trouble', await shows(page, INSTALL));
  site = 'up';

  // ---- New questions and new releases, while the browser still holds ten-minute copies ----
  await page.goto(url);
  await shows(page, INSTALL);
  const bankNow = () => page.evaluate(() => fetch('questions/nfl.json').then((r) => r.json()).then((b) => b.generatedAt));
  await publishQuestions('2030-01-01T00:00:00.000Z');
  check('new questions arrive at once', (await bankNow()) === '2030-01-01T00:00:00.000Z');
  const first = await publishRelease(1);
  await page.goto(url);
  check('a new release opens at once', (await shows(page, INSTALL)) && (await usesRelease(page, 1)));
  await waitSaved(page, first.now);
  check('the release before is kept, for a game under way', await saved(page, first.old));

  // ---- An app left open for days ----
  await shows(page, 'text=/updated\\s+through/');
  await resume(page);
  await page.waitForTimeout(1000);
  check('nothing to update: no button', (await page.locator('text=Tap to update').count()) === 0);
  await publishQuestions('2030-01-05T00:00:00.000Z', 'POP');
  await resume(page);
  await page.waitForTimeout(1000);
  check("another mode's new categories don't interrupt football", (await page.locator('text=Tap to update').count()) === 0);
  await publishQuestions('2030-01-08T00:00:00.000Z');
  await resume(page);
  check('left open past the weekly refresh: "New questions are ready"', await shows(page, 'text=New questions are ready', 8000));
  if (shots) await page.screenshot({path: `${shots}/update-ready.png`});
  await page.click('text=Tap to update');
  await page.waitForLoadState('load');
  check('one tap updates it', (await shows(page, INSTALL)) && (await page.locator('text=Tap to update').count()) === 0);
  const second = await publishRelease(2);
  await shows(page, 'text=/updated\\s+through/');
  await resume(page);
  check('left open past a new release: "A new version is ready"', await shows(page, 'text=A new version is ready', 8000));
  await page.click('text=Tap to update');
  await page.waitForLoadState('load');
  check('one tap opens the new version', (await shows(page, INSTALL)) && (await usesRelease(page, 2)));
  await waitSaved(page, second.now);
  await page.waitForFunction(async (n) => !(await (await caches.open('arena-quiz-v1')).keys()).some((r) => r.url.endsWith(n)), first.old, {timeout: 10000}).catch(() => {});
  check('older releases are cleared out', !(await saved(page, first.old)));

  // ---- Things that must never leave a player stuck ----
  site = 'moved';
  await page.goto(url);
  check('follows the game if the site moves', (await page.evaluate(() => document.body.innerText)) === 'the new home');
  site = 'up';
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => { caches.open = () => Promise.reject(new Error('disk full')); });
  await page.goto(url);
  check('still opens when nothing can be saved (full disk)', await shows(page, 'text=/updated\\s+through/'));
  await context.close();

  // ---- iPhone: there is no prompt, so the link explains the steps ----
  const iphone = await browser.newContext({...phone, viewport: {width: 375, height: 667}, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'});
  const ios = await iphone.newPage();
  await ios.goto(url);
  await ios.click(INSTALL);
  check('iPhone: the link shows the steps', await shows(ios, 'text=Add to Home Screen', 5000));
  if (shots) await ios.screenshot({path: `${shots}/install-iphone-steps.png`});
  const box = await ios.locator('[role=note]').boundingBox();
  check('iPhone: the steps open in view', box.x >= 0 && box.x + box.width <= 375 && box.y >= 0 && box.y + box.height <= 668, JSON.stringify(box));

  // ---- Inside the installed app there is nothing left to install ----
  const app = await iphone.newPage();
  await app.addInitScript(() => Object.defineProperty(navigator, 'standalone', {value: true}));
  await app.goto(url);
  await app.waitForSelector('text=ENTER THE ARENA', {timeout: 20000});
  check('the installed app has no install link', (await app.locator(INSTALL).count()) === 0);
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
  await rm(dist, {recursive: true, force: true});
}
process.exit(failed ? 1 : 0);
