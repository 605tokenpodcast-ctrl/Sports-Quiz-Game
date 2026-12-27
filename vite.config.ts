import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Writes build-files.json next to the page: the built JS and CSS files, which the installed app
 * saves together (public/sw.js), and what the release holds, so an app that was left open can
 * tell that a newer one is out (ui/UpdateReady.tsx).
 */
const buildFileList: Plugin = {
  name: 'build-file-list',
  apply: 'build',
  generateBundle(_options, bundle) {
    const files = Object.keys(bundle).filter((f) => /\.(js|css)$/.test(f)).sort();
    const entry = Object.values(bundle).find((f) => f.type === 'chunk' && f.isEntry)?.fileName;
    const builtAt = (name: string) => JSON.parse(readFileSync(new URL(`./public/questions/${name}.json`, import.meta.url), 'utf8')).generatedAt;
    const banks = { NFL: builtAt('nfl'), POP: builtAt('pop'), CLASSIC: builtAt('classic') };
    // `bank` is what a page from before there were question modes looks for.
    const bank = banks.NFL;
    this.emitFile({ type: 'asset', fileName: 'build-files.json', source: JSON.stringify({ entry, bank, banks, files }) });
  },
};

export default defineConfig({ plugins: [react(), buildFileList], base: './' });
