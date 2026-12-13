// Effects rack: an ordered, editable chain per track, with presets.

import { h, icon, iconBtn, slider, select, dialog, askText, toast, drag, fmtDb } from '../ui.js';
import { EFFECTS, GROUPS, makeEffect, eqCurve } from '../effects.js';
import { FX_PRESETS, fxPreset, buildChain, fxLabel } from '../presets.js';
import { noteName } from '../music.js';
import { putSetting } from '../storage.js';

const GROUP_ORDER = [...new Set(Object.values(FX_PRESETS).map(([g]) => g))];

export function effectsPanel(s) {
  const t = s.track;
  if (!t) return h('div', { class: 'empty' }, h('p', {}, 'Select a track to shape its sound.'));
  const { fx } = t;
  const touched = () => {
    if (fx.preset === 'custom') return;
    fx.name = fx.preset === 'clean' ? '' : `${fxLabel(fx)} (edited)`;
    fx.preset = 'custom';
  };
  const commit = () => { touched(); s.commit({ restart: false }); };
  const move = (from, to) => {
    if (to < 0 || to >= fx.chain.length || from === to) return;
    fx.chain.splice(to, 0, ...fx.chain.splice(from, 1));
    commit();
    s.panelEl.querySelector(`[data-fx="${fx.chain[to].id}"] .fx-grip`)?.focus();
  };
  const list = h('div', { class: 'rack' }, fx.chain.map((f, i) => effectCard(s, t, f, i, { touched, commit, move })),
    h('button', { class: 'fx-add', onclick: () => addDialog(s, t, commit) }, icon('plus', 22), fx.chain.length ? 'Add effect' : 'Add your first effect'));
  // Keep the place in the rack while the panel is rebuilt.
  const old = s.panelEl.querySelector('.rack');
  if (old) {
    const left = old.scrollLeft, tops = new Map([...old.querySelectorAll('.fx-card')].map(c => [c.dataset.fx, c.querySelector('.fx-controls').scrollTop]));
    queueMicrotask(() => { list.scrollLeft = left; for (const c of list.querySelectorAll('.fx-card')) c.querySelector('.fx-controls').scrollTop = tops.get(c.dataset.fx) ?? 0; });
  }
  return h('div', { class: 'fx rack-view' },
    h('div', { class: 'panel-bar' },
      h('strong', { style: `color:${t.color}` }, t.name),
      h('label', {}, 'Preset ', presetSelect(s, t)),
      h('button', { class: 'btn sm', disabled: !fx.chain.length, onclick: () => savePreset(s, t) }, 'Save as preset'),
      s.userPresets.some(p => p.id === fx.preset) && h('button', { class: 'btn sm', onclick: () => deletePreset(s, fx) }, 'Delete preset'),
      h('span', { class: 'hint' }, 'Presets are starting points. Sound flows left to right; drag an effect to move it.')),
    list);
}

function presetSelect(s, t) {
  const { fx } = t, option = (id, name) => h('option', { value: id, selected: id === fx.preset }, name);
  return h('select', {
    'aria-label': 'Effect preset',
    onchange: e => {
      const mine = s.userPresets.find(p => p.id === e.target.value);
      t.fx = mine ? { preset: mine.id, name: mine.name, chain: buildChain(mine.chain) } : fxPreset(e.target.value);
      s.commit({ restart: false });
    },
  },
  fx.preset === 'custom' && h('option', { value: 'custom', selected: true, disabled: true }, fx.name || 'Custom'),
  s.userPresets.length > 0 && h('optgroup', { label: 'My presets' }, s.userPresets.map(p => option(p.id, p.name))),
  GROUP_ORDER.map(g => h('optgroup', { label: g }, Object.entries(FX_PRESETS).filter(([, p]) => p[0] === g).map(([id, p]) => option(id, p[1])))));
}

async function storePresets(s, list) {
  try { await putSetting('fxPresets', list); s.userPresets = list; return true; }
  catch (err) { toast(`The preset could not be saved: ${err.message}`, 'error'); return false; }
}

function savePreset(s, t) {
  askText('Save effects as a preset', t.fx.name.replace(/ \(edited\)$/, '') || `${t.name} sound`, 'Save', async name => {
    const same = s.userPresets.find(p => p.name === name), id = same?.id ?? `my-${crypto.randomUUID()}`;
    const entry = { id, name, chain: t.fx.chain.map(f => [f.type, { ...f.p }, f.on]) };
    if (!await storePresets(s, [...s.userPresets.filter(p => p.id !== id), entry].sort((a, b) => a.name.localeCompare(b.name)))) return;
    Object.assign(t.fx, { preset: id, name });
    s.commit({ restart: false });
    toast(`${name} saved to My presets`, 'good');
  });
}

