// Phones ask for a name in the lobby and the host shows it: equal names are told apart, a rename
// reaches the host until the game starts, a rejoining phone keeps its name, and a phone waiting to
// be let in can say who it is. Needs the `peer` package, like tests/reconnect.mjs.
// Usage: node tests/phone-names.mjs
import {createRequire} from 'node:module';
import {createServer} from 'vite';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
const {PeerServer} = require('peer');

const PEER_PORT = 9070;
const peerServer = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
Object.assign(process.env, {
  VITE_PEER_HOST: '127.0.0.1',
  VITE_PEER_PORT: String(PEER_PORT),
  VITE_PEER_PATH: '/',
  VITE_PEER_SECURE: 'false',
});
const server = await createServer({server: {port: 5192, strictPort: true, host: '127.0.0.1'}, logLevel: 'error'});
await server.listen();
const browser = await chromium.launch();
const errors = [];
let failed = false;
const check = (ok, label) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failed = true;
};
const base = 'http://127.0.0.1:5192/';
const room = `TEST-${Math.floor(1000 + Math.random() * 9000)}`;
const open = async (url, viewport = {width: 360, height: 640}) => {
  const ctx = await browser.newContext({viewport});
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(url);
  return page;
};
const shows = (page, text, label, timeout = 10000) =>
  page.waitForSelector(`text=${text}`, {timeout}).then(() => check(true, label), () => check(false, label));
const join = async (page, name) => {
  await page.getByLabel('Your name').fill(name);
  await page.click(`text=JOIN AS ${name}`);
};

try {
  const host = await open(`${base}?board=2x2&room=${room}`, {width: 1280, height: 800});
  await host.click('text=4-Choice');
  await host.locator('label:has-text("This device only hosts") input').check();

  const mike = await open(`${base}?room=${room}&role=join`);
  await mike.waitForSelector('text=/CONNECTED AS PLAYER 1/', {timeout: 15000});
  check((await mike.getByLabel('Your name').inputValue()) === '', 'a new phone starts with an empty name');
  check(await mike.locator('[data-name-form] button').isDisabled(), 'a blank name can\'t join');
  await mike.getByLabel('Your name').pressSequentially('Mike and far too much more');
  check((await mike.getByLabel('Your name').inputValue()).length === 16, 'a name stops at 16 characters');
  await join(mike, 'Mike');
  await shows(host, 'Joined: Mike (P1)', 'the host shows the name');

  const mike2 = await open(`${base}?room=${room}&role=join`);
  await mike2.waitForSelector('text=/CONNECTED AS PLAYER 2/', {timeout: 15000});
  await join(mike2, 'mike');
  await shows(host, 'Joined: mike 2 (P2), Mike (P1)', 'a second phone with the same name is told apart');
  await shows(mike2, 'mike 2', 'that phone sees the name the host gave it');

  await mike2.click('text=Change');
  await join(mike2, 'Ann');
  await shows(host, 'Joined: Ann (P2), Mike (P1)', 'a rename in the lobby reaches the host');

  // Reloading in the lobby: the name is remembered, sent on joining, and offered in the box.
  await mike2.reload();
  await mike2.waitForSelector('text=/CONNECTED AS PLAYER 2/', {timeout: 15000});
  check((await mike2.getByLabel('Your name').inputValue()) === 'Ann', 'the phone remembers the name');
  await shows(host, 'Joined: Ann (P2), Mike (P1)', 'the remembered name is used without asking the host again');

  // A third player is still typing when the host starts: the typed name counts.
  const slow = await open(`${base}?room=${room}&role=join`);
  await slow.waitForSelector('text=/CONNECTED AS PLAYER 3/', {timeout: 15000});
  await slow.getByLabel('Your name').fill('Slow Sam');
  await host.click('text=ENTER THE ARENA');
  await slow.waitForSelector('text=YOUR BANK');
  await shows(host, '/slow sam/i', 'a name still being typed at the start is used');

  // Mid-game the name is fixed, and a phone that reloads gets it back.
  await mike.evaluate(() => window.__p2p.send({type: 'CLIENT_NAME', playerName: 'Zed'}));
  await mike2.evaluate(() => localStorage.setItem('contestant_name', 'Other'));
  await mike2.reload();
  await mike2.waitForSelector('text=Synced with Host', {timeout: 20000});
  await host.waitForTimeout(1000);
  const text = (await host.locator('body').innerText()).toUpperCase();
  check(/\bMIKE\b/.test(text) && !/\bZED\b/.test(text), 'a rename after the start is ignored');
  check(/\bANN\b/.test(text) && !/\bOTHER\b/.test(text), 'a phone that rejoins mid-game keeps the name it had');

  // A free seat mid-game: the phone waiting to be let in can say who it is.
  await slow.context().close();
  await host.waitForSelector('text=P3 disconnected', {timeout: 40000});
  const late = await open(`${base}?room=${room}&role=join`);
  await late.waitForSelector('text=ASKING THE HOST', {timeout: 15000});
  await join(late, 'Lou');
  await shows(host, '/Lou.*wants to join/', 'the host sees who is asking to join');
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
