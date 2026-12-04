// Every game system, in creation order (each may read the ones above it), with its loop phase.
// Adding a system is one import plus one entry here; main.js updates them in PHASE order, which is the
// contract's main loop order. `pausable` systems stand still while the pause menu is open.
import { BlockTextures } from './blocks/textures.js';
import { RenderPipeline } from './render/pipeline.js';
import { World } from './world/world.js';
import { Player } from './player/controller.js';
import { Foliage } from './render/foliage.js';
import { Items } from './items/items.js';
import { Inventory } from './items/inventory.js';
import { Crafting } from './items/crafting.js';
import { Drops } from './items/drops.js';
import { Particles } from './fx/particles.js';
import { Interact } from './player/interact.js';
import { Viewmodel } from './player/viewmodel.js';
import { Mobs } from './mobs/mobs.js';
import { Projectiles } from './mobs/projectiles.js';
import { Audio } from './audio/audio.js';
import { Hud } from './ui/hud.js';

export const PHASE = { player: 1, interact: 2, world: 3, mobs: 4, projectiles: 5, fx: 6, render: 7, ui: 8 };

const tick = (name) => (game, dt) => game[name].update(dt);

// FNV-1a, so a word typed as a seed gives a stable world.
function hashSeed(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

function resolveSeed(game) {
  const typed = game.params.seed;
  if (typed) return /^-?\d+$/.test(typed) ? Number(typed) >>> 0 : hashSeed(typed);
  return game.savedState?.seed ?? Math.floor(Math.random() * 2 ** 31);
}

export const SYSTEMS = [
  {
    name: 'textures',
    label: 'Loading stone, soil and timber',
    create: async (game) => {
      const textures = new BlockTextures(game);
      await textures.load();
      return textures;
    },
  },
  {
    name: 'render',
    label: 'Lighting the sky',
    create: (game) => {
      const render = new RenderPipeline(game);
      game.scene = render.scene;
      game.camera = render.camera;
      return render;
    },
    phase: PHASE.render,
    update: (game, dt) => {
      if (game.pinnedTime !== null) game.render.setTime(game.pinnedTime);
      game.render.update(dt);
      game.render.render();
    },
  },
  {
    name: 'world',
    label: 'Raising the land',
    create: (game) => {
      game.seed = resolveSeed(game);
      return new World(game);
    },
    phase: PHASE.world,
    update: (game) => game.world.update(game.player.position),
  },
  { name: 'player', label: 'Waking the traveller', create: (game) => new Player(game), phase: PHASE.player, update: tick('player'), pausable: true },
  { name: 'foliage', label: 'Growing grass', create: (game) => new Foliage(game), phase: PHASE.fx, update: tick('foliage') },
  {
    name: 'items',
    label: 'Sorting the packs',
    create: async (game) => {
      const items = new Items(game);
      await items.load();
      return items;
    },
  },
  { name: 'inventory', label: 'Packing the satchel', create: (game) => new Inventory(game), phase: PHASE.interact, update: (game) => game.inventory.update() },
  { name: 'crafting', label: 'Setting up the workbench', create: (game) => new Crafting(game) },
  { name: 'drops', label: 'Scattering the loot', create: (game) => new Drops(game), phase: PHASE.fx, update: tick('drops'), pausable: true },
  { name: 'fx', label: 'Stoking the fires', create: (game) => new Particles(game), phase: PHASE.fx, update: tick('fx'), pausable: true },
  { name: 'interact', label: 'Sharpening the tools', create: (game) => new Interact(game), phase: PHASE.interact, update: tick('interact') },
  { name: 'viewmodel', label: 'Pulling on the gloves', create: (game) => new Viewmodel(game), phase: PHASE.fx, update: tick('viewmodel') },
  { name: 'mobs', label: 'Waking the dead', create: (game) => new Mobs(game), phase: PHASE.mobs, update: tick('mobs'), pausable: true },
  { name: 'projectiles', label: 'Fletching arrows', create: (game) => new Projectiles(game), phase: PHASE.projectiles, update: tick('projectiles'), pausable: true },
  // After render in the same phase: the listener follows the camera placed this frame.
  { name: 'audio', label: 'Tuning the wind', create: (game) => new Audio(game), phase: PHASE.render, update: tick('audio') },
  { name: 'ui', label: 'Hanging the banners', create: (game) => new Hud(game), phase: PHASE.ui, update: tick('ui') },
];
