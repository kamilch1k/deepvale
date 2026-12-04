// Recipe list beside the inventory: the recipes the current station allows, each ingredient
// with have/need counts, click to craft one, shift-click to craft as many as the pack can hold.
import { el, setText } from './dom.js';

const STATION_TITLES = { workbench: 'Workbench', forge: 'Forge' };
const HAND_TITLE = 'Hand Crafting';
const HAND_HINT = 'A workbench or forge unlocks more.';
const STATION_HINT = 'Click to craft · Shift-click for all you can.';

function stationTitle(station) {
  if (!station) return HAND_TITLE;
  return STATION_TITLES[station] ?? station[0].toUpperCase() + station.slice(1);
}

function iconImg(parent, className, src) {
  const img = el('img', className, parent);
  img.src = src;
  img.alt = '';
  img.draggable = false;
  return img;
}

export class CraftingList {
  constructor(game, parent) {
    this.game = game;
    this.root = el('div', 'panel craft-panel', parent);
    this.title = el('h2', 'panel-title', this.root);
    this.hint = el('div', 'panel-hint', this.root);
    this.list = el('div', 'recipe-list', this.root);
    this.rows = [];
    this.station = undefined;
  }

  show(station) {
    if (station !== this.station) {
      this.station = station;
      setText(this.title, stationTitle(station));
      setText(this.hint, STATION_TITLES[station] ? STATION_HINT : HAND_HINT);
      this.list.replaceChildren();
      const recipes = this.game.crafting.available(station).map(({ recipe }) => recipe);
      const makers = new Map();
      for (const r of recipes) makers.set(r.out, (makers.get(r.out) ?? 0) + 1);
      this.rows = recipes.map((recipe) => this.buildRow(recipe, makers.get(recipe.out) > 1));
    }
    this.refresh();
  }

  // `named` adds the first ingredient to the name, telling apart recipes for the same thing.
  buildRow(recipe, named) {
    const { items } = this.game;
    const root = el('div', 'recipe', this.list);
    const out = el('div', 'recipe-out', root);
    iconImg(out, 'recipe-icon', items.iconFor(recipe.out));
    if (recipe.count > 1) el('span', 'recipe-count num', out, String(recipe.count));
    const body = el('div', 'recipe-body', root);
    const from = named ? ` from ${items.itemName(recipe.inputs[0][0])}` : '';
    el('div', 'recipe-name', body, `${items.itemName(recipe.out)}${from}`);
    const needsRow = el('div', 'recipe-needs', body);
    const needs = recipe.inputs.map(([item, n]) => {
      const chip = el('span', 'need', needsRow);
      chip.title = items.itemName(item);
      iconImg(chip, 'need-icon', items.iconFor(item));
      return { item, n, chip, label: el('span', 'need-num num', chip) };
    });
    root.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.craft(recipe, e.shiftKey);
    });
    return { recipe, root, needs };
  }

  // Shift crafts every batch the ingredients pay for, but no more than the pack has room for.
  craft(recipe, all) {
    const { crafting, inventory, audio } = this.game;
    const affordable = crafting.times(recipe);
    if (affordable === 0) {
      audio?.play('click', { volume: 0.4, pitch: 0.7 });
      return;
    }
    const fits = Math.floor(inventory.room(recipe.out) / recipe.count);
    crafting.craft(recipe, all ? Math.max(1, Math.min(affordable, fits)) : 1);
  }

  // Updates counts and colours in place; called on show and whenever the inventory changes.
  refresh() {
    const inv = this.game.inventory;
    for (const row of this.rows) {
      for (const need of row.needs) {
        const have = inv.count(need.item);
        need.chip.classList.toggle('missing', have < need.n);
        setText(need.label, `${have}/${need.n}`);
      }
      row.root.classList.toggle('ready', this.game.crafting.times(row.recipe) > 0);
    }
  }
}
