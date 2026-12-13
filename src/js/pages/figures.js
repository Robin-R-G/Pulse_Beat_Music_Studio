// The playable pictures beside the tool groups, and the small drawings above the six steps.
// All sound and all waveforms come from the studio's own engine.

import { h, icon } from '../ui.js';
import { Engine, renderMix, restLater } from '../engine.js';
import { createProject, createTrack, noteClip } from '../storage.js';
import { BEATS, DRUM_LANES, beatNotes } from '../instruments.js';
import { LOOPS } from '../music.js';
import { fxPreset, FX_PRESETS } from '../presets.js';
import { getPeaks } from '../timeline.js';
import { stage } from './demo.js';

/** A short loop with its own engine. Starts only when it is asked to. */
class Loop {
  constructor(project, { onframe, onstate, setup }) { Object.assign(this, { project, onframe, onstate, setup }); }

  get playing() { return !!this.engine?.playing; }

  async ready() {
    this.loading ??= (async () => { const e = new Engine({ latency: 'balanced' }); await e.init(this.project); if (this.closed) { e.destroy(); return; } this.engine = e; this.setup?.(e); })().catch(err => { this.loading = null; throw err; });
    await this.loading;
    return this.engine;
  }
  async play() {
    stage.take(this);
    const e = await this.ready();
    if (!e || stage.now !== this) return;
    e.beat = 0;
    await e.play();
    this.onstate(true);
    this._frame();
  }
  hush() { if (this.playing) { this.engine.stop(0); restLater(this.engine); this.onstate(false); } }
  _frame() {
    if (!this.playing || this.closed) return;
    const e = this.engine;
    this.onframe(Math.max(0, e.position(e.ctx.currentTime - e.outputLatency)) % this.project.loop.end);
    requestAnimationFrame(() => this._frame());
  }
  close() { this.closed = true; this.engine?.destroy(); }
}

const say = (b, on, what) => { b.replaceChildren(icon(on ? 'pause' : 'play', 16), on ? 'Stop' : what); };

/** One bar of a real beat preset that can be played and changed. */
export function beatFigure(openCopy) {
  const lanes = Object.keys(BEATS.house.rows).map(Number), N = 16, cells = new Map();
  const p = createProject('My first beat', BEATS.house.bpm), track = createTrack('drums', 'Drums', 0), clip = noteClip(0, 4, 'My beat', beatNotes('house', 1));
  track.clips = [clip]; p.tracks = [track]; p.loop = { on: true, start: 0, end: 4 };
  const at = (lane, i) => clip.notes.find(n => n.p === lane && Math.round(n.t * 4) === i);

  let col = -1;
  const loop = new Loop(p, {
    onstate: on => { say(play, on, 'Play the beat'); if (!on) { light(-1); col = -1; } },
    onframe: b => { const i = Math.floor(b * 4); if (i !== col) light(col = i); },
  });
  const light = i => { for (const [k, b] of cells) { const now = +k.split(',')[1] === i; b.classList.toggle('now', now); if (now && b.classList.contains('on')) hop(b); } };
  const hop = b => { b.getAnimations().forEach(a => a.cancel()); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) b.animate([{ transform: 'scale(1.28)' }, { transform: 'none' }], { duration: 220, easing: 'ease-out' }); };

  const set = (lane, i, on) => {
    const n = at(lane, i);
    if (on === !!n) return;
    if (on) clip.notes.push({ p: lane, t: i / 4, d: .25, v: .9 }); else clip.notes.splice(clip.notes.indexOf(n), 1);
    const b = cells.get(`${lane},${i}`);
    b.className = on ? 'on' : '';
    b.setAttribute('aria-pressed', String(on));
    if (on) { hop(b); if (!loop.playing) { stage.take(loop); loop.ready().then(e => { if (!e) return; e.noteOn(track, lane, .9); restLater(e); }).catch(() => {}); } }
  };
  let paint = null;
  const key = (e, lane, i) => {
    const step = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = cells.get(`${lanes[(lanes.indexOf(lane) + step[0] + lanes.length) % lanes.length]},${(i + step[1] + N) % N}`);
    for (const b of cells.values()) b.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  };
  const cell = (lane, i) => {
    const n = at(lane, i);
    const b = h('button', {
      class: n ? (n.v < .6 ? 'on soft' : 'on') : '', 'aria-pressed': String(!!n), 'aria-label': `${DRUM_LANES[lane]}, step ${i + 1}`, tabIndex: lane === lanes[0] && !i ? 0 : -1, data: { lane, i },
      onpointerdown: e => { if (e.button) return; b.releasePointerCapture?.(e.pointerId); paint = !at(lane, i); set(lane, i, paint); },
      onclick: e => { if (!e.detail) set(lane, i, !at(lane, i)); }, // keyboard
      onkeydown: e => key(e, lane, i),
    });
    cells.set(`${lane},${i}`, b);
    return b;
  };
  const grid = h('div', {
    class: 'beat', role: 'group', 'aria-label': 'One bar of drums. Arrow keys move, space switches a hit on or off.',
    onpointermove: e => { const b = paint != null && document.elementFromPoint(e.clientX, e.clientY)?.closest('.beat button'); if (b) set(+b.dataset.lane, +b.dataset.i, paint); },
    onpointerleave: () => { paint = null; }, onpointerup: () => { paint = null; }, onpointercancel: () => { paint = null; },
  }, lanes.map(lane => h('div', {}, h('span', { 'aria-hidden': 'true' }, DRUM_LANES[lane]), Array.from({ length: N }, (_, i) => cell(lane, i)))));
  const play = h('button', { class: 'btn', onclick: () => loop.playing ? loop.hush() : loop.play() });
  say(play, false, 'Play the beat');
  const el = h('figure', { class: 'try' }, grid, h('div', { class: 'try-bar' }, play, h('button', { class: 'link', onclick: () => { loop.hush(); p.loop.on = false; openCopy(p); } }, 'Keep it as a song')),
    h('figcaption', {}, 'The House preset. Click the squares to make it yours.'));
  return { el, close: () => loop.close() };
}

