// Keyboard and pointer-locked mouse, read by systems as a per-frame snapshot.
// Edges (pressed, leftPressed, rightPressed) and deltas (mouse.dx/dy, wheel) last one frame:
// main.js calls endFrame() after every system has updated.

// Keys the game binds whose browser default (scrolling, find bar, quick find) would steal the press.
const BLOCK_DEFAULT = new Set(['Space', 'Tab', 'Slash', 'Quote', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
// Some browsers report one huge jump on the first move after a lock; drop moves larger than this.
const MAX_MOUSE_STEP = 400;

export class Input {
  constructor(game) {
    this.game = game;
    this.canvas = game.canvas;
    this.down = new Set();
    this.edges = new Set();
    this.mouse = { dx: 0, dy: 0, left: false, right: false, leftPressed: false, rightPressed: false };
    this.wheel = 0;
    this.locked = false;

    addEventListener('keydown', (e) => this.onKeyDown(e));
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('mousedown', (e) => this.onMouseDown(e));
    addEventListener('mouseup', (e) => this.onMouseUp(e));
    addEventListener('mousemove', (e) => this.onMouseMove(e));
    addEventListener('wheel', (e) => this.onWheel(e), { passive: true });
    addEventListener('blur', () => this.releaseAll());
    document.addEventListener('pointerlockchange', () => this.onLockChange());
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('click', () => {
      if (!this.game.ui?.isOpen()) this.lock();
    });
  }

  isDown(code) {
    return this.down.has(code);
  }

  pressed(code) {
    return this.edges.has(code);
  }

  lock() {
    if (this.locked) return;
    // Raw mouse input where supported; Chrome rejects a re-lock right after Esc, which is harmless.
    const tryLock = (opts) => Promise.resolve(this.canvas.requestPointerLock(opts));
    tryLock({ unadjustedMovement: true })
      .catch(() => tryLock())
      .catch(() => {});
  }

  endFrame() {
    this.edges.clear();
    this.mouse.dx = 0;
    this.mouse.dy = 0;
    this.mouse.leftPressed = false;
    this.mouse.rightPressed = false;
    this.wheel = 0;
  }

  onKeyDown(e) {
    if (this.locked && (BLOCK_DEFAULT.has(e.code) || e.ctrlKey)) e.preventDefault();
    if (e.repeat) return;
    this.down.add(e.code);
    this.edges.add(e.code);
  }

  onMouseDown(e) {
    if (!this.locked) return;
    if (e.button === 0) {
      this.mouse.left = true;
      this.mouse.leftPressed = true;
    } else if (e.button === 2) {
      this.mouse.right = true;
      this.mouse.rightPressed = true;
    }
  }

  onMouseUp(e) {
    if (e.button === 0) this.mouse.left = false;
    else if (e.button === 2) this.mouse.right = false;
  }

  onMouseMove(e) {
    if (!this.locked) return;
    if (Math.abs(e.movementX) > MAX_MOUSE_STEP || Math.abs(e.movementY) > MAX_MOUSE_STEP) return;
    this.mouse.dx += e.movementX;
    this.mouse.dy += e.movementY;
  }

  onWheel(e) {
    if (this.locked) this.wheel += Math.sign(e.deltaY);
  }

  onLockChange() {
    this.locked = document.pointerLockElement === this.canvas;
    if (!this.locked) this.releaseAll();
  }

  releaseAll() {
    this.down.clear();
    this.mouse.left = false;
    this.mouse.right = false;
  }
}
