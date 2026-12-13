// A short song on the landing page, played by the studio's own engine. Every control here does what
// it does in the studio. Sound starts only when the visitor presses play.

import { h, icon, iconBtn } from '../ui.js';
import { Engine, clipBeats, playNote } from '../engine.js';
import { createProject, createTrack, noteClip, uid } from '../storage.js';
import { LOOPS } from '../music.js';
import { fxPreset, masterPreset } from '../presets.js';
import { EFFECTS, makeEffect } from '../effects.js';
import { DRUM_LANES } from '../instruments.js';

const BARS = 8, BEATS = BARS * 4;
// [track name, loop, bars where it starts, volume, pan, effect preset]
const PARTS = [
  ['Drums', 'beat-lofi-dusty', [0, 2, 4, 6], .85, 0, 'crushedDrums'],
  ['Bass', 'Bass-Lazy Walk', [0, 4], .7, 0, 'solidBass'],
  ['Keys', 'Chords-Late Night Keys', [0, 4], .62, -.18, 'lofiKeys'],
  ['Melody', 'Melody-Soft Piano Hook', [2], .7, .22, 'shimmerSpace'],
];

/** Only one thing on the page sounds at a time. */
export const stage = { now: null, take(player) { if (this.now !== player) this.now?.hush(); this.now = player; } };

export function demoSong() {
  const p = createProject('Late bus home', 84);
  p.key = { root: 9, scale: 'minor' };
  p.loop = { on: true, start: 0, end: BEATS };
  p.master = masterPreset('universal', 1, p.master);
  p.tracks = PARTS.map(([name, id, at, volume, pan, fx], i) => {
    const loop = LOOPS.find(l => l.id === id), t = createTrack(loop.type, name, i);
    return Object.assign(t, { instrument: loop.instrument, volume, pan, fx: fxPreset(fx), clips: at.map(b => noteClip(b * 4, loop.bars * 4, loop.name, loop.notes(p.key))) });
  });
  return p;
}

/** A copy that becomes a song of its own in My songs. */
export function demoCopy(p) {
  const c = structuredClone(p), now = Date.now();
  c.loop.on = false;
  c.tracks.forEach(t => { t.id = uid(); t.muted = t.soloed = false; t.clips.forEach(k => { k.id = uid(); }); });
  return { ...c, id: uid(), createdAt: now, updatedAt: now };
}

/** Draws the notes of a clip. The ones that sound at `now` (beats into the clip) light up. */
function notesPicture(track, clip) {
  const drums = track.type === 'drums', ps = clip.notes.map(n => n.p), lo = drums ? 0 : Math.min(...ps) - 2, hi = drums ? DRUM_LANES.length - 1 : Math.max(...ps) + 2, H = 40, row = H / (hi - lo + 1), W = clip.len * 16;
  const cv = h('canvas', { width: W, height: H }), g = cv.getContext('2d');
  let shown = null;
  const draw = now => {
    const lit = new Set(now == null ? [] : clip.notes.filter(n => now >= n.t && now < n.t + Math.max(.2, n.d))), key = clip.notes.flatMap((n, i) => lit.has(n) ? [i] : []).join();
    if (key === shown) return;
    shown = key;
    g.clearRect(0, 0, W, H);
    for (const n of clip.notes) {
      const on = lit.has(n), tall = Math.max(2, row - 1), grow = on ? 1.5 : 0;
      g.fillStyle = on ? '#fff' : track.color;
      g.globalAlpha = on ? 1 : .4 + n.v * .6;
      g.fillRect(n.t * 16, (drums ? n.p : hi - n.p) * row - grow, Math.max(drums && on ? 4 : 2, n.d * 16 - 1), tall + grow * 2);
    }
  };
  draw(null);
  return { cv, draw, clip };
}

