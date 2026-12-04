# Deepvale: architecture contract

An original first-person voxel survival-builder in three.js r180 (WebGL2, desktop, mouse and keyboard).
Dig, mine ores in caves, chop trees, craft tools and weapons, build castles, fight the undead at night,
and hunt dragons. The look is realistic: photo-scanned PBR blocks (CC0 Poly Haven), smooth voxel lighting,
sun shadows, atmospheric sky, real water, post FX.

**Originality rule.** This is a game in the voxel sandbox genre, not a copy of any existing game. No names,
creatures, items, textures, UI art, sounds or logos from Minecraft or any other game. Our creatures are
undead (risen dead), wolves, deer, and dragons; our items are named plainly (Iron Pickaxe, Longsword, Bow).

## House rules
- Files of ~300-500 lines, none past ~800. A big feature is a new file, not a longer one.
- No copy-paste, no dead or commented-out code, no padding comments. Tuned values are named constants.
- Sound starts **muted** (master volume 0). The settings menu has a Sound on/off switch and a volume slider,
  remembered in localStorage (wrapped in try/catch).
- Only runtime dependency: `three` (with its `three/addons/...`). Vite for dev.

## Layout
```
index.html               canvas + UI root, loads src/main.js
src/main.js              boot, game context, save restore, main loop (owned by the integrator)
src/systems.js           every system in creation order with its loop phase (owned by the integrator)
src/core/                events.js, input.js, settings.js, noise.js (seeded simplex 2D/3D), rng.js,
                         shots.js (?shot= camera framing), wait.js
src/blocks/registry.js   block definitions (shared contract, ids never change)
src/blocks/textures.js   loads public/tex into DataArrayTextures, name -> layer index
src/world/constants.js   chunk sizes, packing helpers (shared contract)
src/world/world.js       chunk store, get/set, streaming, raycast, worker pool
src/world/generator.js   terrain, biomes, caves, ores, water (pure, runs in a worker)
src/world/structures.js  trees, castle ruins, watchtowers, dragon roosts (pure, deterministic per chunk)
src/world/lighting.js    sky + block light flood fill over a 3x3 chunk neighbourhood (pure)
src/world/mesher.js      faces, shapes, smooth light + vertex AO -> buffers (pure); meshBuffer.js grows them
src/world/worker.js      worker entry: 'generate' and 'mesh' jobs
src/render/              pipeline.js, worldShader.js (shared world GLSL + patch), chunkMaterial.js,
                         waterMaterial.js, sky.js, clouds.js, post.js, foliage.js, farTerrain.js (horizon land)
src/player/              controller.js (physics), interact.js (mine/place), viewmodel.js (hand, motions),
                         heldModels.js (held tools, bow, torch, blocks, item cards)
src/items/               items.js, inventory.js, crafting.js, drops.js
src/mobs/                mobs.js (manager+spawning), undead.js, animals.js, dragon.js, projectiles.js
src/fx/particles.js      debris, sparks, fire, blood-free hit puffs
src/ui/                  hud.js, inventoryUI.js, menu.js, ui.css
src/audio/audio.js       Web Audio, procedural sounds, muted by default
src/save/save.js         IndexedDB: seed, block edits per chunk, player, inventory
tools/                   build_textures.py, shot.mjs (playwright screenshots)
public/tex/              built block textures, public/models/ glb models
```

## World data
- Chunk column: 16 x 16 x 128 (`CHUNK`, `HEIGHT`). Sea level 40. Bedrock at y=0.
- Cells: `Uint16Array(CHUNK_VOLUME)`, index `x + z*16 + y*256` (see `constants.js`).
  Low 10 bits block id, high 6 bits state. State use: stairs = facing 0..3 (+4 upside down),
  logs = axis 0 y / 1 x / 2 z (`LOG_AXIS_MASK`) + `LOG_BARK` 4 (bark on every face, grown trees),
  torch = 0 floor / 1..4 wall side, vine (ivy) = 1..4 wall side it hangs on (-x, +x, -z, +z).
- Light is **not stored**. The mesh job gets the 3x3 chunk neighbourhood (9 Uint16Arrays, missing = null),
  floods sky light (15 straight down from the sky, -1 per step sideways and under overhangs) and block
  light (`light` field of the block, -1 per step) over 48x48x128, then meshes the centre chunk.
- Main thread owns chunk data. `generate` jobs return a chunk's cells (transferred). Edits are kept in a
  per-chunk `Map<index, raw>` so save/load only stores edits; regenerating + replaying edits restores a chunk.

