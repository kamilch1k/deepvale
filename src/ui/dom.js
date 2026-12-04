// Small DOM helpers shared by every UI module.

export function el(tag, className, parent, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent?.appendChild(node);
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg(tag, attrs, parent) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent?.appendChild(node);
  return node;
}

export function button(label, parent, onClick, className = 'btn') {
  const b = el('button', className, parent, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

// Writes only when the value changed, so per-frame callers cost nothing while idle.
export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}
