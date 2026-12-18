// Bundles src/script for Google Apps Script: dist-script/Code.js plus its appsscript.json.
// `npm run deploy:script` uploads both with clasp.
import { defineConfig } from 'vite';
import { manifest } from './src/script/manifest';

export default defineConfig({
  publicDir: false,
  plugins: [
    {
      // The shared code calls YouTube through ./client; give it the Apps Script version.
      name: 'apps-script-client',
      enforce: 'pre',
      resolveId(source) {
        return source === './client' ? this.resolve('/src/script/client.ts') : null;
      },
    },
    {
      name: 'apps-script-manifest',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'appsscript.json', source: JSON.stringify(manifest, null, 2) });
      },
    },
  ],
  build: {
    outDir: 'dist-script',
    emptyOutDir: true,
    target: 'es2020',
    minify: false,
    lib: { entry: 'src/script/main.ts', formats: ['iife'], name: 'YTailor', fileName: () => 'Code.js' },
    rollupOptions: {
      output: {
        // Apps Script only sees plain top-level functions: the editor's Run menu, triggers
        // and the web app all call these.
        footer: [
          '/** Run once from the editor: makes a new secret and shows what to paste into YTailor. */',
          'function setup() {',
          '  YTailor.setup();',
          '}',
          '/** What the timer trigger calls. */',
          'function runYTailorRules() {',
          '  return YTailor.run();',
          '}',
          'function doPost(e) {',
          '  return YTailor.doPost(e);',
          '}',
          'function doGet() {',
          '  return YTailor.doGet();',
          '}',
        ].join('\n'),
      },
    },
  },
});
