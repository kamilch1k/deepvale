// Item icons, 64x64, cached. Blocks are isometric cubes (slabs, stairs) built from the real albedo
// layers in public/tex; plants, torches and ivy are their sprite; other items are painted (iconTools, iconGoods).
import { BLOCKS, faceTexture } from '../blocks/registry.js';
import { ICON_SIZE, workCanvas, finish, makeCanvas } from './iconKit.js';
import { paintTool } from './iconTools.js';
import { paintGood } from './iconGoods.js';

export { ICON_SIZE };

const TEX_DIR = `${import.meta.env?.BASE_URL ?? '/'}tex/`;
const FACE_RES = 64;
// Cube edge in icon pixels: the cube spans 2 * EDGE tall.
const EDGE = 28;
const ISO_X = Math.cos(Math.PI / 6) * EDGE;
const ISO_Y = 0.5 * EDGE;
const CENTRE = ICON_SIZE / 2;
// Light from above and the viewer's left.
const SHADE = { top: 1, left: 0.8, right: 0.6, inner: 0.42 };
// Side faces darken toward the ground like contact shadow.
const SIDE_AO = 0.25;
// Each face is drawn this much (in face units) larger so neighbouring faces leave no hairline seam.
const SEAM = 0.012;
const EDGE_LIGHT = 'rgba(255, 255, 255, 0.28)';
const SPRITE_FILL = 0.92;
const ALPHA_EDGE = 8;

const SHAPE_BOXES = {
  cube: [[0, 0, 0, 1, 1, 1]],
  slab: [[0, 0, 0, 1, 0.5, 1]],
  stairs: [[0, 0, 0, 1, 0.5, 1], [0, 0.5, 0, 0.5, 1, 1]],
};

const images = new Map();
const canvases = new Map();
const urls = new Map();
const faces = new Map();

// Loads the albedo image of every block face once; icons are drawn from these on demand.
export async function loadIconSources(layers) {
  const files = new Map(layers.map((entry) => [entry.name, entry.albedo]));
  const names = new Set();
  for (const b of BLOCKS) {
    if (!b.tex) continue;
    for (const face of ['top', 'side', 'bottom']) names.add(faceTexture(b, face));
  }
  await Promise.all([...names].map(async (name) => {
    const img = new Image();
    img.src = TEX_DIR + files.get(name);
    await img.decode();
    images.set(name, img);
  }));
}

function sourceImage(name) {
  const img = images.get(name);
  if (!img) throw new Error(`icons: texture "${name}" not loaded (await items.load() first)`);
  return img;
}