export class Demo {
  constructor(openCopy) {
    this.song = demoSong();
    this.pictures = [];
    this.listeners = [];
    this.mastered = true;
    const { song } = this;
    this.head = h('div', { class: 'demo-head' });
    this.play = h('button', { class: 'demo-play', 'aria-label': 'Play the demo song', onclick: () => this.toggle() }, icon('play', 26));
    this.clock = h('output', { class: 'demo-clock' }, '1.1');
    this.sides = ['Original', 'Mastered'].map((label, i) => h('button', { 'aria-pressed': String(!!i), class: i ? 'on' : '', onclick: () => this.compare(!!i) }, label));
    // Keeps the pause button within reach while the song plays on further down the page.
    this.mini = h('div', { class: 'mini-player', hidden: true, role: 'group', 'aria-label': 'Demo song' },
      h('button', { class: 'demo-play', 'aria-label': 'Pause the demo song', onclick: () => this.hush() }, icon('pause', 18)), h('span', {}, song.name),
      h('span', { class: 'mini-bars', 'aria-hidden': 'true' }, song.tracks.map(t => h('i', { style: `--c:${t.color}`, data: { level: t.id } }))));
    this.state = h('p', { class: 'demo-note', role: 'status' }, 'Made only with sounds from the library. Nothing plays until you press the button.');
    this.el = h('section', { class: 'demo', 'aria-label': 'Playable song made in Pulse Beat' },
      h('div', { class: 'demo-bar' },
        iconBtn('start', 'Back to the start', () => this.seek(0)), this.play, this.clock,
        h('span', { class: 'demo-title' }, h('b', {}, song.name), h('small', {}, `${song.bpm} BPM, A minor`)),
        h('div', { class: 'segmented', role: 'group', 'aria-label': 'Compare mastering' }, this.sides)),
      h('div', { class: 'demo-ruler', 'aria-hidden': 'true' }, Array.from({ length: BARS }, (_, i) => h('span', {}, String(i + 1)))),
      h('div', { class: 'demo-rows' }, song.tracks.map(t => this._row(t)), this.head),
      h('div', { class: 'demo-foot' }, this.state, h('button', { class: 'btn', onclick: () => { this.close(); openCopy(demoCopy(song)); } }, 'Open this song in the studio')));
    this.sight = new IntersectionObserver(([e]) => { this.away = !e.isIntersecting; this._dock(); });
    this.sight.observe(this.el);
  }

  _row(t) {
    const toggle = (key, letter, word) => {
      const b = h('button', { class: `ms ${key}`, 'aria-pressed': 'false', 'aria-label': `${word} ${t.name}`, title: word, onclick: () => { t[key] = !t[key]; b.classList.toggle('on', t[key]); b.setAttribute('aria-pressed', String(t[key])); this._mix(); } }, letter);
      return b;
    };
    const vol = h('input', { type: 'range', min: 0, max: 1.25, step: .01, 'aria-label': `${t.name} volume`, oninput: () => { t.volume = +vol.value; this._mix(); } });
    vol.value = t.volume;
    return h('div', { class: 'demo-row', data: { track: t.id }, style: `--c:${t.color}` },
      h('div', { class: 'demo-track', data: { level: t.id } }, h('b', {}, t.name), toggle('muted', 'M', 'Mute'), toggle('soloed', 'S', 'Solo'), vol),
      h('div', { class: 'demo-lane', onpointerdown: e => { const b = e.currentTarget.getBoundingClientRect(); this.seek((e.clientX - b.left) / b.width * BEATS); } },
        t.clips.map(c => h('div', { class: 'demo-clip', style: `left:${c.start / BEATS * 100}%;width:${clipBeats(c, 1) / BEATS * 100}%` }, h('span', {}, c.name), this._picture(t, c)))));
  }

  _picture(t, c) { const p = notesPicture(t, c); this.pictures.push(p); return p.cv; }

  get playing() { return !!this.engine?.playing; }
  /** Where the song is, in beats, or null when it is not playing. */
  get beat() { const e = this.engine; return this.playing ? Math.max(0, e.position(e.ctx.currentTime - e.outputLatency)) % BEATS : null; }
  fresh() { return demoSong(); }
  listen(fn) { this.listeners.push(fn); }

  _mix() {
    const { tracks } = this.song, solo = tracks.some(t => t.soloed);
    for (const t of tracks) this.el.querySelector(`[data-track="${t.id}"]`).classList.toggle('quiet', t.muted || (solo && !t.soloed));
    this.engine?.applyMix();
  }

