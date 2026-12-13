// Finds controls by the names people see, and finds out what a control is. Both lessons and
// "What is this?" depend on the names that are on screen, so there is nothing extra to maintain.

import { h } from '../ui.js';
import { GUIDE, FX_SETTINGS, entry, entryForTab } from '../content/guide.js';
import { EFFECTS } from '../effects.js';

const CONTROL = 'button, input, select, textarea, canvas, [role=slider], label, .ruler, .clock, .grip, .notes, .clip';
const tidy = s => (s ?? '').replace(/\s+/g, ' ').trim();
const bare = s => s.replace(/ \([^)]*\)$/, ''); // "Play (Space)" is also "Play"

function ownText(el) {
  if (el.matches('select, input, textarea')) return '';
  const copy = el.cloneNode(true);
  copy.querySelectorAll('select, option, output, small, svg, .knob').forEach(x => x.remove());
  return tidy(copy.textContent);
}

/** Every name an element goes by: label, title and text. */
export function namesOf(el) {
  const raw = [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('placeholder'), ownText(el)].map(tidy).filter(s => s && s.length < 120);
  return [...new Set(raw.flatMap(s => [s, bare(s)]))];
}

export const visible = el => { const r = el?.getBoundingClientRect?.(); return !!r && r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };

/** Resolves the `at` of a lesson step. Prefers what is visible. */
export function locate(at) {
  if (!at) return null;
  if (at.includes(' | ')) { for (const one of at.split(' | ')) { const el = locate(one); if (el) return el; } return null; }
  const root = document.querySelector('dialog[open]:not(.coach)') ?? document.querySelector('.studio');
  if (!root) return null;
  let found;
  if (at.startsWith('tab:')) found = [...root.querySelectorAll(`.tab[data-tab="${at.slice(4)}"]`)];
  else if (at[0] === '#') found = [...root.querySelectorAll('h3')].filter(e => tidy(e.textContent) === at.slice(1)).map(e => e.parentElement);
  else if (at[0] === '@') {
    const want = at.slice(1), all = [...root.querySelectorAll(CONTROL)].filter(e => !e.closest('.coach, .helpbar') || want === 'Help');
    found = all.filter(e => namesOf(e).includes(want));
    // A slider and its label share a name; the label shows the whole control.
    found = found.map(e => e.closest('label.slider') ?? e);
  } else found = [...document.querySelectorAll(at)].filter(e => !e.closest('.coach, .helpbar'));
  return found.find(visible) ?? null;
}

const NAMED = [ // things without a useful name of their own
  ['.fade', 'clips', 'Fade in and fade out'], ['.clip', 'clips', 'Clip'], ['.ruler', 'navigate', 'Ruler'], ['.grip', 'navigate', 'Resize panel'],
  ['.clock', 'transport', 'Clock'], ['.status', 'saving', 'Save status'], ['.eq-curve', 'effects', 'EQ curve'],
  ['.wk, .bk, .piano', 'instrument', 'Piano keys'], ['.pads.sampler .pad', 'sampler', 'Pad'], ['.pads.drums .pad', 'beat', 'Drum pads'], ['.pnote', 'vocals', 'Sung notes'],
  ['.notes, .note-keys', 'editor', 'Notes'], ['.head .knob', 'tracks', 'Pan'], ['.track-name', 'tracks', 'Track name'], ['.song-name', 'projects', 'Rename song'],
  ['.song-curve', 'mastering', 'Position in the song'], ['.stem-checks', 'convert', 'Stems to make'], ['.lane', 'navigate', null], ['.sound-info', 'sounds', null],
];

const hits = (control, names) => names.some(n => n.toLowerCase() === control[0].toLowerCase() || control.slice(2).some(p => new RegExp(p).test(n)));

/** Explains a control: { entry, name, text }, with `text` missing when only the area is known. */
export function explain(target, studio) {
  const el = target.closest?.('.studio *');
  if (!el) return null;
  const card = el.closest('.fx-card');
  if (card && !el.closest('header, .eq-curve')) {
    const e = EFFECTS[studio.track?.fx.chain.find(f => f.id === card.dataset.fx)?.type], label = el.closest('label, .readout, .gr'), name = label && tidy(label.querySelector('span')?.textContent ?? ownText(label));
    const text = label?.classList.contains('gr') ? 'How much the effect is turning the sound down right now.' : label?.classList.contains('readout') ? 'The note being sung, and the note it is moved to.' : FX_SETTINGS[name];
    return { entry: entry('effects'), name: text ? `${e.name}: ${label.matches('.readout') ? 'Singing' : name}` : e.name, text: text ?? `${e.about}.` };
  }
  if (card && el.closest('h3')) {
    const e = EFFECTS[studio.track.fx.chain.find(f => f.id === card.dataset.fx).type];
    return { entry: entry('effects'), name: e.name, text: `${e.about}.` };
  }
  for (const [css, id, name] of NAMED) {
    if (!el.closest(css)) continue;
    const e = entry(id), c = name && e.controls.find(x => x[0] === name);
    return c ? { entry: e, name: c[0], text: c[1] } : { entry: e, name: e.title };
  }
  const area = areaOf(el, studio);
  for (let node = el; node && !node.matches('.studio, .panel-body, .sounds, .helpbar, .topbar, .toolbar, .timeline, .tabs, .card, .cards, .zones'); node = node.parentElement) {
    const tab = node.matches('.tab') && GUIDE.find(e => e.tab === node.dataset.tab);
    if (tab) return { entry: tab, name: tab.title, text: tab.what };
    const names = namesOf(node);
    for (const e of area) {
      const c = e.controls?.find(x => hits(x, names));
      if (c) return { entry: e, name: c[0], text: c[1] };
    }
  }
  const title = el.closest('.card')?.querySelector('h3');
  if (title) for (const e of area) { const c = e.controls?.find(x => hits(x, [tidy(title.textContent)])); if (c) return { entry: e, name: c[0], text: c[1] }; }
  return area[0] && { entry: area[0], name: area[0].title };
}

/** Guide entries that belong to the part of the screen an element is in, nearest first. */
function areaOf(el, studio) {
  const ids = el.closest('.sounds') ? ['sounds'] : el.closest('.helpbar') ? ['learning'] : el.closest('.head, .corner, .rows') ? ['tracks'] : null;
  if (ids) return ids.map(entry);
  if (el.closest('.panel-body')) {
    const own = entryForTab(studio.tab);
    return [...(studio.tab === 'keys' && studio.track?.type === 'sampler' ? [entry('sampler')] : []), own, ...['tracks', 'transport', 'import', 'navigate'].map(entry)].filter(Boolean);
  }
  return ['transport', 'setup', 'undo', 'clips', 'navigate', 'saving', 'projects', 'export', 'import', 'learning', 'sounds', 'tracks'].map(entry);
}

export const keyed = (name, text) => h('div', { class: 'ctl' }, h('dt', {}, name), h('dd', {}, text));
