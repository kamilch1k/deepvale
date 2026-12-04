// Named camera shots (?shot=name) for screenshots: each finds its subject in the loaded terrain
// (or, for structures, walks the player to the nearest one first) and aims the frozen player at it.
import * as THREE from 'three';
import { BLOCK, BLOCKS } from '../blocks/registry.js';
import { SEA_LEVEL } from '../world/constants.js';
import { waitFor } from './wait.js';

const SHOT_LOAD_RADIUS = 96;
const SHOT_LOAD_TIMEOUT_MS = 30000;
const SHOT_SCAN_RADIUS = 64;
const DIRS = Array.from({ length: 16 }, (_, i) => {
  const a = (i / 16) * Math.PI * 2;
  return new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
});
const VISTA_RINGS = [48, 64, 80, 96];
const VISTA_BACKOFF = 16;
const VISTA_HEIGHT = 22;
// Blocks of peak height traded for having the sun behind the camera (lit faces, not backlit haze).
const VISTA_SUN_WEIGHT = 16;
const FOREST_STEP = 2;
const FOREST_NEIGHBOURHOOD = 3;
const FOREST_VIEW_RANGE = 32;
const FOREST_VIEW_LIFT = 0.06;
const WATER_STEP = 4;
const WATER_OPEN_RADIUS = 10;
const WATER_SHORE_RANGE = 40;
const WATER_LOOK_ACROSS = 25;
const CAVE_STEP = 4;
const CAVE_MIN_Y = 6;
const CAVE_ROOF_DEPTH = 12;
const CAVE_VIEW_RANGE = 20;
const CAVE_MIN_OPEN = 8;
const CAVE_GOOD_OPEN = 14;
const CAVE_TORCH_DISTANCES = [3, 7];
const CAVE_TORCH_DROP = 6;
const STRUCTURE_SEARCH = 1200;
const STRUCTURE_DISTANCE = 46;
const STRUCTURE_HEIGHT = 16;
const STRUCTURE_AIM_HEIGHT = 6;
const SHOTS = {
  vista: { time: 0.29, frame: frameVista },
  forest: { time: 0.37, frame: frameForest },
  water: { time: 0.31, frame: frameWater },
  cave: { time: 0.5, frame: frameCave },
  castle: { time: 0.33, near: nearestStructure('castle'), frame: frameStructure },
  roost: { time: 0.7, near: nearestStructure('roost'), frame: frameStructure },
};

const surfaceBlock = (world, x, z) => BLOCKS[world.getId(x, world.surfaceY(x, z), z)];
const isAir = (world, x, y, z) => world.getId(x, y, z) === BLOCK.AIR;
const isSolid = (world, x, y, z) => BLOCKS[world.getId(x, y, z)].solid;

function forColumns(world, center, radius, step, fn) {
  const cx = Math.floor(center.x);
  const cz = Math.floor(center.z);
  for (let dz = -radius; dz <= radius; dz += step) {
    for (let dx = -radius; dx <= radius; dx += step) {
      if (world.isLoaded(cx + dx, cz + dz)) fn(cx + dx, cz + dz, dx, dz);
    }
  }
}

// The direction from `eye` that sees farthest before hitting a block.
function openestDirection(world, eye, lift, range) {
  let best = { dist: 0, dir: DIRS[0] };
  for (const flat of DIRS) {
    const dir = new THREE.Vector3(flat.x, lift, flat.z).normalize();
    const dist = world.raycast(eye, dir, range)?.dist ?? range;
    if (dist > best.dist) best = { dist, dir };
  }
  return best;
}

function frameVista(game, center) {
  const world = game.world;
  const sun = game.render.sunDir;
  let peak = null;
  let bestScore = -Infinity;
  for (const r of VISTA_RINGS) {
    for (const d of DIRS) {
      const x = Math.floor(center.x + d.x * r);
      const z = Math.floor(center.z + d.z * r);
      if (!world.isLoaded(x, z)) continue;
      const y = world.surfaceY(x, z);
      const score = y - VISTA_SUN_WEIGHT * (d.x * sun.x + d.z * sun.z);
      if (score > bestScore) {
        bestScore = score;
        peak = new THREE.Vector3(x, y, z);
      }
    }
  }
  if (!peak) return null;
  const away = new THREE.Vector3(center.x - peak.x, 0, center.z - peak.z).normalize();
  const eye = center.clone().addScaledVector(away, VISTA_BACKOFF);
  eye.y = Math.max(world.surfaceY(Math.floor(eye.x), Math.floor(eye.z)), SEA_LEVEL) + VISTA_HEIGHT;
  return { eye, target: peak.setY(peak.y - VISTA_HEIGHT / 3) };
}

