// Help inside the studio: what the open tool does, its lessons, a search over everything, and
// "What is this?" for single controls.

import { h, icon, iconBtn, check } from '../ui.js';
import { GUIDE, entryForTool, entry } from '../content/guide.js';
import { lesson, lessonsForTab, COURSE } from '../content/lessons.js';
import { rich, bubble, closeBubble } from './text.js';
import { explain, keyed } from './names.js';
import { find } from './search.js';
import { isDone, progress, setProgress } from './progress.js';

export class Help {
  constructor(studio) {
    this.s = studio;
    this.open = false;
    this.query = '';
    this.page = null; // a guide entry chosen by hand; otherwise the one for the open tool
    this.button = h('button', { class: 'btn help-btn', 'aria-expanded': 'false', title: 'Help', 'aria-label': 'Help', onclick: () => this.toggle() }, icon('help', 16), h('span', {}, 'Help'));
  }

  toggle(open = !this.open) {
    this.open = open;
    this.el?.remove();
    this.el = null;
    this.button.setAttribute('aria-expanded', String(open));
    this.button.classList.toggle('on', open);
    if (!open) { this.stopAsking(); this.page = null; this.query = ''; this.s.timeline.render(); return; }
    // Both lists share the right side of the window.
    if (this.s.soundsOpen) this.s.toggleSounds();
    this.el = h('aside', { class: 'helpbar', 'aria-label': 'Help', onkeydown: e => { if (e.key === 'Escape') this.toggle(false); } });
    this.s.mainEl.append(this.el);
    this.refresh();
    this.s.timeline.render();
    this.search.focus();
  }
  /** Gets out of the way on small screens, where the help lies over the studio. */
  narrow() { if (this.open && innerWidth <= 1180) this.toggle(false); else this.refresh(); }

  show(id) { this.page = entry(id); this.query = ''; if (!this.open) this.toggle(true); else this.refresh(); this.el.scrollTop = 0; }

  /** The guide page for what is open right now. */
  _subject() { const { s } = this; return s.panelOpen ? entryForTool(s.tab, s.track?.type) : entry('navigate'); }

  /** Follows the studio: another tool, or another kind of track in the same tool. */
  toolChanged() {
    if (!this.open || this.query || this._subject() === this.about) return;
    this.page = null;
    this.refresh();
  }

  refresh() {
    if (!this.el) return;
    this.body = h('div', { class: 'help-body' });
    this.search = h('input', { type: 'search', placeholder: 'Search help', 'aria-label': 'Search help', value: this.query, oninput: () => { this.query = this.search.value; this._fill(); } });
    this.ask = h('button', { class: 'btn sm', 'aria-pressed': 'false', onclick: () => this.asking ? this.stopAsking() : this.startAsking() }, 'What is this?');
    this.el.replaceChildren(
      h('div', { class: 'sounds-top' }, icon('help'), h('strong', {}, 'Help'), iconBtn('close', 'Close help', () => this.toggle(false))),
      this.search, h('div', { class: 'row-btns' }, this.ask, h('button', { class: 'btn sm', onclick: () => this.s.help() }, 'Shortcuts')), this.body);
    this._fill();
  }