  async ready() {
    this.loading ??= (async () => {
      const e = new Engine();
      await e.init(this.song);
      if (this.closed) { e.destroy(); return; }
      e.beat = this.from ?? 0;
      this.engine = e;
      this._side();
    })().catch(err => { this.loading = null; throw err; });
    await this.loading;
    return this.engine;
  }

  async toggle() {
    if (this.playing) { this.hush(); return; }
    stage.take(this);
    this.play.disabled = true;
    try {
      const e = await this.ready();
      if (!e || stage.now !== this) return;
      await e.play();
    } catch (err) { this.state.textContent = `The demo could not start: ${err.message}`; return; } finally { this.play.disabled = false; }
    this._show();
    this._frame();
  }
  hush() { if (this.playing) { this.engine.stop(); this._show(); } }

  /** One note of the harp, with a little room around it. Mixes with the song when it plays. */
  async pluck(pitch, vel, wait = 0) {
    if (!this.playing) stage.take(this);
    const e = await this.ready().catch(() => null);
    if (!e || this.closed) return;
    if (e.ctx.state !== 'running') e.ctx.resume();
    if (!this.room) {
      const f = makeEffect('reverb', { type: 'hall', mix: .3, decay: 3 });
      this.room = EFFECTS.reverb.build(e.ctx, f.p, { bpm: this.song.bpm, key: this.song.key });
      this.room.output.connect(e.graph.bus);
    }
    playNote(e.ctx, this.room.input, e.buffers, { type: 'synth', instrument: 'piano' }, pitch, vel, e.ctx.currentTime + .01 + wait, 1.6);
  }

  _dock() { this.mini.hidden = !(this.playing && this.away); }

  _show() {
    const on = this.playing;
    this.play.replaceChildren(icon(on ? 'pause' : 'play', 26));
    this.play.setAttribute('aria-label', on ? 'Pause the demo song' : 'Play the demo song');
    this.el.classList.toggle('playing', on);
    this._dock();
    if (on) this.state.textContent = 'This is the studio\'s own sound engine. Mute a part, move a slider, or compare the mastering.';
    else { this.pictures.forEach(p => p.draw(null)); this._levels(true); }
    this.listeners.forEach(fn => fn());
  }

  _frame() {
    const beat = this.beat;
    if (this.closed || beat == null) return;
    this._position(beat);
    for (const p of this.pictures) { const at = beat - p.clip.start; p.draw(at >= 0 && at < p.clip.len ? at : null); }
    this._levels();
    this.listeners.forEach(fn => fn());
    requestAnimationFrame(() => this._frame());
  }

  /** Real levels, read after each track's volume, mute and solo. */
  _levels(off = false) {
    this.buf ??= new Float32Array(1024);
    for (const t of this.song.tracks) {
      let p = 0;
      const meter = !off && this.engine.graph.strip(t.id)?.meter;
      if (meter) { meter.getFloatTimeDomainData(this.buf); for (const v of this.buf) p = Math.max(p, Math.abs(v)); }
      t === this.song.tracks[0] && this.kick?.(p);
      const v = Math.max(0, Math.min(1, (20 * Math.log10(p + 1e-6) + 42) / 42)).toFixed(3);
      for (const el of [this.el, this.mini]) el.querySelector(`[data-level="${t.id}"]`).style.setProperty('--v', v);
    }
  }

  _position(beat) {
    const b = Math.max(0, beat) % BEATS;
    this.head.style.setProperty('--at', b / BEATS);
    this.clock.textContent = `${Math.floor(b / 4) + 1}.${Math.floor(b % 4) + 1}`;
  }

  seek(beat) { this.from = beat; this.engine?.seek(beat); this._position(beat); }

  compare(on) {
    this.mastered = on;
    this.sides.forEach((b, i) => { b.classList.toggle('on', !!i === on); b.setAttribute('aria-pressed', String(!!i === on)); });
    this._side();
  }
  _side() { if (this.engine) { this.engine.graph.bypass = !this.mastered; this.engine.applyMix(); } }

  close() { if (this.closed) return; this.closed = true; this.sight.disconnect(); this.engine?.stop(); this.engine?.destroy(); if (stage.now === this) stage.now = null; }
}
