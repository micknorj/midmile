# Midmile

Midmile is an open-ended drive along mountain roads, through forests and across rivers. Explore at your own pace with no destination or time limit. Part of **Mick's Lab**.

## Controls

| Action | Default keys |
| --- | --- |
| Accelerate | `W` / `↑` |
| Brake | `S` / `↓` |
| Steer | `A` / `D` or `←` / `→` |
| Shift (manual) | `Q` / `E` |
| Select Drive / Reverse (near a stop) | `R` |
| Return to the road | `T` |
| Toggle lights | `L` |
| Pause | `Esc` |

Use Tab to focus the menu, ↑ and ↓ to move between options and Enter to select. Choose km/h or mph in Settings. This changes the display units only.

Use the accelerator to move in Reverse. Press T to return to the road with a brief fade. If the car settles on its roof, a five-second recovery countdown starts. It cancels if you get moving again.

In Settings, remap the keys and choose Day, Golden Hour or Night. The time stays fixed until you change it. Auto weather changes gradually. Choose Clear, Mist, Rain or Thunderstorm to hold a condition. Rain reduces grip and can leave the road wet as the weather clears.

Set Lightning to Off to suppress flashes. Reduced motion also disables flashes and the camera sweep when returning to the road. The Environment Audio slider controls rain and thunder. Distant thunder takes longer to arrive.

Low, Medium, High and Ultra set the detail level. Ultra adds cloud shadows, denser ground cover, richer surface shading and more distant shadows. Auto resolution adjusts to rendering load independently of the preset. Shadows, trees, grass, terrain and distant scenery each have their own detail setting.

## Requirements

A desktop browser with WebGL2 support is required. Performance varies by device and graphics settings.

## Privacy

Midmile does not require an account or include in-game analytics. Preferences and total distance are stored locally in your browser. Hosting providers may process routine connection data when serving the game.

On first use in each browser profile and origin, Midmile starts fresh and removes the former Rimmile preference and distance keys when available. New settings and distance use separate Midmile keys and survive subsequent visits.

## Development and verification

Install dependencies with `npm ci` using Node.js 24. Run `npm run dev` and open the loopback address. Run `npm test` for game, physics and asset tests. Install the Playwright browsers locally with `npx playwright install chromium firefox webkit` and run `npm run test:browser` for driving and menu checks.

`npm run build` writes the Pages site to `dist/frontend` and the current media and three earlier revisions to `dist/cloudflare`. Set `VITE_ASSET_BASE_URL` for a separate asset origin, then run `npm run audit:release` to check the public files and `npm run smoke:assets <origin>` to verify hosted media. `npm run test:release` exercises the built frontend against a local fixture that applies the generated Worker headers. Production Pages serves `/midmile/` case-sensitively.

Regular builds use the reviewed packages in `assets/`. Keep source recordings and models in `.private/`. Run `npm run validate:vehicle` to verify the original model inputs.

### Local vehicle review

The owner confirmed permission to modify the model locally. Keep the derivative private until the owner confirms redistribution rights. Preserve the original attribution and notices.

If the preview is absent, use Blender 5.1.2 from the project root with both verified inputs in place. The script refuses to overwrite an existing preview.

```sh
blender -b --factory-startup --disable-autoexec --offline-mode .private/vehicle-master.blend --python-exit-code 2 -P scripts/vehicle-preview.py
```

Run `npm run validate:vehicle -- --preview`, then `npm run dev:vehicle`. Open `http://127.0.0.1:5191/` locally. Use `npm run dev` for comparison with the reviewed release vehicle. Neither command changes the release package.

## Owner migration

Keep the old asset service online. With the Pages variable `RELEASE_APPROVED` disabled, run `npm run build:assets`, inspect `dist/cloudflare`, and run `npm run assets:dry-run`. The static Worker is live. Run `npm run smoke:assets -- https://midmile.norj.workers.dev` against the reviewed assets. If another asset revision needs publication, use `npm run assets:deploy` and rerun the smoke check. There are no Worker secrets, application bindings or server-side progress to move.

Pages defaults to `https://midmile.norj.workers.dev`. Use `MIDMILE_ASSET_BASE_URL` for an Actions override and retire the old `ASSET_BASE_URL` Actions variable. Local scripts still use `VITE_ASSET_BASE_URL`. Use GitHub Actions as the Pages source. After verification passes, set `RELEASE_APPROVED` to `true` and run **Midmile Pages** on main. Verify driving, audio, settings and reload at [the lowercase Pages path](https://micknorj.github.io/midmile/) before considering retirement of the old service. All three retained revisions keep their original URLs under the new origin. The binary headers and deterministic vehicle packaging identifier stay compatible with the reviewed files.

## License

Original project materials are **© 2026 micknorj. All Rights Reserved.** Source availability does not grant permission to reuse them. Third-party components remain subject to their respective licenses.

See [LICENSE](LICENSE), [Third-Party Licenses](THIRD_PARTY_LICENSES.md), and [Security Policy](SECURITY.md).
