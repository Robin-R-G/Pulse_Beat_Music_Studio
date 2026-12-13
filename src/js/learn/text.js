// Turns the markup of the content files into elements: [[control]] and {{term}} or {{term|text}}.

import { h } from '../ui.js';
import { GLOSSARY } from '../content/glossary.js';

const MARKS = /\[\[(.+?)\]\]|\{\{(.+?)\}\}/g;

/** Text with controls and glossary words made visible. Returns a list of nodes for h(). */
export function rich(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(MARKS)) {
    out.push(text.slice(at, m.index));
    out.push(m[1] ? h('b', { class: 'ui' }, m[1]) : term(...m[2].split('|')));
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
}

/** The same text without markup, for search and plain places. */
export const plain = text => text.replace(MARKS, (_, control, word) => control ?? word.split('|').pop());

/** A word that explains itself when pointed at, focused or pressed. */
export function term(id, text = id) {
  const [name, meaning] = GLOSSARY[id];
  const el = h('button', { type: 'button', class: 'term', 'aria-expanded': 'false' }, text);
  const show = () => { bubble(el, h('p', {}, h('b', {}, `${name}. `), meaning)); el.setAttribute('aria-expanded', 'true'); };
  const hide = () => { if (open?.anchor === el) closeBubble(); el.setAttribute('aria-expanded', 'false'); };
  el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') show(); });
  el.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && document.activeElement !== el) hide(); });
  el.addEventListener('focus', show);
  el.addEventListener('blur', hide);
  el.addEventListener('click', show);
  return el;
}

let open = null;

/** A small note beside an element. Only one is open at a time. */
export function bubble(anchor, ...kids) {
  closeBubble();
  const el = h('div', { class: 'bubble', role: 'status', popover: 'manual' }, kids);
  // Inside an open dialog the rest of the page is out of reach, so the note has to live there too.
  (anchor.closest('dialog') ?? document.body).append(el);
  el.showPopover?.();
  const a = anchor.getBoundingClientRect(), b = el.getBoundingClientRect();
  const left = Math.max(8, Math.min(innerWidth - b.width - 8, a.left + a.width / 2 - b.width / 2));
  const below = a.bottom + b.height + 10 < innerHeight;
  el.style.left = `${left}px`;
  el.style.top = `${below ? a.bottom + 8 : Math.max(8, a.top - b.height - 8)}px`;
  open = { el, anchor };
  return el;
}
export function closeBubble() { open?.el.remove(); open = null; }
addEventListener('keydown', e => { if (e.key === 'Escape') closeBubble(); });
addEventListener('scroll', e => { if (open && !open.el.contains(e.target)) closeBubble(); }, true);
