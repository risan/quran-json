import { defineConfig } from 'cf/config';

// Static files only, without a Worker script. Workers Builds deploys main with `npm run cf:deploy`.
export default defineConfig({
  worker: {
    name: 'quran-json',
    compatibilityDate: '2026-09-14',
    domains: ['quran.datatins.com'],
    workersDev: false,
    previewUrls: false,
    assets: { notFoundHandling: '404-page' },
  },
});
