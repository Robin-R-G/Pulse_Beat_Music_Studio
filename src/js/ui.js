// Small DOM helpers shared by every view. Text always goes through text nodes, never innerHTML.

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter(c => c != null && c !== false && c !== ''));
  return el;
}

// A leading ~ marks an outline icon; the rest are filled.
const PATHS = {
  play: 'M7 4.5v15l12-7.5z', pause: 'M7 5h3.5v14H7zM13.500 5H17v14h-3.500z', stop: 'M6 6h12v12H6z',
  start: 'M6 5h2.500v14H6zM19 5v14L9.500 12z', rec: 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14z',
  loop: '~M17 3l3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1',
  metro: '~M9 3h6l4 18H5zM12 15l5-9M7 15h10', undo: '~M8 5L4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3', redo: '~M16 5l4 4-4 4M20 9H10a6 6 0 0 0 0 12h3',
  split: '~M12 3v18M8 8l-4 4 4 4M16 8l4 4-4 4', copy: '~M9 9h11v11H9zM5 15H4V4h11v1', trash: '~M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  plus: '~M12 5v14M5 12h14', minus: '~M5 12h14', back: '~M15 5l-7 7 7 7', mic: '~M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4',
  synth: '~M4 5h16v14H4zM9.300 12v7M14.700 12v7M8 5v7h3V5M13 5v7h3V5', drums: '~M4 9c0-3 16-3 16 0v7c0 3-16 3-16 0zM4 9c0 3 16 3 16 0M6 2l5 5M18 2l-5 5',
  sampler: '~M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z', import: '~M12 4v11M7 10l5 5 5-5M5 20h14',
  gear: '~M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4', edit: '~M4 20l1-4L16 5l3 3L8 19z', close: '~M6 6l12 12M18 6L6 18',
  mixer: '~M6 4v8M6 16v4M12 4v3M12 11v9M18 4v9M18 17v3M4 14h4M10 9h4M16 15h4', fx: '~M4 12h3l3-7 4 14 3-7h3',
  master: '~M3 12h2M7 8v8M11 4v16M15 7v10M19 10v4', sounds: '~M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  notes: '~M4 6h8M9 12h10M6 18h7', lyrics: '~M5 5h14M5 10h14M5 15h9M5 20h5', help: '~M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2M12 18v.1',
  audio: '~M3 12h2M7 8v8M11 4v16M15 7v10M19 10v4', left: '~M14 6l-6 6 6 6', right: '~M10 6l6 6-6 6',
  grip: 'M8 5h2.500v2.500H8zM13.500 5H16v2.500h-2.500zM8 10.800h2.500v2.500H8zM13.500 10.800H16v2.500h-2.500zM8 16.500h2.500V19H8zM13.500 16.500H16V19h-2.500z',
  perform: '~M9 18V6l10-2v4M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM13 17c1.500-4 3-4 4 0s2.500 4 4 0',
  menu: '~M4 7h16M4 12h16M4 17h16', check: '~M5 12l5 5L19 7', print: '~M7 8V4h10v4M7 17H4V8h16v9h-3M7 14h10v6H7z',
  convert: '~M4 8h13l-3-3M20 16H7l3 3', auto: '~M5 19L16 8M14 4l.8 2.200L17 7l-2.200.8L14 10l-.8-2.200L11 7l2.200-.8zM19 12l.6 1.400L21 14l-1.400.6L19 16l-.6-1.400L17 14l1.400-.6z',
};

export function icon(name, size = 18) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  const line = PATHS[name][0] === '~';
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', line ? PATHS[name].slice(1) : PATHS[name]);
  const look = line
    ? { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
    : { fill: 'currentColor' };
  for (const [k, v] of Object.entries(look)) p.setAttribute(k, v);
  svg.append(p);
  return svg;
}

/** The logo: a P whose stem is a beat and whose bowl is a drum. The dot is its own shape so it can beat. Same drawing as src/icon.svg. */
export function mark() {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  const add = (tag, at) => { const e = document.createElementNS(ns, tag); for (const k in at) e.setAttribute(k, at[k]); svg.append(e); };
  for (const [k, v] of [['viewBox', '0 0 32 32'], ['class', 'mark'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
  add('rect', { width: 32, height: 32, rx: 8 });
  add('path', { d: 'M10 13.5V25.5' });
  add('circle', { cx: 16.5, cy: 13.5, r: 6.5 });
  add('circle', { cx: 16.5, cy: 13.5, r: 2.2, class: 'dot' });
  return svg;
}

export const iconBtn = (name, title, onclick, cls = '') =>
  h('button', { class: `icon-btn ${cls}`, title, 'aria-label': title, onclick }, icon(name));

export const select = (options, value, onchange, title) =>
  h('select', { title, 'aria-label': title, onchange: e => onchange(e.target.value) },
    options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) }, String(label))));