// One block's worth of a texture (1 / texScale of the image), shaded for the face it is drawn on.
function shadedFace(name, scale, shade, ao) {
  const key = `${name}|${scale}|${shade}|${ao}`;
  let c = faces.get(key);
  if (c) return c;
  const img = sourceImage(name);
  c = makeCanvas(FACE_RES);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, img.width / scale, img.height / scale, 0, 0, FACE_RES, FACE_RES);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = `rgba(0, 0, 0, ${1 - shade})`;
  ctx.fillRect(0, 0, FACE_RES, FACE_RES);
  if (ao) {
    const g = ctx.createLinearGradient(0, 0, 0, FACE_RES);
    g.addColorStop(0, 'rgba(0, 0, 0, 0)');
    g.addColorStop(1, `rgba(0, 0, 0, ${SIDE_AO})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, FACE_RES, FACE_RES);
  }
  faces.set(key, c);
  return c;
}

const project = (x, y, z) => [CENTRE + (x - z) * ISO_X, CENTRE + (x + z - 1) * ISO_Y - (y - 0.5) * EDGE];

// Maps texture region [u0,u1]x[v0,v1] (0..1) of `face` onto the parallelogram origin + s*U + t*V.
function drawFace(ctx, face, origin, uEnd, vEnd, [u0, u1, v0, v1]) {
  const ux = uEnd[0] - origin[0];
  const uy = uEnd[1] - origin[1];
  const vx = vEnd[0] - origin[0];
  const vy = vEnd[1] - origin[1];
  ctx.save();
  ctx.transform(ux, uy, vx, vy, origin[0], origin[1]);
  ctx.drawImage(face, u0 * FACE_RES, v0 * FACE_RES, (u1 - u0) * FACE_RES, (v1 - v0) * FACE_RES,
    -SEAM, -SEAM, 1 + SEAM * 2, 1 + SEAM * 2);
  ctx.restore();
}

function faceSource(block, face, shade, ao) {
  const scale = face === 'side' ? block.sideTexScale ?? block.texScale : block.texScale;
  return shadedFace(faceTexture(block, face), scale, shade, ao);
}

// The far faces seen through a cutout cube (leaves, glass).
function drawInnerFaces(ctx, block) {
  const side = faceSource(block, 'side', SHADE.inner, false);
  const bottom = faceSource(block, 'bottom', SHADE.inner, false);
  drawFace(ctx, bottom, project(0, 0, 0), project(1, 0, 0), project(0, 0, 1), [0, 1, 0, 1]);
  drawFace(ctx, side, project(0, 1, 1), project(0, 1, 0), project(0, 0, 1), [0, 1, 0, 1]);
  drawFace(ctx, side, project(0, 1, 0), project(1, 1, 0), project(0, 0, 0), [0, 1, 0, 1]);
}

function drawBox(ctx, block, [x0, y0, z0, x1, y1, z1]) {
  const top = faceSource(block, 'top', SHADE.top, false);
  const left = faceSource(block, 'side', SHADE.left, true);
  const right = faceSource(block, 'side', SHADE.right, true);
  drawFace(ctx, top, project(x0, y1, z0), project(x1, y1, z0), project(x0, y1, z1), [x0, x1, z0, z1]);
  drawFace(ctx, left, project(x0, y1, z1), project(x1, y1, z1), project(x0, y0, z1), [x0, x1, 1 - y1, 1 - y0]);
  drawFace(ctx, right, project(x1, y1, z1), project(x1, y1, z0), project(x1, y0, z1), [1 - z1, 1 - z0, 1 - y1, 1 - y0]);
  ctx.strokeStyle = EDGE_LIGHT;
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.moveTo(...project(x0, y1, z1));
  ctx.lineTo(...project(x1, y1, z1));
  ctx.lineTo(...project(x1, y1, z0));
  ctx.stroke();
}

// Bounding box of the opaque pixels of an image, so a plant sprite fills its icon.
function alphaBounds(img) {
  const c = makeCanvas(img.width);
  c.height = img.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const { data, width, height } = ctx.getImageData(0, 0, img.width, img.height);
  let x0 = width;
  let y0 = height;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < ALPHA_EDGE) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + 1);
      y1 = Math.max(y1, y + 1);
    }
  }
  return [x0, y0, x1 - x0, y1 - y0];
}

function drawSprite(ctx, block) {
  const img = sourceImage(faceTexture(block, 'side'));
  const [sx, sy, sw, sh] = alphaBounds(img);
  const fit = (ICON_SIZE * SPRITE_FILL) / Math.max(sw, sh);
  const w = sw * fit;
  const h = sh * fit;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, CENTRE - w / 2, CENTRE - h / 2, w, h);
}

function paintBlock(ctx, block) {
  const boxes = SHAPE_BOXES[block.shape];
  if (!boxes) {
    drawSprite(ctx, block);
    return;
  }
  if (block.render === 'cutout') drawInnerFaces(ctx, block);
  for (const box of boxes) drawBox(ctx, block, box);
}

function seedOf(id) {
  let h = 0x811c9dc5;
  for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  return h >>> 0;
}

// The icon as a 64x64 canvas (shared: draw from it, do not paint on it).
export function iconCanvas(item) {
  let canvas = canvases.get(item);
  if (canvas) return canvas;
  const work = workCanvas();
  if (typeof item === 'number') paintBlock(work.ctx, BLOCKS[item]);
  else if (!paintTool(work.ctx, item, seedOf(item)) && !paintGood(work.ctx, item, seedOf(item))) {
    throw new Error(`icons: no painter for "${item}"`);
  }
  canvas = finish(work.canvas);
  canvases.set(item, canvas);
  return canvas;
}

// The icon as a PNG data URL, for <img> and CSS backgrounds.
export function iconFor(item) {
  let url = urls.get(item);
  if (!url) {
    url = iconCanvas(item).toDataURL('image/png');
    urls.set(item, url);
  }
  return url;
}
