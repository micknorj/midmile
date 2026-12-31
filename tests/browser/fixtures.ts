import { test as base, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { preset, type Detail } from '../../src/frontend/rendering/graphics';

// Changing the detail preset must never change the independently selected resolution.
export async function selectPreset(page: Page, quality: Detail) {
  const selected = page.locator('[data-graphics="resolution"][aria-pressed="true"]');
  const resolution = await selected.getAttribute('data-value');
  await page.locator(`[data-preset][data-value="${quality}"]`).click();
  await expect(selected).toHaveAttribute('data-value', resolution!);
  const settings = preset(quality);
  for (const key of Object.keys(settings)) {
    await expect(page.locator(`[data-graphics="${key}"][aria-pressed="true"]`)).toHaveAttribute('data-value', quality);
  }
  await expect.poll(() => page.evaluate(() =>
    (window.__midmile.snapshot() as unknown as {performance:{graphics:unknown}}).performance.graphics
  )).toEqual({ resolution, ...settings });
}

// SwiftShader retains queued world work across context teardown. Give each acceptance
// test a fresh browser process; the recycling test still measures one uninterrupted game.
export const test = base.extend({
  context: async ({ playwright, browserName, launchOptions, baseURL, viewport }, use) => {
    const browser = await playwright[browserName].launch(launchOptions);
    try {
      const context = await browser.newContext({ baseURL, viewport });
      await context.addInitScript(()=>{const original=crypto.getRandomValues.bind(crypto);crypto.getRandomValues=values=>{original(values);if(values instanceof Uint32Array&&values.length===1)values[0]=1942;return values;};});
      await use(context);
    } finally { await browser.close(); }
  },
});
export { expect };
