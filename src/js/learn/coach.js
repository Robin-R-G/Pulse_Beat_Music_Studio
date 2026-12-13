// Runs lessons inside the studio. A small card tells the learner what to do and a ring marks the
// real control. Nothing is blocked: the studio stays usable, and a lesson can be left at any time.

import { h, iconBtn } from '../ui.js';
import { lesson, lessonsForTab, COURSE, TOUR } from '../content/lessons.js';
import { rich } from './text.js';
import { locate } from './names.js';
import { progress, setProgress, isDone } from './progress.js';

const NEEDS = {
  track: ['something to work on', 'Add a practice beat'],
  sound: ['a sound to work on', 'Add a practice beat'],
  notes: ['a pattern of notes', 'Add a practice melody'],
  audio: ['a recording', 'Add a practice recording'],
};

export class Coach {
  constructor(studio) {
    this.s = studio;
    this.ring = h('div', { class: 'coach-ring', hidden: true });
    this.card = h('section', { class: 'coach-card', hidden: true, tabIndex: -1 });
    this.host = h('div', { class: 'coach' }, this.ring, this.card);
    this.card.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); this.stop(); } });
    document.body.append(this.host);
    this.offered = new Set();
  }

  // ── Running a lesson ───────────────────────────────────────────────

  async start(id, { resume = false } = {}) {
    const l = lesson(id);
    if (!l) return;
    this.lesson = l;
    this.steps = l.steps;
    this.needsFirst = !!l.needs && !this._has(l.needs);
    if (l.needs && !this.needsFirst) this._prepare(l.needs);
    this.s.helpbar?.narrow();
    const at = resume ? progress().at[id] ?? 0 : 0;
    this._go(at > 0 && at < this.steps.length ? at : this._first());
    clearInterval(this.timer);
    this.timer = setInterval(() => this._tick(), 120);
  }

  /** Where to begin. What has been done already, such as opening a tool, is not asked again. */
  _first() {
    let i = 0;
    while (!this.needsFirst && i < this.steps.length - 1 && this.steps[i].when && this._met(this.steps[i])) i++;
    return this.first = i;
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.lesson = null;
    this.ring.hidden = this.card.hidden = true;
    this.s.helpbar?.refresh();
  }

  close() { this.stop(); this.host.remove(); }

  /** Whether the song has what a lesson works on. */
  _has(need) {
    const { tracks } = this.s.project;
    const any = type => tracks.some(t => t.clips.some(c => !type || (c.type === type && (type !== 'notes' || (t.type === 'synth' && c.notes.length)))));
    return { track: tracks.length > 0, sound: any(), notes: any('notes'), audio: any('audio') }[need];
  }

  /** Selects a fitting clip, so that the tool has something to show. Changes nothing in the song. */
  _prepare(need) {
    const { s } = this, type = { notes: 'notes', audio: 'audio' }[need];
    if (!type) return;
    const fits = (t, c) => c.type === type && (type !== 'notes' || (t.type === 'synth' && c.notes.length));
    if (s.selectedClips().some(x => fits(x.track, x.clip))) return;
    for (const t of s.project.tracks) { const c = t.clips.find(x => fits(t, x)); if (c) { s.select([c.id], t.id); return; } }
  }

  /** Adds practice material, only when the learner asks for it. Undo removes it. */
  async _practise(need) {
    const { s } = this;
    if (need === 'notes' || need === 'audio') {
      s.addLoop('Melody-Soft Piano Hook');
      if (need === 'audio') await s.convert.bounce(s.trackId);
      const t = s.project.tracks.at(-1);
      if (t?.clips[0]) s.select([t.clips[0].id], t.id);
    } else s.addLoop('beat-lofi-dusty');
    if (this._has(need)) { this.needsFirst = false; this._go(this._first()); }
  }

  _go(i) {
    const { s, lesson: l } = this;
    this.i = i;
    this.done = false;
    const step = this.steps[i];
    if (!this.needsFirst) {
      if (step.tab && (s.tab !== step.tab || !s.panelOpen)) s.openTab(step.tab);
      // Mastering takes the place of the timeline. A step that points at the timeline brings it back.
      else if (!step.tab && /^\.(clip|ruler|head|corner|timeline)/.test(step.at) && s.panelOpen && s.tab === 'master') s.openTab('keys');
      this.before = this._read(step);
      setProgress({ at: { ...progress().at, [l.id]: i } });
    }
    this._draw();
    this.card.focus({ preventScroll: true });
    const el = this.needsFirst ? null : locate(step.at);
    if (el && el.offsetWidth < innerWidth) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  _read(step) { try { return step.watch?.(this.s); } catch { return undefined; } }

  _met(step) {
    try { return step.when ? !!step.when(this.s) : step.watch ? step.watch(this.s) !== this.before : false; } catch { return false; }
  }

  _next() {
    if (this.i < this.steps.length - 1) { this._go(this.i + 1); return; }
    this._finish();
  }

  _draw() {
    const { lesson: l, steps, i } = this, n = steps.length, step = steps[i], last = i === n - 1;
    const head = h('header', {}, h('div', {}, h('small', {}, l.group === 'course' ? `Course, lesson ${COURSE.indexOf(l) + 1} of ${COURSE.length}` : l === TOUR ? 'Tour' : 'Lesson'), h('h2', {}, l.title)),
      iconBtn('close', 'Skip this lesson', () => this.stop(), 'small'));
    this.card.setAttribute('aria-label', `Lesson: ${l.title}`);
    this.card.hidden = false;
    if (this.needsFirst) {
      const [what, label] = NEEDS[l.needs];
      const check = () => { if (this._has(l.needs)) { this.needsFirst = false; this._prepare(l.needs); this._go(this._first()); } };
      this.waiting = check;
      this.card.replaceChildren(head, h('p', {}, `This lesson needs ${what}. Add your own${l.needs === 'audio' ? ' by recording or importing' : ' from Sounds'}, or use a practice one. Undo removes it.`),
        h('footer', {}, h('button', { type: 'button', class: 'btn sm primary', onclick: () => this._practise(l.needs) }, label), h('button', { type: 'button', class: 'btn sm', onclick: () => this.stop() }, 'Not now')));
      return;
    }
    this.waiting = null;
    this.state = h('p', { class: 'coach-state', role: 'status' });
    this.missing = h('p', { class: 'hint', hidden: true });
    this.nextBtn = h('button', { type: 'button', class: 'btn sm', onclick: () => this._next() }, last ? 'Finish' : 'Next');
    this.card.replaceChildren(head,
      i === (this.first ?? 0) && l !== TOUR ? h('p', { class: 'coach-why' }, rich(l.what), ' ', rich(l.why)) : '',
      h('p', { class: 'coach-text' }, rich(step.text)), this.missing, this.state,
      h('div', { class: 'coach-dots', role: 'img', 'aria-label': `Step ${i + 1} of ${n}` }, steps.map((_, k) => h('i', { class: k === i ? 'on' : k < i ? 'past' : '' }))),
      h('footer', {},
        h('button', { type: 'button', class: 'btn sm', disabled: i === 0, onclick: () => this._go(i - 1) }, 'Back'), this.nextBtn, h('span', { class: 'grow' }),
        i > 0 && h('button', { type: 'button', class: 'link', onclick: () => this._go(0) }, 'Restart'),
        h('button', { type: 'button', class: 'link', onclick: () => this.stop() }, l === TOUR ? 'Skip tour' : 'Skip')));
  }

  _finish() {
    const { lesson: l } = this;
    const { [l.id]: _, ...at } = progress().at;
    setProgress({ done: [...new Set([...progress().done, l.id])], at });
    clearInterval(this.timer);
    this.timer = setInterval(() => this._place(null), 120);
    this.ring.hidden = true;
    const k = COURSE.indexOf(l), next = l === TOUR ? COURSE.find(x => !isDone(x.id)) : k >= 0 ? COURSE[k + 1] : null;
    this.card.replaceChildren(
      h('header', {}, h('div', {}, h('small', {}, 'Done'), h('h2', {}, l.title)), iconBtn('close', 'Close lesson', () => this.stop(), 'small')),
      l.practice ? h('div', { class: 'coach-after' }, h('h3', {}, 'Try this'), h('p', {}, rich(l.practice)), h('h3', {}, 'If it goes wrong'), h('p', {}, rich(l.undo)))
        : h('p', {}, 'You know your way around now. Help is at the top whenever you need it.'),
      k === COURSE.length - 1 ? h('p', { class: 'coach-text' }, 'That was the whole course. You can make, mix and export a song.') : '',
      h('footer', {}, next && h('button', { type: 'button', class: 'btn sm primary', onclick: () => this.start(next.id) }, l === TOUR ? 'Start the course' : `Next: ${next.title}`),
        h('button', { type: 'button', class: 'btn sm', onclick: () => this.stop() }, 'Close'), h('span', { class: 'grow' }), h('button', { type: 'button', class: 'link', onclick: () => this.start(l.id) }, 'Restart')));
    this.card.focus({ preventScroll: true });
    this.s.helpbar?.refresh();
  }

  // ── Following the screen ───────────────────────────────────────────

  _tick() {
    if (!this.lesson) return;
    if (this.waiting) { this.waiting(); this._place(null); return; }
    const step = this.steps[this.i], el = locate(step.at);
    if (!this.done && this._met(step)) {
      this.done = true;
      this.state.textContent = 'Done. Go on when you are ready.';
      this.nextBtn.classList.add('primary');
    }
    this.missing.hidden = !step.at || !!el || this.done;
    if (!this.missing.hidden) this.missing.textContent = innerWidth <= 700 ? 'This control is not on screen. Some are hidden on narrow screens.' : 'This control is not on screen right now. Do the step before this one first, or go on.';
    this._place(el);
  }

  /** Puts the ring on the control, and the card where it covers neither the control nor a dialog. */
  _place(el) {
    const home = document.querySelector('dialog[open]') ?? document.body;
    if (this.host.parentElement !== home) home.append(this.host); // a modal dialog makes everything outside it unreachable
    const box = el?.getBoundingClientRect(), { innerWidth: W, innerHeight: H } = window;
    this.ring.hidden = !box;
    if (box) {
      const l = Math.max(2, box.left - 4), t = Math.max(2, box.top - 4), r = Math.min(W - 2, box.right + 4), b = Math.min(H - 2, box.bottom + 4);
      Object.assign(this.ring.style, { left: `${l}px`, top: `${t}px`, width: `${r - l}px`, height: `${b - t}px` });
    }
    const { offsetWidth: w, offsetHeight: ch } = this.card, gap = 14, clamp = (v, max) => Math.max(8, Math.min(max, v));
    let x = W - w - 16, y = H - ch - 60;
    if (W <= 700) { x = (W - w) / 2; y = box && box.top + box.height / 2 > H / 2 ? 8 : H - ch - 8; }
    else if (box && box.width * box.height < W * H * .35) {
      const cx = clamp(box.left + box.width / 2 - w / 2, W - w - 8), cy = clamp(box.top + box.height / 2 - ch / 2, H - ch - 8);
      [x, y] = [[cx, box.bottom + gap], [cx, box.top - ch - gap], [box.right + gap, cy], [box.left - w - gap, cy]].find(([a, b]) => a >= 4 && b >= 4 && a + w <= W - 4 && b + ch <= H - 4) ?? [x, y];
    }
    Object.assign(this.card.style, { left: `${x}px`, top: `${y}px` });
  }

  // ── Offers ─────────────────────────────────────────────────────────

  /** One quiet suggestion in the corner. Never shown during a lesson or a recording. */
  _offer(title, text, go, label, never) {
    if (this.lesson || this.s.recording) return;
    const shut = () => { clearInterval(this.timer); this.card.hidden = true; };
    this.card.setAttribute('aria-label', title);
    this.card.replaceChildren(h('header', {}, h('h2', {}, title), iconBtn('close', 'Not now', shut, 'small')), h('p', {}, text),
      h('footer', {}, h('button', { type: 'button', class: 'btn sm primary', onclick: go }, label), h('button', { type: 'button', class: 'btn sm', onclick: shut }, 'Not now'), h('span', { class: 'grow' }),
        h('button', { type: 'button', class: 'link', onclick: () => { never(); shut(); } }, 'Don\'t show this again')));
    this.card.hidden = false;
    clearInterval(this.timer);
    this.timer = setInterval(() => this._place(null), 200);
  }

  welcome() {
    const p = progress();
    if (p.welcomed || !p.tips || this.lesson) return;
    this._offer('New to the studio?', 'A short tour shows you where things are. You can keep working while it runs.', () => { setProgress({ welcomed: true }); this.start('tour'); }, 'Show me around', () => setProgress({ welcomed: true, tips: false }));
  }

  /** Offers the first lesson of a tool the first time it is opened. */
  toolOpened(tab) {
    const p = progress();
    if (!p.tips || this.lesson || !this.card.hidden || this.offered.has(tab)) return;
    const l = lessonsForTab(tab).find(x => !isDone(x.id) && !p.hidden.includes(x.id));
    this.offered.add(tab);
    if (!l) return;
    this._offer(l.title, `${l.what.replace(/\{\{(?:.+?\|)?(.+?)\}\}/g, '$1')} ${l.steps.length} short steps.`, () => this.start(l.id), 'Show me', () => setProgress({ hidden: [...p.hidden, ...lessonsForTab(tab).map(x => x.id)] }));
  }
}
