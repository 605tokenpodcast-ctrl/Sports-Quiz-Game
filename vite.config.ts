import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Lists the built JS and CSS files, so the installed app (public/sw.js) can save a whole release. */
const buildFileList: Plugin = {
  name: 'build-file-list',
  apply: 'build',
  generateBundle(_options, bundle) {
    const files = Object.keys(bundle).filter((f) => /\.(js|css)$/.test(f)).sort();
    this.emitFile({ type: 'asset', fileName: 'build-files.json', source: JSON.stringify(files) });
  },
};

export default defineConfig({ plugins: [react(), buildFileList], base: './' });
