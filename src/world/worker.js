// Module worker: runs 'generate' and 'mesh' jobs for the main-thread World (protocol in ARCHITECTURE.md).
import { generateChunk } from './generator.js';
import { meshChunk, setLayerNames } from './mesher.js';

const BUCKETS = ['opaque', 'cutout', 'water'];
const LAYERS_URL = `${import.meta.env.BASE_URL}tex/layers.json`;

// Texture layer order comes from the built textures; without them the mesher keeps its registry-order fallback.
const layersReady = fetch(LAYERS_URL)
  .then((r) => (r.ok ? r.json() : null))
  .then((list) => {
    if (Array.isArray(list)) setLayerNames(list.map((e) => (typeof e === 'string' ? e : e.name)));
  })
  .catch(() => {});

self.onmessage = async (event) => {
  await layersReady;
  const msg = event.data;
  if (msg.type === 'generate') {
    const cells = generateChunk(msg.seed, msg.cx, msg.cz);
    self.postMessage({ type: 'generated', id: msg.id, cx: msg.cx, cz: msg.cz, cells }, [cells.buffer]);
    return;
  }
  if (msg.type === 'mesh') {
    const out = meshChunk(msg.cx, msg.cz, msg.cells);
    const transfer = [];
    for (const name of BUCKETS) {
      const b = out[name];
      if (b) transfer.push(b.position.buffer, b.normal.buffer, b.uv.buffer, b.layer.buffer, b.shade.buffer, b.index.buffer);
    }
    self.postMessage({ type: 'meshed', id: msg.id, cx: msg.cx, cz: msg.cz, ...out }, transfer);
  }
};
