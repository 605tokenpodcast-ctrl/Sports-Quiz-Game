// Builds the game, serves it from a folder the way GitHub Pages does, and checks that it can be
// installed, that an installed copy always picks up a new release and new questions, that it
// still opens with no connection, and that join links work with the saved copy in charge.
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
const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.mp3': 'audio/mpeg'};

const dist = await mkdtemp(join(tmpdir(), 'arena-install-'));
await build({logLevel: 'error', build: {outDir: dist, emptyOutDir: true}});

let broken = false; // the site answers 503
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (broken) return res.writeHead(503).end('down');
  try {
    if (!path.startsWith(BASE)) throw new Error('outside the site');
    const file = path.slice(BASE.length) || 'index.html';
    const body = await readFile(join(dist, file));
    // The same ten minutes GitHub Pages lets browsers keep a file.
    res.writeHead(200, {'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'max-age=600'}).end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}${BASE}`;

let failed = false;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) failed = true;
};
const inCharge = (page) => page.waitForFunction(() => navigator.serviceWorker.controller, null, {timeout: 30000});
const menuShows = (page) => page.waitForSelector('text=Install as an app', {timeout: 20000}).then(() => true, () => false);
const savedNames = (page) => page.evaluate(async () => (await (await caches.open('arena-quiz-v1')).keys()).map((r) => r.url.split('/').pop()));

const browser = await chromium.launch();
try {
  const context = await browser.newContext({viewport: {width: 393, height: 852}, isMobile: true, hasTouch: true, deviceScaleFactor: 2});
  const page = await context.newPage();
  await page.goto(url);
  check('the start screen offers the install link', await menuShows(page));
  await inCharge(page);

  const cdp = await context.newCDPSession(page);
  const {installabilityErrors} = await cdp.send('Page.getInstallabilityErrors');
  const errors = installabilityErrors.map((e) => e.errorId).filter((e) => e !== 'in-incognito'); // test windows are always private
  check('the browser finds the game installable', errors.length === 0, errors.join(', '));

  // Android: the link opens the browser's own install prompt, then goes away.
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', {cancelable: true});
    e.prompt = async () => { window.prompted = true; };
    e.userChoice = Promise.resolve({outcome: 'accepted'});
    window.dispatchEvent(e);
  });
  await page.click('text=Install as an app');
  check('Android: the link opens the install prompt', await page.evaluate(() => window.prompted === true));
  check('Android: the link goes away once installed', await page.waitForSelector('text=Install as an app', {state: 'detached', timeout: 5000}).then(() => true, () => false));

  // No connection: straight after a single visit.
  await context.setOffline(true);
  await page.reload();
  check('opens with no connection after one visit', await menuShows(page));
  const offlineBank = await page.evaluate(() => fetch('questions/nfl.json').then((r) => r.ok, () => false));
  check('has the questions with no connection', offlineBank);
  await context.setOffline(false);

  // New questions and a new release, while the browser still holds ten-minute copies.
  const bankFile = join(dist, 'questions/nfl.json');
  await writeFile(bankFile, JSON.stringify({...JSON.parse(await readFile(bankFile, 'utf8')), marker: 'new week'}));
  const bank = await page.evaluate(() => fetch('questions/nfl.json').then((r) => r.json()));
  check('gets new questions at once', bank.marker === 'new week');

  // A release gives every built file a new name, as a real change to the shared code does.
  const release = async (n) => {
    const files = JSON.parse(await readFile(join(dist, 'build-files.json'), 'utf8')).map((f) => f.split('/').pop());
    const renamed = files.map((f) => f.replace(/-[\w-]{8}\./, `-release${n}.`));
    const update = (text) => files.reduce((t, f, i) => t.replaceAll(f, renamed[i]), text);
    for (const [i, f] of files.entries()) {
      await writeFile(join(dist, 'assets', renamed[i]), update(await readFile(join(dist, 'assets', f), 'utf8')));
      await rm(join(dist, 'assets', f));
    }
    for (const f of ['index.html', 'build-files.json']) await writeFile(join(dist, f), update(await readFile(join(dist, f), 'utf8')));
    const at = (name) => files.findIndex((f) => f.startsWith(name) && f.endsWith('.js'));
    return {old: files[at('HostStudio')], next: renamed[at('HostStudio')], nextEntry: renamed[at('index')]};
  };
  const waitSaved = (name) => page.waitForFunction(async (n) => (await (await caches.open('arena-quiz-v1')).keys()).some((r) => r.url.endsWith(n)), name, {timeout: 15000});

  const first = await release(1);
  await page.reload();
  check('opens the new release at once', (await menuShows(page)) && (await page.evaluate((e) => !!document.querySelector(`script[src$="${e}"]`), first.nextEntry)));
  await waitSaved(first.next);
  check('keeps the release before, for a game under way', (await savedNames(page)).includes(first.old));
  const second = await release(2);
  await page.reload();
  await menuShows(page);
  await waitSaved(second.next);
  await page.waitForTimeout(1000);
  check('clears out older releases', !(await savedNames(page)).includes(first.old));

  broken = true;
  await page.reload();
  check('opens the saved copy when the site is down', await menuShows(page));
  broken = false;

  // A friend's join link must still open the phone controller, not the saved start screen.
  await page.goto(`${url}?room=ABCD2345&role=join`);
  await page.waitForTimeout(3000);
  const joinScreen = await page.evaluate(() => document.body.innerText);
  check('a join link opens the phone screen', !/ENTER THE ARENA/i.test(joinScreen) && joinScreen.trim().length > 0, joinScreen.slice(0, 120));
  check('a phone that joins is not asked to install', !/Install as an app/.test(joinScreen));
  await context.close();

  // iPhone: no prompt exists, so the link explains the steps.
  const iphone = await browser.newContext({viewport: {width: 375, height: 667}, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'});
  const ios = await iphone.newPage();
  await ios.goto(url);
  await ios.click('text=Install as an app');
  check('iPhone: the link shows the steps', await ios.waitForSelector('text=Add to Home Screen', {timeout: 5000}).then(() => true, () => false));
  await ios.locator('[role=note]').scrollIntoViewIfNeeded();
  if (shots) await ios.screenshot({path: `${shots}/install-iphone-steps.png`});
  const box = await ios.locator('[role=note]').boundingBox();
  check('iPhone: the steps fit the screen', box.x >= 0 && box.x + box.width <= 375 && box.y + box.height <= 667, JSON.stringify(box));

  // Inside the installed app there is nothing left to install.
  const app = await iphone.newPage();
  await app.addInitScript(() => Object.defineProperty(navigator, 'standalone', {value: true}));
  await app.goto(url);
  await app.waitForSelector('text=ENTER THE ARENA', {timeout: 20000});
  check('the installed app has no install link', (await app.locator('text=Install as an app').count()) === 0);
} finally {
  await browser.close();
  server.close();
  await rm(dist, {recursive: true, force: true});
}
process.exit(failed ? 1 : 0);
