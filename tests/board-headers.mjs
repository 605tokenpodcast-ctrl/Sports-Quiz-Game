// Renders the real category header component at phone width for every category title in
// every question bank, and checks that no word is split across lines.
// Usage: npm run test:board-headers [screenshot folder]   (after npm run build)
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assets = new URL('../dist/assets/', import.meta.url);
assert.ok(existsSync(assets), 'run npm run build first');
const css = readdirSync(assets).filter((f) => f.endsWith('.css')).map((f) => readFileSync(new URL(f, assets), 'utf8')).join(String.fromCharCode(10));

const titles = new Set(['Defense Wins Championships', 'Championship Weekend']);
for (const topic of ['nfl', 'pop', 'classic']) {
  const bank = JSON.parse(readFileSync(new URL('../public/questions/' + topic + '.json', import.meta.url), 'utf8'));
  for (const c of bank.categories) titles.add(c.title);
}
const bundled = await build({
  stdin: {
    contents: [
      "import React from 'react';",
      "import {createRoot} from 'react-dom/client';",
      "import BoardHeader from './host/BoardHeader';",
      "window.show = (titles, shortBoard) => {",
      "  window.root ??= createRoot(document.getElementById('app'));",
      "  window.root.render(React.createElement('div', {style: {padding: '14px'}},",
      "    React.createElement('div', {className: 'endzone-test', style: {display: 'grid', gridTemplateColumns: 'repeat(' + (shortBoard ? 5 : 6) + ', minmax(0, 1fr))', gap: '4px'}},",
      "      titles.map((title, i) => React.createElement('div', {key: i + title, className: 'endzone min-w-0 bg-slate-900 border rounded-md px-0.5 py-1 sm:p-1.5 flex items-center justify-center min-h-[52px] text-center'},",
      "        React.createElement(BoardHeader, {title, shortBoard}))))));",
      "};",
    ].join('\n'),
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  define: {'process.env.NODE_ENV': '"production"'},
  logLevel: 'silent',
});

const executablePath = process.env.CHROME_PATH || (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
const browser = await chromium.launch(executablePath ? {executablePath} : {});
let checked = 0;
try {
  for (const width of [390, 360]) {
    const page = await browser.newPage({viewport: {width, height: 844}});
    await page.setContent('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style></head><body style="margin:0"><div id="app"></div></body></html>');
    await page.addScriptTag({content: bundled.outputFiles[0].text});
    for (const shortBoard of [false, true]) {
      await page.evaluate(([list, short]) => window.show(list, short), [[...titles], shortBoard]);
      await page.waitForTimeout(300);
      const problems = await page.evaluate(() => {
        const out = [];
        const headers = [...document.querySelectorAll('[data-board-header]')];
        if (!headers.length) return ['no headers rendered'];
        for (const el of headers) {
          const text = el.firstChild;
          if (!text) continue;
          const box = el.parentElement.getBoundingClientRect();
          const ps = getComputedStyle(el.parentElement);
          const left = box.left + parseFloat(ps.paddingLeft) - 1;
          const right = box.right - parseFloat(ps.paddingRight) + 1;
          for (const m of text.textContent.matchAll(/[^\s-]+/g)) {
            const range = document.createRange();
            range.setStart(text, m.index);
            range.setEnd(text, m.index + m[0].length);
            const rects = [...range.getClientRects()].filter((r) => r.width > 0);
            const lines = new Set(rects.map((r) => Math.round(r.top)));
            if (lines.size > 1) out.push('split word "' + m[0] + '" in "' + el.textContent + '"');
            if (rects.some((r) => r.left < left || r.right > right)) out.push('overflow "' + m[0] + '" in "' + el.textContent + '"');
          }
        }
        return out;
      });
      assert.deepEqual(problems.slice(0, 20), [], width + 'px ' + (shortBoard ? 'short' : 'full'));
      checked += titles.size;
      if (process.argv[2] && width === 390 && !shortBoard) {
        await page.evaluate(() => window.show(['Defense Wins Championships', 'Championship Weekend', 'Lately in the NFL', 'Before They Were Pros: Classics', 'Fantasy Studs', 'Thanksgiving'], false));
        await page.waitForTimeout(200);
        await page.screenshot({path: process.argv[2] + '/board-headers-390.png'});
      }
    }
    await page.close();
  }
} finally {
  await browser.close();
}
console.log('ok   board headers: ' + checked + ' titles fit without splitting a word');
