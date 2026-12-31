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
| Return to the road | `F` |
| Toggle lights | `C` |
| Change camera | `V` |
| Hybrid E-Boost | Hold `Shift` while accelerating |
| Pause | `Esc` |

Use Tab to focus the menu, ↑ and ↓ to move between options and Enter to select. Choose km/h or mph in Settings. This changes the display units only.

Use the accelerator to move in Reverse. Press F to return to the road with a brief fade. If the car settles on its roof, a five-second recovery countdown starts. It cancels if you get moving again.

Press V to cycle through Chase, Far Chase, Hood and Bumper. Hold either Shift key while accelerating in Drive to add up to 140 kW of electric power to the 607 kW engine. The reserve recharges while you coast, cruise or brake.

In Settings, choose Satin White or Matte Black, remap the keys and select Day, Golden Hour or Night. The default is Night. The time stays fixed until you change it. Auto weather changes gradually. Choose Clear, Mist, Rain or Thunderstorm to hold a condition. Rain reduces grip and can leave the road wet as the weather clears.

Set Lightning to Off to suppress flashes. Reduced motion also disables flashes and the camera sweep when returning to the road. Environment Audio controls rain, thunder, the river and wildlife. Distant thunder takes longer to arrive. Engine Audio controls the engine, tires, wind around the car and impacts. All three volume controls start at 100% with headroom for thunder and impacts. The engine idles when Drive starts. Optional recordings can fade in later.

Low, Medium, High and Ultra set the detail level. Ultra adds cloud shadows, denser ground cover, richer surface shading and more distant shadows. Auto resolution adjusts to rendering load independently of the preset. Shadows, trees, grass, terrain and distant scenery each have their own detail setting.

## Requirements

A desktop browser with WebGL2 support is required. Performance varies by device and graphics settings.

## Privacy

Midmile does not require an account or include in-game analytics. Preferences and total distance are stored locally in your browser. Hosting providers may process routine connection data when serving the game.

On first use, Midmile removes the former preference and distance keys when available. It saves settings and distance separately in `midmile.preferences.v1` and `midmile.distance.metres`.

## Development and verification

Install dependencies with `npm ci` using Node.js 24. Run `npm run dev` and open the loopback address. Run `npm test` for game, physics and asset tests. Install the Playwright browsers locally with `npx playwright install chromium firefox webkit` and run `npm run test:browser` for driving and menu checks.

`npm run build` writes the Pages site to `dist/frontend` and the current media and five earlier revisions to `dist/cloudflare`. Set `VITE_ASSET_BASE_URL` for a separate asset origin, then run `npm run audit:release` to check the public files and `npm run smoke:assets <origin>` to verify hosted media. `npm run test:release` exercises the built frontend against a local fixture that applies the generated Worker headers. Production Pages serves `/midmile/` case-sensitively.

Regular builds use the reviewed packages in `assets/`. Keep source recordings and models in `.private/`. Run `npm run validate:vehicle` to verify the packaged vehicle. The validator also checks the original master if present.

### Local vehicle review

Use Blender 5.1.2 with the verified private master and the retained game rig from revision `1740d659751e91626177`. From the project root, set the executable path for your installation.

```powershell
$env:BLENDER_BIN = 'C:\Program Files\Blender Foundation\Blender 5.1\blender.exe'
npm run pack:vehicle -- --preview
npm run validate:vehicle -- --preview
npm run validate:vehicle
npm run dev:vehicle
```

Open `http://127.0.0.1:5191/` locally. The preview stays in `.local/vehicle-review/`. The preview command leaves the packaged vehicle and manifest unchanged. Keep raw model files private and preserve attribution. Public release requires owner approval.

### Ambience reproduction

[Audio provenance](assets/audio/sources.json) records the original CC0 downloads, SHA-256 hashes and FFmpeg settings. Verify each download, then extract the named OGG files for rain. Each recipe lists the inputs in order, using the download hash for individual recordings. Supply a separate `-i` for each entry, including duplicates. Pass the saved graph as `-filter_complex`, followed by the recorded output options and MP3 filename. Keep source recordings outside the distribution. The engine banks have separate permission and remain unchanged.

## Owner migration

Keep the old asset service online. With the Pages variable `RELEASE_APPROVED` disabled, run `npm run build:assets`, inspect `dist/cloudflare`, and run `npm run assets:dry-run`. The static Worker is live. Run `npm run smoke:assets -- https://midmile.norj.workers.dev` against the reviewed assets. If another asset revision needs publication, use `npm run assets:deploy` and rerun the smoke check. There are no Worker secrets, application bindings or server-side progress to move.

Pages defaults to `https://midmile.norj.workers.dev`. Use `MIDMILE_ASSET_BASE_URL` for an Actions override and retire the old `ASSET_BASE_URL` Actions variable. Local scripts still use `VITE_ASSET_BASE_URL`. Use GitHub Actions as the Pages source. After verification passes, set `RELEASE_APPROVED` to `true` and run **Midmile Pages** on main. Verify driving, audio, settings and reload at [the lowercase Pages path](https://micknorj.github.io/midmile/) before considering retirement of the old service. All four retained revisions keep their original URLs under the new origin. The binary headers and deterministic vehicle packaging identifier stay compatible with the reviewed files.

## License

Original project materials are **© 2026 micknorj. All Rights Reserved.** Source availability does not grant permission to reuse them. Third-party components remain subject to their respective licenses.

See [LICENSE](LICENSE), [Third-Party Licenses](THIRD_PARTY_LICENSES.md), and [Security Policy](SECURITY.md).