/** Labelled slider. Double-click resets it to `def`. */
export function slider({ label, min, max, step, value, def, fmt = String, oninput, onchange }) {
  const out = h('output', {}, fmt(value));
  const input = h('input', {
    type: 'range', min, max, step, 'aria-label': label,
    oninput: () => { out.textContent = fmt(+input.value); oninput(+input.value); },
    onchange: () => onchange?.(),
    ondblclick: () => {
      if (def == null) return;
      input.value = def;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('change'));
    },
  });
  input.value = value;
  return h('label', { class: 'slider' }, h('span', {}, label), out, input);
}

/** Pan knob: drag up or down, arrow keys, double-click to centre. */
export function knob({ label, value, fmt, oninput, onchange }) {
  let v = value;
  const el = h('div', { class: 'knob', role: 'slider', tabIndex: 0, 'aria-label': label, 'aria-valuemin': -1, 'aria-valuemax': 1 }, h('i'));
  const show = () => {
    el.style.setProperty('--a', `${v * 135}deg`);
    el.title = `${label}: ${fmt(v)}`;
    el.setAttribute('aria-valuenow', v);
    el.setAttribute('aria-valuetext', fmt(v));
  };
  const set = n => { v = Math.max(-1, Math.min(1, Math.round(n * 100) / 100)); show(); oninput(v); };
  el.addEventListener('pointerdown', e => { const v0 = v; drag(e, (dx, dy) => set(v0 + (dx - dy) / 90), moved => moved && onchange()); });
  el.addEventListener('dblclick', () => { set(0); onchange(); });
  el.addEventListener('keydown', e => {
    const d = { ArrowUp: .05, ArrowRight: .05, ArrowDown: -.05, ArrowLeft: -.05 }[e.key];
    if (!d) return;
    e.preventDefault();
    set(v + d);
    onchange();
  });
  show();
  return el;
}

export const check = (label, checked, onchange) =>
  h('label', { class: 'check' }, h('input', { type: 'checkbox', checked, onchange: e => onchange(e.target.checked) }), label);
export const card = (title, on, ...kids) => h('section', { class: `card${on ? ' on' : ''}` }, h('h3', {}, title), kids);
export const meter = (id, cls = '') => h('div', { class: `meter ${cls}`, data: { meter: id } }, h('i'));

export { fmtDb, fmtPct, fmtPan } from './format.js';

export function toast(message, type = 'info') {
  const el = h('div', { class: `toast ${type}`, role: type === 'error' ? 'alert' : 'status' }, message);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), type === 'error' ? 7000 : 2800);
}

/** Opens a dialog. `onConfirm` may return false to keep it open. */
export function dialog({ title, body, confirm = 'OK', cancel, danger = false, wide = false, onConfirm, onCancel }) {
  const form = h('form', {},
    h('h2', {}, title), h('div', { class: 'dialog-body' }, body),
    h('footer', {},
      h('button', { type: 'button', class: 'btn', onclick: () => { dlg.close(); onCancel?.(); } }, cancel ?? (onConfirm ? 'Cancel' : 'Close')),
      onConfirm && h('button', { type: 'submit', class: `btn ${danger ? 'danger' : 'primary'}` }, confirm)));
  const dlg = h('dialog', { class: wide ? 'wide' : '', onclose: () => dlg.remove(), onclick: e => { if (e.target === dlg) dlg.close(); } }, form);
  let sending = false; // a second press while the first is still working must not repeat it
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (sending) return;
    sending = true;
    try { if (await onConfirm?.() !== false) dlg.close(); } finally { sending = false; }
  });
  document.body.append(dlg);
  dlg.showModal();
  dlg.querySelector('input[type=text]')?.select();
  return dlg;
}

export function askText(title, value, confirm, onConfirm) {
  const input = h('input', { type: 'text', maxLength: 60, 'aria-label': title, autocomplete: 'off', value });
  dialog({ title, body: input, confirm, onConfirm: () => onConfirm(input.value.trim() || value) });
}

const AUDIO = 'audio/*,.wav,.mp3,.ogg,.opus,.flac,.m4a,.aac';
/** For places that take audio as well as MIDI files. */
export const MUSIC_FILES = `${AUDIO},.mid,.midi`;

export function pickFiles(multiple, done, accept = AUDIO) {
  const input = h('input', { type: 'file', accept, multiple, onchange: () => { if (input.files.length) done([...input.files]); } });
  input.click();
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: name.replace(/[\\/:*?"<>|]/g, '_') }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Follows a pointer until release. `move(dx, dy, event)` starts after a 3px threshold. */
export function drag(e, move, up) {
  const el = e.currentTarget;
  el.setPointerCapture(e.pointerId);
  const x0 = e.clientX, y0 = e.clientY;
  let moved = false;
  const ctl = new AbortController();
  const on = (type, fn) => el.addEventListener(type, fn, { signal: ctl.signal });
  const end = () => { ctl.abort(); up?.(moved); };
  on('pointermove', ev => {
    const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!moved && Math.hypot(dx, dy) < 3) return;
    moved = true;
    move(dx, dy, ev);
  });
  on('pointerup', end);
  on('pointercancel', end);
}