// Enough for a picture of the loudness, in half the time. What is played has full quality.
const DRAFT = 22050;
// One picture at a time, so that the page stays smooth and sounds do not break up.
let drawing = Promise.resolve();

/** Draws two versions of a sound as buttons. Pressing one plays it, pressing it again stops. */
class Versions {
  constructor({ labels, render, press, caption, top }) {
    this.rows = labels.map((label, i) => {
      const cv = h('canvas', { width: 800, height: 120, 'aria-hidden': 'true' });
      const b = h('button', { class: 'wave', 'aria-pressed': 'false', onclick: () => press(i) }, h('span', {}, icon('play', 16), label), h('span', { class: 'wave-pic waiting' }, cv, h('i')));
      return { b, cv, label };
    });
    this.note = h('figcaption', { role: 'status' }, caption);
    this.el = h('figure', { class: 'try waves' }, this.rows.map(r => r.b), this.note);
    this.sight = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      this.sight.disconnect();
      drawing = drawing.then(() => this._draw(render, top)).catch(() => { this.note.textContent = 'These pictures could not be drawn in this browser.'; });
    }, { root: document.getElementById('app'), rootMargin: '500px' });
    this.sight.observe(this.el);
  }

  /** Both are drawn to the same scale: full level when `top` is 1, otherwise the louder of the two. */
  async _draw(render, top) {
    const all = [], paint = i => {
      const { cv } = this.rows[i];
      cv.parentElement.classList.remove('waiting');
      const peaks = all[i], g = cv.getContext('2d'), { width: w, height } = cv;
      g.fillStyle = i ? '#19d3ae' : '#98a3b1';
      for (let x = 0; x < w; x += 4) {
        let p = 0;
        for (let k = Math.floor(x / w * peaks.length); k < (x + 4) / w * peaks.length; k++) p = Math.max(p, peaks[k] ?? 0);
        const y = Math.max(1, p / top * height / 2);
        g.fillRect(x, height / 2 - y, 2.5, y * 2);
      }
    };
    for (let i = 0; i < 2; i++) { all.push(getPeaks(await render(i))); if (top) paint(i); }
    if (!top) { top = Math.max(...all.map(p => p.reduce((a, b) => Math.max(a, b), .01))); paint(0); paint(1); }
  }

  /** Which version is heard, or -1, and how far along it is from 0 to 1. */
  show(side, at = 0) {
    this.rows.forEach(({ b, label }, i) => {
      if (side !== this.side) { b.setAttribute('aria-pressed', String(i === side)); b.classList.toggle('on', i === side); b.firstChild.replaceChildren(icon(i === side ? 'pause' : 'play', 16), label); }
      if (i === side) b.style.setProperty('--at', at.toFixed(4));
    });
    this.side = side;
  }
}

/** The same phrase without and with an effects preset. */
export function effectFigure() {
  const preset = 'shimmerSpace', melody = LOOPS.find(l => l.id === 'Melody-Soft Piano Hook');
  const build = wet => {
    const p = createProject('Phrase', 84), t = createTrack('synth', 'Melody', 0);
    p.key = { root: 9, scale: 'minor' };
    t.instrument = melody.instrument;
    t.fx = wet ? fxPreset(preset) : { ...t.fx, chain: [] };
    t.clips = [noteClip(0, 8, 'Phrase', melody.notes(p.key).filter(n => n.t < 8))];
    p.tracks = [t]; p.loop = { on: true, start: 0, end: 12 };
    return p;
  };
  const dry = build(false), wet = build(true), project = build(true);
  let side = -1;
  const hear = () => { project.tracks[0].fx = side ? wet.tracks[0].fx : dry.tracks[0].fx; loop.engine?.applyMix(); };
  const loop = new Loop(project, { setup: hear, onstate: on => { if (!on) view.show(side = -1); }, onframe: b => view.show(side, b / 12) });
  const view = new Versions({
    labels: ['Plain', 'With effects'], caption: `A short melody, plain and with the ${FX_PRESETS[preset][1]} preset. Press one, then switch.`,
    render: i => renderMix(i ? wet : dry, new Map(), { seconds: 12 * 60 / 84, sampleRate: DRAFT }),
    press: i => { if (side === i && loop.playing) { loop.hush(); return; } side = i; hear(); if (!loop.playing) loop.play(); },
  });
  return { el: view.el, close: () => { view.sight.disconnect(); loop.close(); } };
}