## Worker protocol (`src/world/worker.js`, module worker, pool of `navigator.hardwareConcurrency - 1`, max 4)
- `{type:'generate', id, seed, cx, cz}` -> `{type:'generated', id, cx, cz, cells: Uint16Array}`
- `{type:'mesh', id, cx, cz, cells: [9 Uint16Array|null] (order dz -1..1 outer, dx -1..1 inner)}` ->
  `{type:'meshed', id, cx, cz, opaque, cutout, water}` where each is `null` or
  `{position: Float32Array, normal: Int8Array, uv: Float32Array, layer: Float32Array(1/vertex),
    shade: Uint8Array(4/vertex: ao 0..255, sky 0..255, block 0..255, flags), index: Uint32Array}`.
  `uv` is in texture repeats (already divided by texScale, world-aligned for natural blocks, so the
  material just samples `fract`-free with RepeatWrapping). `flags` bit0 = sways in wind and is translucent
  (leaves, plants), bit1 = rooted (plant base stays put), bit2 = wet (ground next to water, darker and glossier).
  On liquid top faces the ao byte holds water depth below the surface (0..255 = 0..`LIQUID_DEPTH_CELLS` cells).
- Positions are chunk-local (0..16, 0..128); the mesh is placed at `(cx*16, 0, cz*16)`.

## Main-thread APIs (the contract between modules)
`game` is one plain object passed to every system constructor: `new X(game)`. Systems add themselves
(`game.world = this` happens in main.js, not in the constructor). Each system may have `update(dt)`.

- `game.events` (core/events.js): `on(name, fn)`, `off(name, fn)`, `emit(name, payload)`.
  Events: `block:broken {x,y,z,id,raw}`, `block:placed {x,y,z,id}`, `player:hurt {amount, source}`,
  `player:died`, `player:respawn`, `mob:hurt {mob, amount}`, `mob:killed {mob, kind}`, `item:picked {item, count}`,
  `inventory:changed`, `craft {recipe, times}`, `time:night`, `time:day`, `dragon:roar {pos}`, `ui:open {panel}`, `ui:close`.
- `game.settings` (core/settings.js): `get(key)`, `set(key, value)`; keys `sound` (false), `volume` (0.7),
  `sensitivity` (1), `fov` (75), `viewDistance` (12 chunks), `shadows` (true), `quality` ('high'|'medium').
  Emits `settings:changed {key, value}`.
- `game.input` (core/input.js): `isDown(code)`, `pressed(code)` (this frame), `mouse.dx/dy` (consumed per
  frame), `mouse.left/right` held, `mouse.leftPressed/rightPressed`, `wheel` (consumed), `locked`,
  `lock()`, `endFrame()`. Pointer lock on canvas click when no UI panel is open.
- `game.textures` (blocks/textures.js): `await load()`, `albedo`, `normal`, `orm` (THREE.DataArrayTexture,
  sRGB albedo, mipmapped, anisotropy max), `layer(name) -> int`, `layerNames`. ORM: R ao, G roughness, B height.
- `game.world` (world/world.js):
  `getRaw(x,y,z)`, `getId(x,y,z)`, `setBlock(x,y,z,id,state=0)` (records edit, remeshes the chunk and any
  neighbour it touches, emits nothing: callers emit block events), `isSolid(x,y,z)`, `isLoaded(x,z)`,
  `surfaceY(x,z)` (highest non-air non-plant y), `skyExposed(x,y,z)` (true if nothing solid above),
  `raycast(origin: Vector3, dir: Vector3, maxDist, solidOnly = false) -> {x,y,z, nx,ny,nz, id, raw, dist, point} | null`
  (DDA; hits non-air blocks except liquids; `solidOnly` also passes plants, torches and ivy, for arrows,
  fireballs, breath and melee), `update(playerPos)` streams chunks in `viewDistance` radius,
  nearest first, `ready()` true once the 3x3 around the player is meshed, `seed`, `edits` (for save).
  Adds/removes chunk meshes to `game.scene` itself using `game.render.chunkMaterials`.
