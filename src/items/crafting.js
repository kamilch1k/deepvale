// Crafting: which recipes the player can make here, and making them.
// Hand recipes work anywhere; workbench and forge recipes need that block within STATION_RADIUS.
import { BLOCK } from '../blocks/registry.js';
import { RECIPES } from './recipes.js';

export { RECIPES };

export const STATION_RADIUS = 4;
const STATION_BLOCKS = { [BLOCK.WORKBENCH]: 'workbench', [BLOCK.FORGE]: 'forge' };

const stationSet = (stations) => {
  if (!stations) return new Set();
  return typeof stations === 'string' ? new Set([stations]) : new Set(stations);
};

export class Crafting {
  constructor(game) {
    this.game = game;
    this.RECIPES = RECIPES;
  }

  // Stations within STATION_RADIUS of the player's eye, nearest first.
  stationsNear() {
    const eye = this.game.player.eye();
    const world = this.game.world;
    const cx = Math.floor(eye.x);
    const cy = Math.floor(eye.y);
    const cz = Math.floor(eye.z);
    const best = new Map();
    for (let y = cy - STATION_RADIUS; y <= cy + STATION_RADIUS; y++) {
      for (let z = cz - STATION_RADIUS; z <= cz + STATION_RADIUS; z++) {
        for (let x = cx - STATION_RADIUS; x <= cx + STATION_RADIUS; x++) {
          const station = STATION_BLOCKS[world.getId(x, y, z)];
          if (!station) continue;
          const d = (x + 0.5 - eye.x) ** 2 + (y + 0.5 - eye.y) ** 2 + (z + 0.5 - eye.z) ** 2;
          if (d <= STATION_RADIUS ** 2 && d < (best.get(station) ?? Infinity)) best.set(station, d);
        }
      }
    }
    return [...best.entries()].sort((a, b) => a[1] - b[1]).map(([station]) => station);
  }

  // The nearest workbench or forge, or null.
  stationNear() {
    return this.stationsNear()[0] ?? null;
  }

  // How many times the inventory can pay for a recipe.
  times(recipe) {
    const inv = this.game.inventory;
    let n = Infinity;
    for (const [item, need] of recipe.inputs) n = Math.min(n, Math.floor(inv.count(item) / need));
    return n;
  }

  // Recipes usable with these stations (null, a station name, or a list), each with canCraft and times.
  available(stations = this.stationsNear()) {
    const here = stationSet(stations);
    return RECIPES.filter((recipe) => recipe.station === null || here.has(recipe.station)).map((recipe) => {
      const times = this.times(recipe);
      return { recipe, canCraft: times > 0, times };
    });
  }

  // Pays and makes `times` batches; whatever does not fit in the inventory drops at the player's feet.
  craft(recipe, times = 1) {
    if (times < 1 || this.times(recipe) < times) return false;
    const { inventory, events } = this.game;
    for (const [item, need] of recipe.inputs) inventory.remove(item, need * times);
    const leftover = inventory.add(recipe.out, recipe.count * times);
    if (leftover > 0) this.game.drops?.spawn(recipe.out, leftover, this.game.player.eye());
    events.emit('craft', { recipe, times });
    return true;
  }
}
