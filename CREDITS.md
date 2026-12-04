# Credits

Deepvale is built on [three.js](https://threejs.org) (MIT). Third-party art used in the game is listed here.

## Creature models (`public/models/`)

Both are licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/). Changes: embedded
textures downscaled to at most 1024 px and re-encoded with `tools/shrink_glb.py`; geometry, rigs and
animations are unchanged. In the game they are scaled, tinted by local light and flash red when hurt.

| file | model | author | source |
|---|---|---|---|
| `undead.glb` | Zombie (Rigged & Animated) | Aiden Studios (aidenstudios) | https://sketchfab.com/3d-models/zombie-rigged-animated-131688807ad444609ed9b2ed572dc4aa |
| `crawler.glb` | Cave Creature | oliverwstevens | https://sketchfab.com/3d-models/cave-creature-05a34b9ac1cd4a24bdf5dbd284f12ce6 |

Deer are procedural (`src/mobs/deerModel.js`, `deerRig.js`, `furTexture.js`) and need no credit.

## Textures and sounds

- Block and item textures come from CC0 [Poly Haven](https://polyhaven.com) materials; the sources of each
  layer are listed in `tools/texture_sources.json`.
- Sound samples are CC0; see `public/sfx/README.md`. All other sounds are synthesised at runtime.
- The first-person hands, tools and arrow textures (`public/vm/`) and the dragon's leather grain
  (`public/models/dragon_leather.jpg`) are also made from CC0 Poly Haven scans (for example `rough_linen` and
  `fabric_leather_02`).
