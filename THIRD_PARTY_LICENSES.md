# Third-Party Licenses

Midmile includes or uses third-party software, fonts, textures, audio, and other assets. These materials retain their own licenses and terms; **Midmile's All Rights Reserved notice covers only the project's original work**.

## Included Materials

| Material | License or permission | Source and notice |
| --- | --- | --- |
| Three.js and addons | MIT | [Three.js](https://github.com/mrdoob/three.js) · [License notice](assets/licenses/three.txt) |
| Vite runtime loading helpers | MIT | [Vite](https://github.com/vitejs/vite) · [License notice](assets/licenses/vite.txt) |
| Earcut (included through Three.js) | ISC | [Mapbox Earcut](https://github.com/mapbox/earcut) · [License notice](assets/licenses/earcut.txt) |
| Playfair Display font | SIL Open Font License 1.1 | [Playfair Display](https://github.com/clauseggers/Playfair-Display) / [Fontsource](https://fontsource.org/fonts/playfair-display) · [License notice](assets/licenses/playfair-display.txt). Reserved Font Name conditions apply. |
| Surface textures | CC0 1.0 | [Poly Haven](https://polyhaven.com/license) · [License notice](assets/licenses/poly-haven.txt) |
| Nighttime ambient recording (edited) | CC0 1.0 | [Defelozedd94 on Freesound](https://freesound.org/people/Defelozedd94/sounds/522298/) · [License notice](assets/licenses/nature-ambience.txt) |
| Rain and thunder recordings (edited) | CC0 1.0 | Ylmir, seth-m, Fission9 and Rvgerxini · [Sources and license notice](assets/licenses/weather-ambience.txt) |
| Licensed vehicle asset | CGTrader Royalty Free License; separate restrictions apply | [CGTrader terms](https://www.cgtrader.com/pages/terms-and-conditions) · [Asset notice](assets/licenses/vehicle-asset.txt) |
| Engine recording material | Separate, project-specific use permission | [Original audio project](https://github.com/markeasting/engine-audio) · [Owner attestation and limitations](assets/licenses/engine-recordings.txt) |
| Adapted engine-audio mixing code | MIT | [Mark Oosting's engine-audio project](https://github.com/markeasting/engine-audio) · [License notice](assets/licenses/engine-audio.txt) |

[Audio provenance](assets/audio/sources.json) lists each field recording, edit and checksum. The engine recordings have separate terms from the MIT mixing code.

[Surface provenance](assets/textures/surfaces/sources.json) lists the five ground scans. Midmile generates grass silhouettes at runtime. [Fuji Drift](https://github.com/diffusionstudio/fuji-drift) informed the planting and lighting approach. No code or media from that project is included.

The [vehicle provenance](assets/models/sources.json) identifies the reviewed model and the changes made in Blender. The clear lamp covers come from the original model. Midmile generates the light guides, projector lenses and surrounds procedurally. Its carbon weave and tire tread normal maps use the existing UVs and no third-party source images.

## Usage Restrictions

- The licensed vehicle asset is not provided for separate redistribution, extraction, or AI training. The applicable marketplace license governs its use.
- Permission to use the engine recordings in Midmile does **not** grant others permission to extract, redistribute, or reuse those recordings.
- Open-source licenses for code do not automatically extend to separately licensed models, recordings, or other assets.

The linked notices supply additional terms. Build-time development tools and their dependencies retain the licenses supplied by their respective distributors.
