// Bundles src/script into one file to paste into Google Apps Script.
import { defineConfig } from 'vite';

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
  ],
  build: {
    outDir: 'dist-script',
    target: 'es2020',
    minify: false,
    lib: { entry: 'src/script/main.ts', formats: ['iife'], name: 'YTailor', fileName: () => 'Code.js' },
    rollupOptions: {
      output: {
        // Apps Script only lists and triggers plain top-level functions.
        footer: 'function runYTailorRules() {\n  return YTailor.run();\n}',
      },
    },
  },
});
