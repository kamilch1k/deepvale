// World layout shared by the main thread and the workers.
export const CHUNK = 16;
export const HEIGHT = 128;
export const SEA_LEVEL = 40;
export const CHUNK_VOLUME = CHUNK * CHUNK * HEIGHT;

// Block cells are Uint16: low 10 bits id, high 6 bits state (orientation etc.).
export const ID_MASK = 0x3ff;
export const STATE_SHIFT = 10;

export const index = (x, y, z) => x + z * CHUNK + y * CHUNK * CHUNK;
export const blockId = (raw) => raw & ID_MASK;
export const blockState = (raw) => raw >> STATE_SHIFT;
export const pack = (id, state = 0) => id | (state << STATE_SHIFT);
// Log state: axis 0 y / 1 x / 2 z, plus this bit on grown trees, whose logs show bark on every face.
export const LOG_BARK = 4;
export const LOG_AXIS_MASK = 3;

export const chunkKey = (cx, cz) => `${cx},${cz}`;
export const toChunk = (v) => Math.floor(v / CHUNK);
export const toLocal = (v) => ((v % CHUNK) + CHUNK) % CHUNK;

// Light levels 0..15 for both sky light and block light.
export const MAX_LIGHT = 15;

// Liquid surface vertices carry the liquid depth under them in the AO byte: 0..255 = 0..this many cells.
export const LIQUID_DEPTH_CELLS = 8;