- `game.render` (render/pipeline.js): owns renderer, scene, camera, composer, sky, clouds, water and
  chunk materials. `chunkMaterials = {opaque, cutout, water}` (shared materials for all chunks),
  `sunDir` (Vector3), `timeOfDay` (0..1, 0.25 sunrise, 0.5 noon), `isNight()`, `setTime(t)`,
  `update(dt)`, `render()`. Day length 20 min real time. Emits `time:night`/`time:day`.
  `uniforms` is one shared object of `{value}` uniforms every world material reads:
  `uTime` (s), `uSunDir` (Vector3), `uDaylight` (0 night..1 noon), `uSunColor`, `uAmbientColor`,
  `uFogColor` (mean of the ring), `uFogRing` (16 Colors: horizon sky by azimuth, fog takes its colour from it),
  `uFogDensity` (above water 1 / far edge in metres, max of view edge and `FAR_RADIUS` 640; under water
  extinction per metre),
  `uWind` (0..1), `uUnderwater` (0/1), `uCameraPos`. `worldMaterials`: materials lit by vertex sky light
  (chunks, foliage); they are bound to the sky environment directly, while `scene.environmentIntensity`
  fades in caves for ordinary standard materials (mobs, items). A new world material pushes itself here.
- `render/chunkMaterial.js` exports `createChunkMaterials(textures, uniforms) -> {opaque, cutout, water}`
  (water comes from `waterMaterial.js`). They read the `aLayer` and `aShade` attributes from the mesher.
  `render/foliage.js` exports `class Foliage { constructor(game); update(dt) }`: instanced grass tufts on
  grass blocks near the player. `render/farTerrain.js` exports `FAR_RADIUS` and `class FarTerrain
  { constructor(game, pipeline); update() }`: a coarse heightfield of the generator out to the horizon,
  hidden inside the streamed chunks. `render/worldShader.js` exports `patchWorldShader(shader, uniforms,
  parts)`, the one way a world material gets wind, fog, sky/block light and translucency.
- World structure lookup: `world.findStructures(kind, x, z, radius) -> [{kind, x, y, z}]` for
  `'ruin' | 'castle' | 'tower' | 'roost'` (pure function of the seed, so mobs can find dragon roosts).
- `game.player` (player/controller.js): `position` (feet, Vector3), `velocity`, `yaw`, `pitch`, `eye()`
  (Vector3), `onGround`, `inWater`, `health` (20), `maxHealth`, `hunger` (20), `damage(amount, source)`,
  `heal(n)`, `respawn()`, `knockback(vec)`, `dead`. Moves with WASD, Space jump/swim up, Shift sprint,
  Ctrl crouch (no falling off edges), F toggles fly only when `?creative=1`.
- `game.inventory` (items/inventory.js): 36 slots (0..8 hotbar) of `{item, count, durability?}` or null,
  `selected` (0..8), `held()`, `add(item, count) -> leftover`, `remove(item, count) -> bool`,
  `count(item)`, `consumeHeld(n)`, `damageHeld(n)`. Emits `inventory:changed`.
- `game.items` (items/items.js): `ITEMS` keyed by string id. Block items use the block's id as number
  key -> `itemFor(blockId)`. Tools: `{kind:'pick'|'axe'|'shovel'|'sword'|'bow', tier 1 wood 2 stone 3 iron 4 gem,
  speed, damage, durability}`. Food: `{food: n}`. `itemName(item)`, `iconFor(item)` (data URL, cached).
- `game.crafting` (items/crafting.js): `RECIPES` list of `{out, count, needs:{item:n}, station:null|'workbench'|'forge'}`,
  `available(stationNear)`, `craft(recipe)`.
- `game.mobs` (mobs/mobs.js): `list`, `spawn(kind, pos)`, `hitScan(origin, dir, range) -> mob|null`,
  `damage(mob, amount, fromPos)`. Each mob: `{kind, position, velocity, health, maxHealth, radius,
  height, object3d, dead, update(dt)}`.
- `game.fx` (fx/particles.js): `debris(x,y,z, blockId)`, `puff(pos, color)`, `fire(pos, dir)`, `sparks(pos)`.
- `game.audio` (audio/audio.js): `play(name, {pos, volume, pitch})`, names: `dig_stone`, `dig_dirt`,
  `dig_wood`, `dig_leaves`, `break`, `place`, `step_*`, `swing`, `hit`, `hurt`, `bow`, `arrow_hit`,
  `undead_groan`, `wolf_growl`, `dragon_roar`, `fire_breath`, `pickup`, `craft`, `click`. Ambience: wind,
  birds by day, crickets at night, cave drips underground. Master muted unless settings.sound.
