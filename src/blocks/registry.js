// Every block in the game. Ids are stored in chunks, so never renumber: add new ones at the end.
// tex: texture layer names (see tools/texture_sources.json). One name = all faces, or {top, side, bottom}.
// texScale: blocks per texture repeat. Natural ground uses 3 so the grid melts into terrain;
//   built blocks use 1 so masonry and planks read block by block.
// sideTexScale: overrides texScale on side faces (grass_side is painted for exactly one block).
// shape: cube | cross (plants) | torch | slab | stairs | liquid | vine (a sheet hung on a wall side)
// render: opaque | cutout | water
// tool: which tool mines it fastest (pick | axe | shovel | none); tier: lowest tool tier that drops it.
// light: block light emitted 0..15.
// State: stairs facing, log axis, torch and vine wall side (1..4: wall on -x, +x, -z, +z).

const B = [];
const def = (id, name, o) => {
  B[id] = {
    id,
    name,
    shape: 'cube',
    render: 'opaque',
    solid: true,
    hardness: 1,
    tool: 'none',
    tier: 0,
    light: 0,
    texScale: 1,
    drops: id,
    ...o,
  };
};

def(0, 'Air', { solid: false, render: 'none', shape: 'none', hardness: 0, drops: 0 });
def(1, 'Stone', { tex: 'stone', texScale: 2, hardness: 1.5, tool: 'pick', tier: 1, drops: 10 });
def(2, 'Dirt', { tex: 'dirt', texScale: 3, hardness: 0.5, tool: 'shovel' });
def(3, 'Grass', { tex: { top: 'grass', side: 'grass_side', bottom: 'dirt' }, texScale: 3, sideTexScale: 1, hardness: 0.6, tool: 'shovel', drops: 2 });
def(4, 'Sand', { tex: 'sand', texScale: 3, hardness: 0.5, tool: 'shovel' });
def(5, 'Gravel', { tex: 'gravel', texScale: 2, hardness: 0.6, tool: 'shovel' });
def(6, 'Snow', { tex: 'snow', texScale: 3, hardness: 0.3, tool: 'shovel' });
def(7, 'Oak Log', { tex: { top: 'log_top', side: 'bark', bottom: 'log_top' }, hardness: 2, tool: 'axe' });
def(8, 'Oak Leaves', { tex: 'leaves', render: 'cutout', hardness: 0.2, drops: 0, sway: true });
def(9, 'Planks', { tex: 'planks', hardness: 2, tool: 'axe' });
def(10, 'Cobblestone', { tex: 'cobble', hardness: 2, tool: 'pick', tier: 1 });
def(11, 'Stone Bricks', { tex: 'stone_bricks', hardness: 2, tool: 'pick', tier: 1 });
def(12, 'Mossy Bricks', { tex: 'mossy_bricks', hardness: 2, tool: 'pick', tier: 1 });
def(13, 'Castle Wall', { tex: 'castle_wall', hardness: 3, tool: 'pick', tier: 1 });
def(14, 'Sandstone', { tex: 'sandstone', hardness: 1, tool: 'pick', tier: 1 });
def(15, 'Glass', { tex: 'glass', render: 'cutout', hardness: 0.3, drops: 0 });
def(16, 'Water', { tex: 'water', shape: 'liquid', render: 'water', solid: false, hardness: 100, drops: 0 });
def(17, 'Coal Ore', { tex: 'coal_ore', hardness: 3, tool: 'pick', tier: 1, drops: 'coal' });
def(18, 'Iron Ore', { tex: 'iron_ore', hardness: 3, tool: 'pick', tier: 2, drops: 18 });
def(19, 'Gold Ore', { tex: 'gold_ore', hardness: 3, tool: 'pick', tier: 3, drops: 19 });
def(20, 'Sky Gem Ore', { tex: 'gem_ore', hardness: 4, tool: 'pick', tier: 3, drops: 'gem' });
def(21, 'Bedrock', { tex: 'bedrock', hardness: Infinity, drops: 0 });
def(22, 'Torch', { tex: 'torch', shape: 'torch', render: 'cutout', solid: false, hardness: 0, light: 14 });
def(23, 'Tall Grass', { tex: 'tall_grass', shape: 'cross', render: 'cutout', solid: false, hardness: 0, drops: 0, sway: true });
def(24, 'Poppy', { tex: 'flower_red', shape: 'cross', render: 'cutout', solid: false, hardness: 0, sway: true });
def(25, 'Buttercup', { tex: 'flower_yellow', shape: 'cross', render: 'cutout', solid: false, hardness: 0, sway: true });
def(26, 'Roof Tiles', { tex: 'roof_tiles', hardness: 1.5, tool: 'pick' });
def(27, 'Thatch', { tex: 'thatch', hardness: 0.5 });
def(28, 'Plaster', { tex: 'plaster', hardness: 1, tool: 'pick' });
def(29, 'Dark Timber', { tex: 'dark_timber', hardness: 2, tool: 'axe' });
def(30, 'Mossy Cobblestone', { tex: 'mossy_cobble', hardness: 2, tool: 'pick', tier: 1 });
def(31, 'Deepstone', { tex: 'deepstone', texScale: 2, hardness: 3, tool: 'pick', tier: 1 });
def(32, 'Workbench', { tex: { top: 'workbench_top', side: 'workbench_side', bottom: 'planks' }, hardness: 2.5, tool: 'axe' });
def(33, 'Forge', { tex: { top: 'cobble', side: 'forge_front', bottom: 'cobble' }, hardness: 3.5, tool: 'pick', tier: 1, light: 10 });
def(34, 'Chest', { tex: { top: 'chest_top', side: 'chest_side', bottom: 'planks' }, hardness: 2.5, tool: 'axe' });
def(35, 'Lava', { tex: 'lava', shape: 'liquid', render: 'water', solid: false, hardness: 100, drops: 0, light: 15 });
def(36, 'Ice', { tex: 'ice', render: 'cutout', hardness: 0.5, tool: 'pick', drops: 0 });
def(37, 'Ashstone', { tex: 'ashstone', texScale: 3, hardness: 4, tool: 'pick', tier: 2 });
def(38, 'Stone Brick Slab', { tex: 'stone_bricks', shape: 'slab', hardness: 2, tool: 'pick', tier: 1 });
def(39, 'Stone Brick Stairs', { tex: 'stone_bricks', shape: 'stairs', hardness: 2, tool: 'pick', tier: 1 });
def(40, 'Plank Slab', { tex: 'planks', shape: 'slab', hardness: 2, tool: 'axe' });
def(41, 'Plank Stairs', { tex: 'planks', shape: 'stairs', hardness: 2, tool: 'axe' });
def(42, 'Cobblestone Stairs', { tex: 'cobble', shape: 'stairs', hardness: 2, tool: 'pick', tier: 1 });
def(43, 'Pine Log', { tex: { top: 'log_top', side: 'pine_bark', bottom: 'log_top' }, hardness: 2, tool: 'axe' });
def(44, 'Pine Needles', { tex: 'pine_leaves', render: 'cutout', hardness: 0.2, drops: 0, sway: true });
def(45, 'Mud', { tex: 'mud', texScale: 2, hardness: 0.5, tool: 'shovel' });
def(46, 'Iron Block', { tex: 'iron_block', hardness: 5, tool: 'pick', tier: 2 });
def(47, 'Hay Bale', { tex: { top: 'hay_top', side: 'hay_side', bottom: 'hay_top' }, hardness: 0.5 });
def(48, 'Ivy', { tex: 'ivy', shape: 'vine', render: 'cutout', solid: false, hardness: 0.2, tool: 'axe', drops: 0, sway: true });

export const BLOCKS = B;
export const BLOCK_COUNT = B.length;

export const BLOCK = Object.fromEntries(
  B.map((b) => [b.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_'), b.id]),
);

export function faceTexture(block, face) {
  const t = block.tex;
  if (typeof t === 'string') return t;
  if (face === 'top') return t.top;
  if (face === 'bottom') return t.bottom;
  return t.side;
}
