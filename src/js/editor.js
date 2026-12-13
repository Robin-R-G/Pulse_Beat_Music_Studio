// Note editor: a piano roll for instruments, a step grid for drums and the sampler.

import { h, icon, iconBtn, select, slider, drag, fmtPct } from './ui.js';
import { DRUM_LANES, BEATS, beatNotes } from './instruments.js';
import { noteName, isBlack, inKey, NOTE_NAMES, SCALES } from './music.js';

const HI = 96, LO = 24, ROW = 15, LANE_ROW = 24, PPB = 88;

export class Editor {
  constructor(studio) {
    this.s = studio;
    this.grid = .25;
    this.lastLen = .5;
    this.fold = false;
    this.picked = new Set();
    this.clipId = null;
  }

  render() {
    const s = this.s;
    const hit = s.selectedClips().find(({ clip }) => clip.type === 'notes');
    if (!hit) {
      this.clip = this.clipId = this.head = null;
      const playable = s.track && s.track.type !== 'audio';
      return h('div', { class: 'empty' },
        h('p', {}, playable ? 'Select a pattern in the timeline, or create one.' : 'The note editor works with instrument, drum and sampler tracks.'),
        playable
          ? h('button', { class: 'btn primary', onclick: () => s.addNoteClip(s.track, s.barStart()) }, icon('plus', 16), 'New pattern')
          : h('button', { class: 'btn primary', onclick: () => s.addTrackDialog() }, icon('plus', 16), 'Add track'));
    }
    const { track, clip } = hit;
    const { key } = s.project;
    this.track = track;
    this.clip = clip;
    this.steps = track.type !== 'synth';
    if (this.clipId !== clip.id) { this.clipId = clip.id; this.scroll = null; }
    this.picked = new Set(clip.notes.filter(n => this.picked.has(n)));

    const names = track.type === 'drums' ? DRUM_LANES : track.pads?.map((p, i) => p?.name ?? `Pad ${i + 1}`);
    const used = new Set(clip.notes.map(n => n.p));
    const rows = this.rows = this.steps
      ? names.map((_, i) => i)
      : Array.from({ length: HI - LO + 1 }, (_, i) => HI - i).filter(p => !this.fold || inKey(p, key) || used.has(p));
    const rowH = this.rowH = this.steps ? LANE_ROW : ROW;
    this.y = p => rows.indexOf(p) * rowH;

    this.surface = h('div', {
      class: 'notes',
      style: `width:${clip.len * PPB}px;height:${rows.length * rowH}px;--g:${this.grid * PPB}px;--b:${PPB}px;--bar:${PPB * s.project.beatsPerBar}px;--c:${track.color}`,
      onpointerdown: e => this._down(e),
      oncontextmenu: e => e.preventDefault(),
    },
    rows.map((p, i) => h('div', { class: `note-row${this.steps ? (i % 2 ? ' alt' : '') : inKey(p, key) ? '' : ' alt'}${!this.steps && p % 12 === key.root ? ' root' : ''}`, style: `top:${i * rowH}px;height:${rowH}px` })),
    h('div', { class: 'note-grid' }),
    clip.notes.filter(n => this._inside(n)).map(n => this._noteEl(n)));
    this.head = h('div', { class: 'note-head' });
    this.surface.append(this.head);

    const keys = h('div', { class: `note-keys${this.steps ? ' lanes' : ''}` }, rows.map(p => h('button', {
      class: this.steps ? '' : isBlack(p) ? 'black' : 'white',
      style: `height:${rowH}px`, tabIndex: -1, 'aria-label': this.steps ? names[p] : noteName(p),
      onpointerdown: () => this._preview(p),
    }, this.steps ? names[p] : p % 12 === 0 || this.fold ? noteName(p) : '')));

    const scroller = h('div', { class: 'note-scroll' }, keys, this.surface);
    requestAnimationFrame(() => {
      if (!scroller.isConnected) return; // already replaced by a newer render
      if (!this.scroll) {
        const ps = clip.notes.map(n => n.p);
        const mid = ps.length ? (Math.min(...ps) + Math.max(...ps)) / 2 : 62;
        const near = rows.reduce((a, b) => Math.abs(b - mid) < Math.abs(a - mid) ? b : a);
        this.scroll = [0, this.steps ? 0 : this.y(near) - scroller.clientHeight / 2];
      }
      [scroller.scrollLeft, scroller.scrollTop] = this.scroll;
      scroller.addEventListener('scroll', () => { if (scroller.isConnected && scroller.contains(this.surface)) this.scroll = [scroller.scrollLeft, scroller.scrollTop]; });
    });
    return h('div', { class: 'editor' }, this._tools(), scroller);
  }

