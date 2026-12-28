import { defineConfig } from 'cf/config';

// Static files only, without a Worker script. Workers Builds deploys main with `npm run cf:deploy`.
// The workers.dev address is a published address of the data, so keep it on.
export default defineConfig({
  worker: {
    name: 'quran-json',
    compatibilityDate: '2026-09-14',
    domains: ['quran-json.risanb.com'],
    workersDev: true,
    previewUrls: false,
    assets: { notFoundHandling: '404-page' },
  },
});
