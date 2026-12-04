// What a save holds and how it goes back into the game. Pure over the game object, so node tests can
// run it against stand-ins. Block edits are stored per chunk as one Uint16Array of (cell index, raw) pairs:
// a chunk holds 16*16*128 = 32768 cells, so both fit in 16 bits.
export const SAVE_VERSION = 1;

export function encodeEdits(edits) {
  const out = [];
  for (const [key, cells] of edits) {
    if (!cells.size) continue;
    const pairs = new Uint16Array(cells.size * 2);
    let i = 0;
    for (const [index, raw] of cells) {
      pairs[i++] = index;
      pairs[i++] = raw;
    }
    out.push([key, pairs]);
  }
  return out;
}

export function decodeEdits(list, into = new Map()) {
  into.clear();
  for (const [key, pairs] of list) {
    const cells = new Map();
    for (let i = 0; i + 1 < pairs.length; i += 2) cells.set(pairs[i], pairs[i + 1]);
    into.set(key, cells);
  }
  return into;
}

export function capture(game) {
  const { world, player } = game;
  const p = player.position;
  return {
    version: SAVE_VERSION,
    seed: world.seed,
    savedAt: Date.now(),
    edits: encodeEdits(world.edits),
    player: {
      position: [p.x, p.y, p.z],
      yaw: player.yaw,
      pitch: player.pitch,
      health: player.health,
      hunger: player.hunger,
      spawn: player.spawn ? player.spawn.toArray() : null,
    },
    inventory: game.inventory?.serialize() ?? null,
    timeOfDay: game.render.timeOfDay,
    dragons: game.mobs?.dragonState ?? null,
  };
}

// Puts a loaded save back. False (nothing applied) when there is none or it belongs to another seed.
export function apply(game, state) {
  const { world, player } = game;
  if (state?.version !== SAVE_VERSION || state.seed !== world.seed) return false;
  decodeEdits(state.edits, world.edits);

  const saved = state.player;
  if (saved.spawn) player.spawn = player.position.clone().fromArray(saved.spawn);
  // Saved while dead: wake at the spawn point with full health, as a respawn would.
  const alive = saved.health > 0;
  const [x, y, z] = alive || !saved.spawn ? saved.position : saved.spawn;
  player.teleport(x, y, z);
  player.yaw = saved.yaw;
  player.pitch = saved.pitch;
  player.health = alive ? saved.health : player.maxHealth;
  player.hunger = saved.hunger;

  if (state.inventory && game.inventory) game.inventory.deserialize(state.inventory);
  if (game.pinnedTime == null) game.render.setTime(state.timeOfDay);
  if (state.dragons && game.mobs) game.mobs.dragonState = state.dragons;
  return true;
}