  _inside(n) { return n.t >= this.clip.offset - 1e-6 && n.t < this.clip.offset + this.clip.len - 1e-6; }

  /** Tools act on the selected notes, or on all of them when none are selected. */
  _targets() { return this.picked.size ? [...this.picked] : this.clip.notes; }

  _tools() {
    const { s, clip, steps } = this;
    const bpb = s.project.beatsPerBar;
    const lengths = [1, 2, 4, 8, 16].map(b => [b * bpb, `${b} bar${b > 1 ? 's' : ''}`]);
    if (!lengths.some(([v]) => v === clip.len)) lengths.unshift([clip.len, 'Custom']);
    const tool = (label, title, fn) => h('button', { class: 'btn sm', title, onclick: () => { this._targets().forEach(fn); s.commit(); } }, label);
    const clamp = t => Math.max(clip.offset, Math.min(clip.offset + clip.len - .01, t));
    const shift = d => n => { n.p = Math.max(LO, Math.min(HI, n.p + d)); };
    const vel = slider({
      label: 'Velocity', min: .05, max: 1, step: .01, value: [...this.picked][0]?.v ?? .85, fmt: fmtPct,
      oninput: v => {
        for (const n of this._targets()) n.v = v;
        for (const el of this.surface.querySelectorAll('.note')) el.style.cssText = this._noteStyle(el.note);
      },
      onchange: () => s.commit({ panel: false }),
    });
    // Expression that the Perform tool uses too. A note without any carries no `x`.
    const express = (label, key, min, max, step, rest, fmt) => slider({
      label, min, max, step, value: [...this.picked][0]?.x?.[key] ?? 0, def: 0, fmt,
      oninput: v => {
        for (const n of this._targets()) {
          const x = { ...rest, ...n.x, [key]: v };
          if (!x.vib) { delete x.vib; delete x.delay; delete x.rate; }
          if (!x.from) { delete x.from; delete x.glide; }
          if (Object.keys(x).length) n.x = x; else delete n.x;
        }
        for (const el of this.surface.querySelectorAll('.note')) this._marks(el);
      },
      onchange: () => s.commit({ panel: false }),
    });
    return h('div', { class: 'panel-bar' },
      h('strong', {}, clip.name),
      h('label', {}, 'Grid ', select([[1, '1/4'], [.5, '1/8'], [1 / 3, '1/8 T'], [.25, '1/16'], [1 / 6, '1/16 T'], [.125, '1/32']], this.grid, v => { this.grid = +v; s.renderPanel(); }, 'Grid')),
      h('label', {}, 'Length ', select(lengths, clip.len, v => { clip.len = +v; s.commit(); }, 'Pattern length')),
      h('button', { class: 'btn sm', title: 'Repeat the pattern once more', onclick: () => this._double() }, 'Repeat ×2'),
      this.track.type === 'drums' && select([['', 'Beat presets'], ...Object.entries(BEATS).map(([id, b]) => [id, b.name])], '', id => {
        if (!id) return;
        clip.notes = beatNotes(id, Math.ceil(clip.len / 4));
        clip.offset = 0;
        s.commit();
      }, 'Beat presets'),
      h('span', { class: 'group' },
        tool('Quantize', 'Snap note starts to the grid', n => { n.t = clamp(Math.round(n.t / this.grid) * this.grid); }),
        tool('Humanize', 'Loosen timing and velocity slightly', n => {
          n.t = clamp(n.t + (Math.random() - .5) * .05);
          n.v = Math.max(.1, Math.min(1, n.v + (Math.random() - .5) * .16));
        }),
        tool('Randomize', 'Randomize velocity', n => { n.v = .4 + Math.random() * .6; })),
      !steps && h('span', { class: 'group' },
        tool('−12', 'Down an octave', shift(-12)), tool('−1', 'Down a semitone', shift(-1)),
        tool('+1', 'Up a semitone', shift(1)), tool('+12', 'Up an octave', shift(12))),
      !steps && h('label', { class: 'check', title: 'Show only notes in the project key' },
        h('input', { type: 'checkbox', checked: this.fold, onchange: e => { this.fold = e.target.checked; this.scroll = null; s.renderPanel(); } }),
        `${NOTE_NAMES[s.project.key.root]} ${SCALES[s.project.key.scale][0].toLowerCase()} only`),
      vel,
      !steps && express('Vibrato', 'vib', 0, 60, 2, { delay: .2, rate: 5.3 }, v => v ? `${v} cents` : 'Off'),
      !steps && express('Slide in', 'from', -12, 12, 1, { glide: .08 }, v => v ? `${v > 0 ? '+' : ''}${v} st` : 'Off'),
      iconBtn('trash', 'Delete selected notes', () => this.deleteNotes()));
  }