/** The demo song before and after mastering, played by the demo itself. */
export function masterFigure(demo) {
  const { song } = demo;
  const view = new Versions({
    top: 1, labels: ['Before mastering', 'After mastering'], caption: 'The song at the top of this page, before and after the Even Keel preset.',
    render: i => renderMix(demo.fresh(), new Map(), { bypassMaster: !i, seconds: 32 * 60 / song.bpm, sampleRate: DRAFT }),
    press: i => { const on = demo.playing && demo.mastered === !!i; if (on) { demo.hush(); return; } demo.compare(!!i); if (!demo.playing) demo.toggle(); },
  });
  demo.listen(() => view.show(demo.playing ? +demo.mastered : -1, (demo.beat ?? 0) / 32));
  return { el: view.el, close: () => view.sight.disconnect() };
}

// ── The six steps ────────────────────────────────────────────────────

const SVG = 'http://www.w3.org/2000/svg';
const box = (x, y, w, ht, fill, cls = '', delay = 0) => {
  const r = document.createElementNS(SVG, 'rect');
  for (const [k, v] of Object.entries({ x, y, width: w, height: ht, rx: Math.min(2.5, w / 2, ht / 2), fill, class: cls, style: `--d:${delay}ms` })) r.setAttribute(k, v);
  return r;
};
const [TEAL, VIOLET, CORAL, AMBER, GREY, WHITE] = ['#19d3ae', '#8b7bff', '#ff7a6b', '#ffc24b', '#323a46', '#eef2f6'];
// The outline of a few seconds of music, shared by the last two drawings.
const SHAPE = Array.from({ length: 30 }, (_, i) => (1 - (i % 5) / 6.5) * (.55 + .45 * Math.abs(Math.sin(i * 1.7))));
const CLIPS = [[0, 0, 33, TEAL], [35, 0, 33, TEAL], [70, 0, 50, TEAL], [0, 1, 68, VIOLET], [70, 1, 50, VIOLET], [35, 2, 33, CORAL], [70, 2, 50, CORAL], [70, 3, 50, AMBER]];

/** The same song growing from an empty count to a finished file. */
const DRAWINGS = [
  () => [0, 1, 2, 3].map(i => box(i * 31, i ? 24 : 12, 5, i ? 24 : 36, i ? '#98a3b1' : WHITE, 'grow', i * 110)),
  () => [...[0, 1, 2, 3].map(r => box(0, r * 15 + 1, 120, 12, '#1a1e25')), box(0, 1, 50, 12, TEAL, 'drop')],
  () => CLIPS.map(([x, r, w, c], i) => box(x, r * 15 + 1, w, 12, c, 'drop', i * 45)),
  () => [[TEAL, 14], [VIOLET, 24], [CORAL, 34], [AMBER, 20]].flatMap(([c, y], i) => [box(i * 31 + 5, 0, 3, 60, GREY), box(i * 31, y, 13, 8, c, 'ride', i * 80)]),
  () => SHAPE.map((v, i) => box(i * 4, 30 - v * 29, 2.5, v * 58, TEAL, 'grow', i * 14)),
  () => [box(0, 0, 120, 60, TEAL), ...SHAPE.map((v, i) => box(8 + i * 3.5, 30 - v * 20, 2, v * 40, '#04110e', 'grow', i * 14))],
];
export function stepPicture(i) {
  const el = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 120 60', class: 'step-pic', 'aria-hidden': 'true' })) el.setAttribute(k, v);
  el.append(...DRAWINGS[i]());
  return el;
}

/** A playhead runs across the steps once when they come into view. Pointing at a step plays it again. */
export function runSteps(list) {
  const items = [...list.children], strike = li => { li.classList.remove('hit'); void li.offsetWidth; li.classList.add('hit'); };
  for (const li of items) li.addEventListener('pointerenter', () => strike(li));
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const timers = [], sight = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    sight.disconnect();
    list.classList.add('run');
    items.forEach((li, i) => timers.push(setTimeout(() => strike(li), i * 600)));
  }, { threshold: .5 });
  sight.observe(list);
  return () => { sight.disconnect(); timers.forEach(clearTimeout); };
}
