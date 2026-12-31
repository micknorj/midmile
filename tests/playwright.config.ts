import { defineConfig } from '@playwright/test';
import { chromiumLaunch } from './helpers/chromium';
export default defineConfig({
  testDir: './browser', testMatch: ['game.spec.ts','mountains.spec.ts','prepolish.spec.ts','corrective.spec.ts','transmission.spec.ts','menus.spec.ts'], timeout: 90000, workers: 1,
  outputDir: '../test-results/browser',
  use: { baseURL: 'http://127.0.0.1:5175', viewport: { width: 1440, height: 900 }, screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', launchOptions: chromiumLaunch } },
    // Headless Firefox can disable WebGL2 in Windows Sandbox. Opt the isolated
    // test profile in without changing the installed browser or OS settings.
    { name: 'firefox', use: { browserName: 'firefox', launchOptions: process.platform==='win32'
      ? {firefoxUserPrefs:{'webgl.force-enabled':true,'webgl.disabled':false,'webgl.enable-webgl2':true}}
      : {} } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: { command: 'npm run dev -- --mode test --port 5175 --strictPort', url: 'http://127.0.0.1:5175', reuseExistingServer: false },
});