  _noteEl(n) {
    return this._marks(Object.assign(h('div', { class: `note${this.picked.has(n) ? ' sel' : ''}`, style: this._noteStyle(n) }, h('i')), { note: n }));
  }

  /** Shows on the note what it does besides its pitch. */
  _marks(el) {
    const { x, added } = el.note;
    el.classList.toggle('vib', !!x?.vib);
    el.classList.toggle('up', x?.from < 0);
    el.classList.toggle('down', x?.from > 0);
    el.classList.toggle('added', !!added);
    return el;
  }

  _noteStyle(n) {
    const w = this.steps ? Math.min(.25, this.grid) : n.d;
    return `left:${(n.t - this.clip.offset) * PPB}px;top:${this.y(n.p)}px;width:${Math.max(5, w * PPB - 1)}px;height:${this.rowH - 1}px;opacity:${.35 + n.v * .65}`;
  }

  _preview(p) {
    const { engine } = this.s;
    engine.noteOn(this.track, p, .8).release(engine.ctx.currentTime + .25);
  }

  _refreshPicked() {
    this.surface.closest('.editor')?.querySelector('.panel-bar')?.replaceWith(this._tools()); // its sliders show the selected note
    for (const el of this.surface.querySelectorAll('.note')) el.classList.toggle('sel', this.picked.has(el.note));
  }

  _down(e) {
    const { clip, s } = this;
    const el = e.target.closest('.note');
    const box = this.surface.getBoundingClientRect();
    if (el) {
      const n = el.note;
      if (this.steps || e.button === 2) {
        this.picked = new Set([n]);
        this.deleteNotes();
        return;
      }
      if (e.shiftKey) {
        this.picked.has(n) ? this.picked.delete(n) : this.picked.add(n);
        this._refreshPicked();
        return;
      }
      if (!this.picked.has(n)) this.picked = new Set([n]);
      this._refreshPicked();
      const resize = e.target.tagName === 'I';
      const items = [...this.surface.querySelectorAll('.note.sel')]
        .map(x => ({ el: x, n: x.note, t: x.note.t, d: x.note.d, row: this.rows.indexOf(x.note.p) }));
      const main = items.find(i => i.n === n);
      let lastPitch = n.p;
      drag(e, (dx, dy) => {
        const db = Math.round(dx / PPB / this.grid) * this.grid;
        const dr = Math.round(dy / this.rowH);
        for (const i of items) {
          if (resize) i.n.d = Math.max(this.grid, i.d + db);
          else {
            i.n.t = Math.max(clip.offset, Math.min(clip.offset + clip.len - this.grid, i.t + db));
            i.n.p = this.rows[Math.max(0, Math.min(this.rows.length - 1, i.row + dr))];
          }
          i.el.style.cssText = this._noteStyle(i.n);
        }
        if (resize) this.lastLen = main.n.d;
        else if (n.p !== lastPitch) { lastPitch = n.p; this._preview(n.p); }
      }, moved => { if (moved) s.commit(); });
      return;
    }
    if (e.button !== 0) return;
    const row = Math.max(0, Math.min(this.rows.length - 1, Math.floor((e.clientY - box.top) / this.rowH)));
    const t = clip.offset + Math.floor((e.clientX - box.left) / PPB / this.grid + 1e-6) * this.grid;
    const n = { p: this.rows[row], t, d: this.steps ? .25 : this.lastLen, v: .85 };
    clip.notes.push(n);
    const made = this._noteEl(n);
    this.surface.append(made);
    this.picked = new Set([n]);
    this._refreshPicked();
    this._preview(n.p);
    if (this.steps) { s.commit(); return; }
    drag(e, dx => {
      n.d = this.lastLen = Math.max(this.grid, Math.ceil(dx / PPB / this.grid) * this.grid);
      made.style.cssText = this._noteStyle(n);
    }, () => s.commit());
  }

  deleteNotes() {
    if (!this.clip || !this.picked.size) return false;
    this.clip.notes = this.clip.notes.filter(n => !this.picked.has(n));
    this.picked.clear();
    this.s.commit();
    return true;
  }

  _double() {
    const { clip } = this;
    const inside = clip.notes.filter(n => this._inside(n));
    clip.notes = inside.concat(inside.map(n => ({ ...n, t: n.t + clip.len })));
    clip.len *= 2;
    this.s.commit();
  }

  setHead(beat) {
    if (!this.head?.isConnected) return;
    const x = (beat - this.clip.start) * PPB;
    this.head.style.display = x >= 0 && x <= this.clip.len * PPB ? '' : 'none';
    this.head.style.transform = `translateX(${x}px)`;
  }
}