// First solid block below `top` that is not foliage: the ground under a canopy, or a trunk.
function groundBelow(world, x, top, z) {
  for (let y = top; y > 0; y--) {
    const block = BLOCKS[world.getId(x, y, z)];
    if (block.solid && !block.sway) return { y, block };
  }
  return { y: 0, block: BLOCKS[BLOCK.BEDROCK] };
}

function frameForest(game, center) {
  const world = game.world;
  const canopy = new Set();
  forColumns(world, center, SHOT_SCAN_RADIUS, FOREST_STEP, (x, z) => {
    if (surfaceBlock(world, x, z).sway) canopy.add(`${x},${z}`);
  });
  let best = null;
  forColumns(world, center, SHOT_SCAN_RADIUS, FOREST_STEP, (x, z) => {
    if (!canopy.has(`${x},${z}`)) return;
    let score = 0;
    const reach = FOREST_NEIGHBOURHOOD * FOREST_STEP;
    for (let oz = -reach; oz <= reach; oz += FOREST_STEP) {
      for (let ox = -reach; ox <= reach; ox += FOREST_STEP) score += canopy.has(`${x + ox},${z + oz}`);
    }
    if (best && score <= best.score) return;
    const ground = groundBelow(world, x, world.surfaceY(x, z), z);
    if (ground.block.tool === 'axe' || ground.y < SEA_LEVEL) return;
    const pos = new THREE.Vector3(x + 0.5, ground.y + 1, z + 0.5);
    if (game.player.fitsAt(pos)) best = { score, pos };
  });
  if (!best) return null;
  const eye = best.pos.clone().setY(best.pos.y + game.player.view.eye);
  const view = openestDirection(world, eye, FOREST_VIEW_LIFT, FOREST_VIEW_RANGE);
  return { eye, target: eye.clone().addScaledVector(view.dir, 10) };
}

function openWater(world, x, z) {
  if (surfaceBlock(world, x, z).id !== BLOCK.WATER) return false;
  return DIRS.every((d) => {
    const wx = Math.floor(x + d.x * WATER_OPEN_RADIUS);
    const wz = Math.floor(z + d.z * WATER_OPEN_RADIUS);
    return world.isLoaded(wx, wz) && surfaceBlock(world, wx, wz).id === BLOCK.WATER;
  });
}

function nearestShore(world, x, z) {
  for (let r = 1; r <= WATER_SHORE_RANGE; r++) {
    for (const d of DIRS) {
      const sx = Math.floor(x + 0.5 + d.x * r);
      const sz = Math.floor(z + 0.5 + d.z * r);
      if (!world.isLoaded(sx, sz)) continue;
      if (surfaceBlock(world, sx, sz).solid && world.surfaceY(sx, sz) >= SEA_LEVEL - 1) return { dir: d, dist: r };
    }
  }
  return null;
}

function frameWater(game, center) {
  const world = game.world;
  let best = null;
  forColumns(world, center, SHOT_LOAD_RADIUS, WATER_STEP, (x, z, dx, dz) => {
    const distSq = dx * dx + dz * dz;
    if (best && distSq >= best.distSq) return;
    if (!openWater(world, x, z)) return;
    const shore = nearestShore(world, x, z);
    if (shore) best = { distSq, x, z, shore };
  });
  if (!best) return null;
  const { dir, dist } = best.shore;
  const eye = new THREE.Vector3(best.x + 0.5, 0, best.z + 0.5).addScaledVector(dir, dist + 2);
  eye.y = world.surfaceY(Math.floor(eye.x), Math.floor(eye.z)) + 1 + game.player.view.eye + 1;
  const target = eye.clone().addScaledVector(dir, -(dist + WATER_LOOK_ACROSS)).setY(SEA_LEVEL - 2);
  return { eye, target };
}