function deletePreset(s, fx) {
  dialog({
    title: 'Delete preset?', body: h('p', {}, `"${fx.name}" will be removed from My presets. Tracks that use it keep their sound.`), confirm: 'Delete', danger: true,
    onConfirm: async () => { if (await storePresets(s, s.userPresets.filter(p => p.id !== fx.preset))) { fx.preset = 'custom'; s.commit({ restart: false }); } },
  });
}

function addDialog(s, t, commit) {
  const list = h('div', { class: 'fx-pick' }), search = h('input', { type: 'search', placeholder: 'Search effects', 'aria-label': 'Search effects', oninput: () => fill() });
  const fill = () => {
    const q = search.value.toLowerCase();
    const groups = GROUPS.map(g => [g, Object.entries(EFFECTS).filter(([, e]) => e.group === g && `${e.name} ${e.about} ${g}`.toLowerCase().includes(q))]).filter(([, e]) => e.length);
    list.replaceChildren(...groups.flatMap(([g, entries]) => [h('h3', {}, g), h('div', {}, entries.map(([type, e]) =>
      h('button', {
        type: 'button', onclick: () => {
          dlg.close();
          t.fx.chain.push(makeEffect(type));
          commit();
          queueMicrotask(() => { const rack = s.panelEl.querySelector('.rack'); if (rack) rack.scrollLeft = rack.scrollWidth; });
        },
      }, h('b', {}, e.name), h('small', {}, e.about))))]));
    if (!groups.length) list.append(h('p', { class: 'hint' }, 'No effect matches that search.'));
  };
  fill();
  const dlg = dialog({ title: `Add an effect to ${t.name}`, body: h('div', { class: 'stack' }, search, list), wide: true });
  search.focus();
}

function effectCard(s, t, f, i, { touched, commit, move }) {
  const e = EFFECTS[f.type];
  let eq;
  const changed = () => { touched(); s.mix(); eq?.draw(); };
  const controls = Object.entries(e.params).map(([key, d]) => d.options
    ? h('label', { class: 'pick' }, d.label, select(d.options, f.p[key], v => { f.p[key] = v; commit(); }, `${e.name} ${d.label}`))
    : key === 'ms' && f.p.time !== 'free' ? null
      : h('div', { data: { param: key } }, slider({ label: d.label, min: d.min, max: d.max, step: d.step, value: f.p[key], def: d.def, fmt: d.fmt, oninput: v => { f.p[key] = v; changed(); }, onchange: commit })));
  if (e.curve) eq = eqEditor(f, changed, commit);
  const el = h('section', { class: `fx-card${f.on ? ' on' : ''}${e.curve ? ' curve' : e.wide ? ' wide' : ''}`, data: { fx: f.id }, 'aria-label': e.name },
    h('header', {},
      h('button', {
        class: 'fx-grip', title: 'Drag to reorder, or use the arrow keys', 'aria-label': `Move ${e.name}, position ${i + 1} of ${t.fx.chain.length}`,
        onpointerdown: ev => reorder(ev, el, i, move),
        onkeydown: ev => { const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[ev.key]; if (d) { ev.preventDefault(); move(i, i + d); } },
      }, icon('grip', 16)),
      h('h3', {}, e.name),
      iconBtn('left', `Move ${e.name} earlier`, () => move(i, i - 1), 'small'), iconBtn('right', `Move ${e.name} later`, () => move(i, i + 1), 'small'),
      h('button', { class: `switch${f.on ? ' on' : ''}`, role: 'switch', 'aria-checked': String(f.on), 'aria-label': `${e.name} on`, title: f.on ? 'Turn off' : 'Turn on', onclick: () => { f.on = !f.on; commit(); } }, h('i')),
      iconBtn('close', `Remove ${e.name}`, () => { t.fx.chain.splice(i, 1); commit(); }, 'small')),
    e.reads === 'gr' && h('div', { class: 'gr', data: { gr: f.id } }, h('span', {}, 'Reduction'), h('div', {}, h('i')), h('output', {}, '0.0 dB')),
    e.reads === 'note' && h('div', { class: 'readout', data: { pitch: f.id } }, 'Singing ', h('b', {}, '–')),
    eq?.el, h('div', { class: 'fx-controls' }, controls));
  return el;
}

/** Moves a card with the pointer. The gap it will drop into is marked while dragging. */
function reorder(e, el, from, move) {
  const cards = [...el.parentElement.querySelectorAll('.fx-card')];
  let to = from;
  const clear = () => cards.forEach(c => c.classList.remove('drop-before', 'drop-after'));
  drag(e, (dx, dy, ev) => {
    el.classList.add('dragging');
    el.style.transform = `translate(${dx}px, ${dy}px)`;
    const over = document.elementsFromPoint(ev.clientX, ev.clientY).map(n => n.closest('.fx-card')).find(c => c && c !== el);
    clear();
    if (!over) { to = from; return; }
    const k = cards.indexOf(over), box = over.getBoundingClientRect(), after = ev.clientX > box.left + box.width / 2;
    over.classList.add(after ? 'drop-after' : 'drop-before');
    to = k + (after ? 1 : 0) - (k > from ? 1 : 0);
  }, () => { clear(); el.classList.remove('dragging'); el.style.transform = ''; move(from, to); });
}