  _fill() {
    const q = this.query.trim();
    if (q) {
      const { lessons, guide, words } = find(q);
      this.body.replaceChildren(
        ...(lessons.length ? [h('h3', {}, 'Lessons'), this._lessons(lessons)] : []),
        ...(guide.length ? [h('h3', {}, 'Guide'), h('ul', { class: 'help-links' }, guide.map(({ entry: e, control }) => h('li', {}, h('button', { onclick: () => this.show(e.id) }, control ? control[0] : e.title, h('small', {}, control ? `In ${e.title}` : 'Guide page')))))] : []),
        ...(words.length ? [h('h3', {}, 'Words'), h('dl', { class: 'ctls' }, words.map(([name, text]) => keyed(name, text)))] : []),
        ...(lessons.length || guide.length || words.length ? [] : [h('p', { class: 'hint', role: 'status' }, `Nothing found for "${q}". Try a shorter word, such as "record" or "volume".`)]));
      return;
    }
    const e = this.page ?? this._subject();
    this.about = this._subject();
    const own = (e.lessons ?? []).map(lesson), nextUp = COURSE.find(l => !isDone(l.id));
    this.body.replaceChildren(...[
      this.page && h('button', { class: 'link', onclick: () => { this.page = null; this._fill(); } }, 'Back to the open tool'),
      h('h2', {}, e.title), h('p', {}, rich(e.what)),
      own.length > 0 && h('h3', {}, 'Lessons'), own.length > 0 && this._lessons(own),
      e.steps && h('h3', {}, 'How to'), e.steps && h('ol', {}, e.steps.map(x => h('li', {}, rich(x)))),
      e.bullets && h('ul', {}, e.bullets.map(x => h('li', {}, rich(x)))),
      e.controls && h('h3', {}, 'Controls'), e.controls && h('dl', { class: 'ctls' }, e.controls.map(([name, text]) => keyed(name, rich(text)))),
      e.off && h('h3', {}, 'If something is greyed out'), e.off && h('p', {}, rich(e.off)),
      e.undo && h('h3', {}, 'Going back'), e.undo && h('p', {}, rich(e.undo)),
      e.notes && h('h3', {}, 'Good to know'), e.notes && h('ul', {}, e.notes.map(x => h('li', {}, rich(x)))),
      nextUp && !own.includes(nextUp) && h('h3', {}, 'Beginner course'), nextUp && !own.includes(nextUp) && this._lessons([nextUp]),
      h('h3', {}, 'All pages'), h('ul', { class: 'help-links' }, GUIDE.map(x => h('li', {}, h('button', { onclick: () => this.show(x.id) }, x.title)))),
      h('a', { href: `#/guide/${e.id}`, target: '_blank', class: 'link' }, 'Open the guidebook in a new tab'),
      check('Suggest lessons as I open tools', progress().tips, v => setProgress({ tips: v })),
    ].filter(Boolean));
  }

  _lessons(list) {
    return h('ul', { class: 'help-links' }, list.map(l => h('li', {}, h('button', { onclick: () => this.s.coach.start(l.id, { resume: true }) },
      l.title, h('small', {}, isDone(l.id) ? 'Done. Start again' : progress().at[l.id] > 0 ? `Continue at step ${progress().at[l.id] + 1} of ${l.steps.length}` : `${l.steps.length} steps`)))));
  }

  // ── What is this? ──────────────────────────────────────────────────

  startAsking() {
    this.asking = new AbortController();
    const { signal } = this.asking, { root } = this.s;
    root.classList.add('asking');
    this.ask.textContent = 'Stop asking';
    this.ask.setAttribute('aria-pressed', 'true');
    const skip = e => e.target.closest?.('.helpbar, .bubble, .coach');
    // The control must not react while it is being explained. Disabled controls get no clicks of
    // their own, so the element under the pointer is looked up instead.
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick', 'contextmenu']) {
      window.addEventListener(type, e => { if (!skip(e)) { e.stopPropagation(); e.preventDefault(); if (type === 'pointerdown') this._tell(document.elementFromPoint(e.clientX, e.clientY)); } }, { capture: true, signal });
    }
    window.addEventListener('click', e => { if (skip(e)) return; e.stopPropagation(); e.preventDefault(); if (e.detail === 0) this._tell(e.target); }, { capture: true, signal });
    window.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); this.stopAsking(); } }, { capture: true, signal });
    if (innerWidth <= 1180) { this.el.classList.add('aside'); }
    bubble(this.ask, h('p', {}, 'Click anything in the studio to have it explained. It will not be used. Press Escape to stop.'));
  }

  stopAsking() {
    if (!this.asking) return;
    this.asking.abort();
    this.asking = null;
    this.s.root.classList.remove('asking');
    this.el?.classList.remove('aside');
    closeBubble();
    if (this.ask) { this.ask.textContent = 'What is this?'; this.ask.setAttribute('aria-pressed', 'false'); }
  }

  _tell(el) {
    const found = el && explain(el, this.s);
    if (!found) return;
    const off = el.closest('button, input, select')?.disabled && found.entry.off;
    bubble(el.closest('button, label, select, input, .clip') ?? el, h('p', {}, h('b', {}, `${found.name}. `), rich(found.text ?? found.entry.what)), off && h('p', { class: 'hint' }, rich(off)),
      h('button', { class: 'link', onclick: () => { this.stopAsking(); this.show(found.entry.id); } }, `More about ${found.entry.title}`));
  }
}
