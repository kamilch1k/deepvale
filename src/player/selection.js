// The targeted block's thin dark outline and the crack overlay on the block being mined.
// Both follow the cell's real shape (slab half, stairs, torch, plant); geometry is rebuilt only when
// the target cell or its state changes.
import * as THREE from 'three';
import { shapeBoxes } from './blockShapes.js';
import { createCrackTextures, CRACK_STAGES } from './cracks.js';

// Pushed just off the faces so lines and decals never z-fight the block.
const OUTLINE_INSET = 0.004;
const CRACK_INSET = 0.002;
const OUTLINE_COLOR = 0x0b0b0b;
const OUTLINE_OPACITY = 0.5;
// Stairs are the most boxes a shape has.
const MAX_BOXES = 2;
const EDGE_VERTS = 24;

// Writes the 12 edges of each box into `out`; returns the vertex count.
function writeEdges(out, boxes, grow) {
  let k = 0;
  const put = (x, y, z) => {
    out[k++] = x;
    out[k++] = y;
    out[k++] = z;
  };
  for (const b of boxes) {
    const x = [b[0] - grow, b[3] + grow];
    const y = [b[1] - grow, b[4] + grow];
    const z = [b[2] - grow, b[5] + grow];
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        put(x[0], y[i], z[j]);
        put(x[1], y[i], z[j]);
        put(x[i], y[0], z[j]);
        put(x[i], y[1], z[j]);
        put(x[i], y[j], z[0]);
        put(x[i], y[j], z[1]);
      }
    }
  }
  return k / 3;
}

export class BlockHighlight {
  constructor(scene) {
    this.cell = { x: 0, y: 0, z: 0, raw: -1 };
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_BOXES * EDGE_VERTS * 3), 3));
    this.outline = new THREE.LineSegments(lineGeometry, new THREE.LineBasicMaterial({
      color: OUTLINE_COLOR,
      transparent: true,
      opacity: OUTLINE_OPACITY,
      depthWrite: false,
    }));
    this.outline.visible = false;
    this.outline.frustumCulled = false;

    this.crackTextures = createCrackTextures();
    this.crackMaterial = new THREE.MeshBasicMaterial({
      map: this.crackTextures[0],
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
    });
    const unit = new THREE.BoxGeometry(1, 1, 1);
    this.cracks = Array.from({ length: MAX_BOXES }, () => {
      const mesh = new THREE.Mesh(unit, this.crackMaterial);
      mesh.visible = false;
      mesh.renderOrder = 1;
      return mesh;
    });
    this.group = new THREE.Group();
    this.group.name = 'block-highlight';
    this.group.add(this.outline, ...this.cracks);
    scene.add(this.group);
  }

  // target: raycast hit or null; progress 0..1 of the block being mined.
  update(target, progress) {
    if (!target) {
      this.outline.visible = false;
      this.showCracks(0);
      return;
    }
    const c = this.cell;
    if (c.x !== target.x || c.y !== target.y || c.z !== target.z || c.raw !== target.raw) this.rebuild(target);
    this.outline.visible = true;
    this.showCracks(progress);
  }

  rebuild(target) {
    Object.assign(this.cell, { x: target.x, y: target.y, z: target.z, raw: target.raw });
    const boxes = shapeBoxes(target.raw);
    this.group.position.set(target.x, target.y, target.z);
    const geometry = this.outline.geometry;
    geometry.setDrawRange(0, writeEdges(geometry.attributes.position.array, boxes, OUTLINE_INSET));
    geometry.attributes.position.needsUpdate = true;
    this.cracks.forEach((mesh, i) => {
      const b = boxes[i];
      mesh.userData.used = !!b;
      if (!b) return;
      mesh.position.set((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
      mesh.scale.set(b[3] - b[0] + CRACK_INSET * 2, b[4] - b[1] + CRACK_INSET * 2, b[5] - b[2] + CRACK_INSET * 2);
    });
  }

  showCracks(progress) {
    const stage = Math.min(CRACK_STAGES - 1, Math.floor(progress * CRACK_STAGES));
    const visible = progress > 0;
    if (visible) this.crackMaterial.map = this.crackTextures[stage];
    for (const mesh of this.cracks) mesh.visible = visible && mesh.userData.used;
  }
}