// ── EQ curve ─────────────────────────────────────────────────────────

const LO = 20, HI = 20000, RANGE = 18;
const fx = f => Math.log(f / LO) / Math.log(HI / LO), xf = x => LO * (HI / LO) ** x;
const FREQS = Float32Array.from({ length: 220 }, (_, i) => xf(i / 219));
const POINTS = [['lowF', 'lowG', 'Low'], ['aF', 'aG', 'Mid 1'], ['bF', 'bG', 'Mid 2'], ['highF', 'highG', 'High']];

function eqEditor(f, changed, commit) {
  const { params } = EFFECTS.eq, canvas = h('canvas', { width: 560, height: 190, role: 'img', 'aria-label': 'Frequency curve. Use the sliders below to change it with the keyboard.' });
  const g = canvas.getContext('2d'), W = 560, H = 190, y = db => H / 2 - db / RANGE * (H / 2 - 8);
  const draw = () => {
    g.clearRect(0, 0, W, H);
    g.font = '12px sans-serif';
    g.lineWidth = 1;
    for (const q of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      g.fillStyle = '#2b333e'; g.fillRect(Math.round(fx(q) * W), 0, 1, H);
      g.fillStyle = '#7d8997'; g.fillText(q >= 1000 ? `${q / 1000}k` : q, fx(q) * W + 3, H - 5);
    }
    for (const d of [-12, 0, 12]) { g.fillStyle = d ? '#222932' : '#4a5564'; g.fillRect(0, Math.round(y(d)), W, 1); if (d) { g.fillStyle = '#7d8997'; g.fillText(`${d > 0 ? '+' : ''}${d}`, 4, y(d) - 3); } }
    const curve = eqCurve(f.p, FREQS);
    g.beginPath();
    curve.forEach((v, i) => g.lineTo(i / 219 * W, Math.max(-5, Math.min(H + 5, y(v)))));
    g.strokeStyle = f.on ? '#19d3ae' : '#6d7886'; g.lineWidth = 2.5; g.stroke();
    g.lineTo(W, y(0)); g.lineTo(0, y(0)); g.fillStyle = 'rgba(25,211,174,.12)'; g.fill();
    for (const [pf, pg] of POINTS) { g.beginPath(); g.arc(fx(f.p[pf]) * W, y(f.p[pg]), 7, 0, 7); g.fillStyle = '#eef2f6'; g.fill(); g.strokeStyle = '#0b0d10'; g.stroke(); }
  };
  const at = e => { const b = canvas.getBoundingClientRect(); return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height * H]; };
  const set = (key, v) => {
    const d = params[key];
    f.p[key] = Math.max(d.min, Math.min(d.max, Math.round(v / d.step) * d.step));
    const row = canvas.closest('.fx-card').querySelector(`[data-param=${key}]`);
    row.querySelector('input').value = f.p[key];
    row.querySelector('output').textContent = d.fmt(f.p[key]);
  };
  canvas.addEventListener('pointerdown', e => {
    const [px, py] = at(e);
    const near = POINTS.map(p => [Math.hypot((fx(f.p[p[0]]) - px) * W, y(f.p[p[1]]) - py), p]).sort((a, b) => a[0] - b[0])[0];
    if (near[0] > 40) return;
    const [pf, pg] = near[1];
    drag(e, (dx, dy, ev) => {
      const [x, yy] = at(ev);
      set(pf, xf(Math.max(0, Math.min(1, x)))); set(pg, (H / 2 - yy) / (H / 2 - 8) * RANGE);
      changed();
    }, moved => { if (moved) commit(); });
  });
  draw();
  return { el: h('div', { class: 'eq-curve', title: 'Drag a point to change it' }, canvas), draw };
}

/** Live readings on the open panel. Called every frame. */
export function effectReadings(s) {
  const strip = s.engine.graph.strip(s.trackId);
  if (!strip) return;
  for (const el of s.panelEl.querySelectorAll('[data-gr]')) {
    const r = strip.readings.get(el.dataset.gr);
    const v = typeof r === 'number' ? 20 * Math.log10(Math.max(1e-3, r)) : r?.gr ?? 0;
    el.querySelector('i').style.width = `${Math.min(100, -v / 24 * 100)}%`;
    el.querySelector('output').textContent = fmtDb(v === 0 ? 0 : v);
  }
  for (const el of s.panelEl.querySelectorAll('[data-pitch]')) {
    const r = strip.readings.get(el.dataset.pitch);
    el.querySelector('b').textContent = r?.note ? `${noteName(Math.round(r.note))} ${fmtCents(r.note - Math.round(r.note))} → ${noteName(Math.round(r.to))}` : '–';
  }
}
const fmtCents = v => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}¢`;