- `game.ui` (ui/hud.js): hotbar, health/hunger, crosshair, break progress, boss bar, toasts, death screen.
  `isOpen()` (a panel is open: input goes to UI), `open(panel)`, `close()`. Panels: inventory + crafting (E),
  pause menu with settings (Esc). `toast(text)`, `bossBar(name, frac|null)`.
- `game.save` (save/save.js): `load() -> Promise<state|null>` (before the world exists: main takes the seed
  from it), `start(state) -> restored` (after every system exists, before the loop), `save()` (every 30 s, on
  hide and pagehide), `wipe()` (New world). `game.inventory.serialize()` / `deserialize(data)` hold the pack.

## Gameplay contract (phase 2)
- **Item ids.** Blocks: their numeric block id. Everything else a string:
  materials `stick`, `coal`, `flint`, `iron_ingot`, `gold_ingot`, `gem`, `bone`, `sinew`, `dragon_scale`;
  tools `{wood,stone,iron,gem}_{pick,axe,shovel,sword}` (tier 1..4), `bow`, `arrow`, `dragonbane` (best sword,
  made from dragon scales); food `apple` (leaves drop it sometimes), `raw_haunch`/`cooked_haunch` (crawlers, deer),
  `berries`. Block `drops` in the registry may be a string item id.
- **Mining** (player/interact.js): hold left mouse on a block; time = hardness * 1.5 / speed, speed = tool speed if
  the tool kind matches `block.tool`, else 1; a block whose `tier` is above the held tool's tier breaks slowly and
  drops nothing. Breaking emits `block:broken`, spawns `game.drops.spawn(item, count, pos)`, debris, and a sound.
  Right mouse places the held block on the hit face (not inside the player or a mob), with state from the face and
  look direction (stairs facing, log axis, torch wall side, slab half). Right mouse on workbench/forge/chest opens
  the crafting panel with that station. Right mouse with food eats; with a bow, hold to draw, release to shoot.
- **Combat.** Left click when `game.mobs.hitScan(eye, dir, 3.2)` hits: `game.mobs.damage(mob, dmg, playerPos)`.
  Swing cooldown 0.45 s (swords 0.6 s with full damage, fists 1). Damage: fist 1, tools tier+1, swords
  4/5/6/8, dragonbane 14. Mobs: `{kind, position, velocity, health, maxHealth, radius, height, object3d, dead,
  hurt(amount, fromPos), update(dt)}`; kinds `undead` (night surface and dark caves), `crawler` (caves), `deer`
  (passive, meadows, by day) and `dragon` (boss).
- **Drops** (items/drops.js): `game.drops.spawn(item, count, pos, vel?)` item entities with gravity, bobbing,
  spinning, merge, magnet + pickup within 1.6 m, despawn after 5 min.
- **Projectiles** (mobs/projectiles.js): `game.projectiles.shoot(kind, origin, velocity, {owner, damage})`,
  kinds `arrow` (gravity, sticks into blocks, damages mobs or the player) and `fireball` (dragon; explodes in a
  small fire burst: burns leaves, grass to dirt, planks/thatch/hay to air in a radius ~2, damages the player).
- **Dragon** (mobs/dragon.js): one per roost (`world.findStructures('roost', ...)`) within 160 m of the player,
  spawns when the player comes near; circles, dives, breathes fire (cone of fire particles + fireballs), lands on
  the roost, roars (`dragon:roar`); 300 hp, `game.ui.bossBar('Ashwing Dragon', frac)`; takes damage from arrows
  and melee (only when low or landed); drops 6-10 `dragon_scale` + 2 `gem`; respawns at that roost after 3
  in-game days.

## Main loop order
input -> player -> interact -> world.update -> mobs -> projectiles -> fx -> render.update -> render.render
-> ui.update -> input.endFrame. Fixed 60 Hz physics substeps for player and mobs. While the pause menu is
open (`game.ui.panel === 'pause'`), or the Click to play overlay is up after play began, the `pausable` systems
(player, mobs, projectiles, drops, fx) stand still.

## Testing
- `npm run dev` serves on 127.0.0.1:5173. `?seed=123` fixes the world, `?creative=1` gives fly and all blocks,
  `?shot=name` runs a named camera shot for screenshots
  (vista, forest, water, cave, castle, roost), `?time=0.5` fixes time of day.
- `node tools/shot.mjs --url "/?seed=7&time=0.42" --out shots/x.png` boots Chrome
  (`C:/Program Files/Google/Chrome/Application/chrome.exe`, GPU on), waits for `window.__READY__`, captures,
  and prints console errors. Every agent checks its work this way before finishing.