// Highest roofed air pocket with standing room in a column, or -1.
function cavePocket(world, x, z) {
  for (let y = groundBelow(world, x, world.surfaceY(x, z), z).y - CAVE_ROOF_DEPTH; y >= CAVE_MIN_Y; y--) {
    if (isAir(world, x, y, z) && isAir(world, x, y + 1, z) && isSolid(world, x, y - 1, z) && !world.skyExposed(x, y, z)) return y;
  }
  return -1;
}

// Air with a floor under it near `point`, searching a few blocks down; null if the floor drops away.
function floorSpot(world, point) {
  const x = Math.floor(point.x);
  const z = Math.floor(point.z);
  for (let y = Math.floor(point.y) + 1; y > point.y - CAVE_TORCH_DROP; y--) {
    if (isAir(world, x, y, z) && isSolid(world, x, y - 1, z)) return { x, y, z };
  }
  return null;
}

function frameCave(game, center) {
  const world = game.world;
  let best = null;
  forColumns(world, center, SHOT_SCAN_RADIUS, CAVE_STEP, (x, z) => {
    if (best?.dist >= CAVE_GOOD_OPEN) return;
    const y = cavePocket(world, x, z);
    if (y < 0) return;
    const eye = new THREE.Vector3(x + 0.5, y + game.player.view.eye, z + 0.5);
    const view = openestDirection(world, eye, 0, CAVE_VIEW_RANGE);
    if (view.dist < CAVE_MIN_OPEN || view.dist <= (best?.dist ?? 0)) return;
    const torches = CAVE_TORCH_DISTANCES.map((d) => floorSpot(world, eye.clone().addScaledVector(view.dir, d).setY(y)));
    if (torches.every(Boolean)) best = { eye, torches, ...view };
  });
  if (!best) return null;
  for (const t of best.torches) world.setBlock(t.x, t.y, t.z, BLOCK.TORCH);
  return { eye: best.eye, target: best.eye.clone().addScaledVector(best.dir, 10).setY(best.eye.y - 1.5) };
}

// Structure shots go to the nearest site of their kind first; the camera stands off it with the sun behind.
function nearestStructure(kind) {
  return (game) => {
    const p = game.player.position;
    const site = game.world.findStructures(kind, Math.floor(p.x), Math.floor(p.z), STRUCTURE_SEARCH)[0];
    return site ? new THREE.Vector3(site.x, site.y, site.z) : null;
  };
}

function frameStructure(game, site) {
  const sun = game.render.sunDir;
  const back = new THREE.Vector3(sun.x, 0, sun.z).normalize();
  const eye = site.clone().addScaledVector(back, STRUCTURE_DISTANCE);
  eye.y = Math.max(game.world.surfaceY(Math.floor(eye.x), Math.floor(eye.z)), site.y) + STRUCTURE_HEIGHT;
  return { eye, target: site.clone().setY(site.y + STRUCTURE_AIM_HEIGHT) };
}

// A new player looks down the longest open line of sight, not into the nearest hillside.
const SPAWN_VIEW_RANGE = 96;
export function faceOpenView(game) {
  const view = openestDirection(game.world, game.player.eye(), 0, SPAWN_VIEW_RANGE);
  game.player.yaw = Math.atan2(-view.dir.x, -view.dir.z);
}

function aimPlayer(player, eye, target) {
  const d = target.clone().sub(eye);
  player.flying = true;
  player.teleport(eye.x, eye.y - player.view.eye, eye.z);
  player.yaw = Math.atan2(-d.x, -d.z);
  player.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
}

function ringLoaded(world, center, radius) {
  return DIRS.every((d) => world.isLoaded(Math.floor(center.x + d.x * radius), Math.floor(center.z + d.z * radius)));
}

export async function runShot(game, name) {
  const shot = SHOTS[name];
  if (!shot) console.warn(`Unknown shot "${name}", using vista. Shots: ${Object.keys(SHOTS).join(', ')}`);
  const { time, near, frame } = shot ?? SHOTS.vista;
  game.pinnedTime ??= time;
  const site = near?.(game);
  if (site) game.player.teleport(site.x, Math.max(site.y, SEA_LEVEL) + STRUCTURE_HEIGHT, site.z);
  const center = site ?? game.player.position.clone();
  await waitFor(() => ringLoaded(game.world, center, SHOT_LOAD_RADIUS), null, SHOT_LOAD_TIMEOUT_MS);
  const pose = frame(game, center) ?? frameVista(game, center);
  if (pose) aimPlayer(game.player, pose.eye, pose.target);
}
