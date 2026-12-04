// One item slot as DOM (icon, count, durability bar), shared by the hotbar and the inventory screen.
// Rendering compares against the last drawn stack and skips no-ops.
import { el } from './dom.js';

// Durability bar hue runs from red (worn out) to green (new).
const WORN_HUE = 0;
const NEW_HUE = 110;

function durabilityFraction(game, stack) {
  if (stack.durability === undefined) return null;
  const max = game.items.itemDef(stack.item).durability;
  if (stack.durability >= max) return null;
  return Math.max(0, stack.durability / max);
}

export function createSlot(parent, className = '') {
  const root = el('div', `slot ${className}`, parent);
  const icon = el('img', 'slot-icon', root);
  icon.alt = '';
  icon.draggable = false;
  const count = el('span', 'slot-count num', root);
  const dur = el('div', 'slot-dur', root);
  const durFill = el('div', 'slot-dur-fill', dur);
  return { root, icon, count, dur, durFill, item: undefined, n: -1, wear: undefined };
}

export function renderSlot(view, stack, game) {
  const item = stack?.item ?? null;
  const n = stack?.count ?? 0;
  const wear = stack ? durabilityFraction(game, stack) : null;
  if (item !== view.item) {
    view.item = item;
    view.root.classList.toggle('empty', item === null);
    if (item === null) view.icon.removeAttribute('src');
    else view.icon.src = game.items.iconFor(item);
  }
  if (n !== view.n) {
    view.n = n;
    view.count.textContent = n > 1 ? String(n) : '';
  }
  if (wear !== view.wear) {
    view.wear = wear;
    view.dur.style.display = wear === null ? 'none' : '';
    if (wear !== null) {
      view.durFill.style.width = `${Math.round(wear * 100)}%`;
      view.durFill.style.background = `hsl(${WORN_HUE + (NEW_HUE - WORN_HUE) * wear}, 70%, 45%)`;
    }
  }
}
