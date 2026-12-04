// Pure stack moves for the inventory screen. A stack is {item, count, durability?} or null;
// `limitOf(item)` gives the largest stack. Every function edits `slots` in place and returns
// what the mouse cursor holds afterwards (or the leftover).

const stacksWith = (a, b, limitOf) => a.item === b.item && limitOf(a.item) > 1
  && a.durability === undefined && b.durability === undefined;

const split = (stack, count) => ({ ...stack, count });

// Left click: pick up, put down, merge into a matching stack, or swap.
export function clickSlot(slots, i, cursor, limitOf) {
  const here = slots[i];
  if (!cursor) {
    slots[i] = null;
    return here;
  }
  if (!here) {
    slots[i] = cursor;
    return null;
  }
  if (stacksWith(here, cursor, limitOf)) {
    const moved = Math.min(cursor.count, limitOf(here.item) - here.count);
    here.count += moved;
    return cursor.count > moved ? split(cursor, cursor.count - moved) : null;
  }
  slots[i] = cursor;
  return here;
}

// Right click: with an empty hand take the larger half; holding a stack, drop one item in.
export function rightClickSlot(slots, i, cursor, limitOf) {
  const here = slots[i];
  if (!cursor) {
    if (!here) return null;
    const take = Math.ceil(here.count / 2);
    slots[i] = here.count > take ? split(here, here.count - take) : null;
    return split(here, take);
  }
  if (!here) {
    slots[i] = split(cursor, 1);
  } else if (stacksWith(here, cursor, limitOf) && here.count < limitOf(here.item)) {
    here.count++;
  } else {
    return cursor;
  }
  return cursor.count > 1 ? split(cursor, cursor.count - 1) : null;
}

// Puts a stack into slots [from, to): first topping up matching stacks, then the first empty slot.
// Returns what did not fit, or null.
export function stow(slots, stack, from, to, limitOf) {
  let rest = stack.count;
  for (let i = from; i < to && rest > 0; i++) {
    const s = slots[i];
    if (!s || !stacksWith(s, stack, limitOf)) continue;
    const moved = Math.min(rest, limitOf(s.item) - s.count);
    s.count += moved;
    rest -= moved;
  }
  for (let i = from; i < to && rest > 0; i++) {
    if (slots[i]) continue;
    const moved = Math.min(rest, limitOf(stack.item));
    slots[i] = split(stack, moved);
    rest -= moved;
  }
  return rest > 0 ? split(stack, rest) : null;
}

// Shift click: the hotbar (the first `hotbarSize` slots) sends to storage and storage sends to the hotbar.
export function shiftClickSlot(slots, i, hotbarSize, limitOf) {
  const here = slots[i];
  if (!here) return;
  slots[i] = i < hotbarSize
    ? stow(slots, here, hotbarSize, slots.length, limitOf)
    : stow(slots, here, 0, hotbarSize, limitOf);
}
