// The harp at the top of the landing page. It has one string for every note the demo song can use.
// Every movement is a note: the song plucks the strings, and so does the visitor. The song's notes
// are shown silently until somebody plays a string, because a page must not start to sound by itself.
// From then on every string that a visitor touches is heard, and nothing moves in silence.

import { h, icon } from '../ui.js';
import { noteName, inKey } from '../music.js';
import { Strings } from './strings.js';
import { stage } from './demo.js';

const LOW = 45, HIGH = 91, BEATS = 32, NECK = [1, 7], BOARD = [0]; // drum lanes that shake the frame
const CHORDS = [[9, 0, 4], [5, 9, 0], [0, 4, 7], [7, 11, 2]]; // Am, F, C, G as note classes
const STILL = matchMedia('(prefers-reduced-motion: reduce)');
const KEY = 'pulsar-motion';

export class Harp {
  constructor(demo) {
    this.demo = demo;
    const { song } = demo;
    const pitches = [];
    for (let p = HIGH; p >= LOW; p--) if (inKey(p, song.key)) pitches.push(p); // short strings first
    this.strings = pitches.map((p, i) => ({ p, u: i / (pitches.length - 1), e: 0, t: 0, color: '#fff', at: .4, hz: 5 + (p - LOW) / 8, ring: 1.5 - (p - LOW) / 46 }));
    this.notes = song.tracks.flatMap(track => track.clips.flatMap(c => c.notes.map(n => ({ b: c.start + n.t, p: n.p, v: n.v, d: n.d * 60 / song.bpm, track })))).sort((a, b) => a.b - b.b);
    this.sound = new Strings(pitches);
    this.dots = [];
    this.shake = { neck: 0, board: 0 };
    this.ghost = -2.5; // beats until the silent performance begins, so the opening strum can ring out
    this.chord = 0;
    this.moving = !STILL.matches && localStorage.getItem(KEY) !== 'off';

    this.canvas = h('canvas', {
      'aria-hidden': 'true',
      onpointerenter: e => { if (e.pointerType === 'mouse') this.sound.near(); },
      onpointerdown: e => this._down(e), onpointermove: e => this._move(e), onpointerleave: () => { this.x = null; },
      onpointerup: e => this._up(e), onpointercancel: () => { this.held = this.tap = false; this.x = null; },
    });
    this.motion = h('button', { class: 'btn harp-motion', onclick: () => this._toggleMotion() });
    this.mute = h('button', { class: 'btn harp-motion', hidden: true, onclick: () => { this.live = !this.live; this._label(); } });
    this.hint = h('p', { role: 'status' });
    this._label();
    this.el = h('div', { class: 'harp' }, this.canvas,
      h('div', { class: 'harp-bar' },
        this.hint,
        h('div', {}, h('button', { class: 'btn', onclick: () => this.strum() }, 'Strum a chord'), this.mute, !STILL.matches && this.motion)));
    this.g = this.canvas.getContext('2d');
    this.ctl = new AbortController();
    this.sizer = new ResizeObserver(() => this._size());
    this.sizer.observe(this.canvas);
    this.sight = new IntersectionObserver(([e]) => { this.seen = e.isIntersecting; this.sound.rest(!this.seen); this.wake(); });
    this.sight.observe(this.canvas);
    // The recordings are made once the page has settled, so the first pluck does not have to wait for them.
    this._later(() => this.sound.prepare().catch(() => {}), 600);
    if (this.moving) this.strings.slice().reverse().forEach((s, i) => this._later(() => this._pluck(s, .7, '#eef2f6', .45), 250 + i * 34));
  }

  _later(fn, ms) { setTimeout(() => { if (!this.closed) fn(); }, ms); }

  close() { this.closed = true; this.sizer.disconnect(); this.sight.disconnect(); this.sound.close(); }

  // ── Playing ────────────────────────────────────────────────────────

  /** Sets a string in motion. Makes no sound. */
  _pluck(s, vel, color, at = .4, seconds = 0) {
    s.e = Math.max(s.e, Math.min(1, vel));
    s.color = color;
    s.at = at;
    s.t = 0;
    s.fade = Math.max(s.ring * .45, seconds * .7); // long notes ring longer
    this.dots.push({ s, at, color, life: 1, size: 3 + vel * 4 });
    this.wake();
  }

  /** Plays a string out loud. The silent performance ends here, so that what moves is what is heard. */
  _sound(s, vel, wait = 0) {
    if (!this.demo.playing && stage.now) stage.take(this.demo);
    if (!this.live) { this.live = this.played = true; this.moving = false; this._label(); }
    this.sound.pluck(s.p, vel, wait);
  }

  strum() {
    const classes = CHORDS[this.chord++ % CHORDS.length];
    const picked = this.strings.filter(s => classes.includes(s.p % 12) && s.p <= 86).reverse();
    picked.forEach((s, i) => {
      this._later(() => this._pluck(s, .9, '#eef2f6', .45), i * 45);
      this._sound(s, .55 - i * .015, i * .045);
    });
  }

  _point(e) { const r = this.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  _hit(s, y, sound, vel, wait = 0) {
    const [a, b] = this._ends(s);
    this._pluck(s, vel, '#eef2f6', Math.max(.12, Math.min(.88, (y - a) / (b - a))));
    if (sound) this._sound(s, .35 + vel * .4, wait);
  }

  _down(e) {
    if (e.button) return;
    const [x, y] = this._point(e);
    this.held = true;
    this.x = x;
    // A finger may only be scrolling the page, so a touch sounds when it lifts or moves sideways.
    if (e.pointerType === 'touch') { this.tap = true; return; }
    this.canvas.setPointerCapture?.(e.pointerId);
    this._hit(this._nearest(x), y, true, .9);
  }

  _move(e) {
    const [x, y] = this._point(e), from = this.x;
    this.x = x;
    if (from == null) return;
    const [a, b] = from < x ? [from, x] : [x, from], vel = Math.min(1, .45 + (b - a) / 60);
    const crossed = from < x ? this.strings : this.strings.slice().reverse();
    let n = 0;
    for (const s of crossed) {
      const sx = this._x(s), [top, end] = this._ends(s);
      if (sx <= a || sx > b || y < top - 20 || y > end + 20) continue;
      this.tap = false;
      // A fast sweep reports several strings at once. They are still heard one after the other.
      this._hit(s, y, this.held || this.live, vel, Math.min(.06, n++ * .009));
    }
  }

  _up(e) {
    this.sound.wake();
    if (this.tap) { const [x, y] = this._point(e); this._hit(this._nearest(x), y, true, .9); }
    this.held = this.tap = false;
    if (e.pointerType === 'touch') this.x = null;
  }

  _nearest(x) { return this.strings.reduce((a, b) => Math.abs(this._x(b) - x) < Math.abs(this._x(a) - x) ? b : a); }

  _toggleMotion() {
    this.moving = !this.moving;
    if (this.moving) this.live = false;
    try { localStorage.setItem(KEY, this.moving ? 'on' : 'off'); } catch { /* private window: the choice lasts for this visit */ }
    this._label();
    this.wake();
  }
  _label() {
    this.mute.hidden = !this.live && !this.played;
    this.mute.replaceChildren(icon('sounds', 16), this.live ? 'Sound on' : 'Sound off');
    this.mute.setAttribute('aria-pressed', String(!!this.live));
    this.hint.textContent = this.live ? 'Sweep across the strings. They are tuned to the song below.' : this.moving ? 'The harp is playing silently. Click a string to turn the sound on.' : 'Click a string to play it. They are tuned to the song below.';
    this.motion.replaceChildren(icon(this.moving ? 'pause' : 'play', 16), this.moving ? 'Stop motion' : 'Start motion');
  }

  // ── Following the song ─────────────────────────────────────────────

  /** Plucks every note between two moments of the song. */
  _follow(from, to, loud) {
    if (to < from) { this._follow(from, BEATS, loud); from = 0; }
    if (to - from > 1) return; // the page was in the background, or somebody jumped
    const solo = loud && this.demo.song.tracks.some(t => t.soloed);
    for (const n of this.notes) {
      if (n.b < from || n.b >= to || (loud && (n.track.muted || (solo && !n.track.soloed) || !n.track.volume))) continue;
      const vel = n.v * (loud ? 1 : .6);
      if (n.track.type === 'drums') {
        if (BOARD.includes(n.p)) this.shake.board = Math.max(this.shake.board, vel);
        if (NECK.includes(n.p)) this.shake.neck = Math.max(this.shake.neck, vel);
        continue;
      }
      const s = this.strings.find(x => x.p === n.p);
      if (s) this._pluck(s, vel, n.track.color, { Bass: .7, Keys: .5, Melody: .3 }[n.track.name] ?? .5, n.d);
    }
  }

  wake() {
    if (this.running || this.closed || !this.seen) return;
    this.running = true;
    this.last = null;
    requestAnimationFrame(t => this._frame(t));
  }

  _frame(now) {
    if (this.closed || !this.seen) { this.running = false; return; }
    const dt = this.last ? Math.min(.1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    const beat = this.demo.beat;
    if (beat != null) {
      if (this.beat != null) this._follow(this.beat, beat, true);
      this.ghost = beat;
    } else if (this.moving) {
      const next = this.ghost + dt * this.demo.song.bpm / 60;
      if (next > 0) this._follow(Math.max(0, this.ghost), next % BEATS, false);
      this.ghost = next >= BEATS ? next % BEATS : next;
    }
    this.beat = beat;

    let busy = beat != null || this.moving;
    for (const s of this.strings) {
      s.t += dt;
      s.e = s.e < .012 ? 0 : s.e * Math.exp(-dt / s.fade);
      busy ||= s.e > 0;
    }
    for (const k of ['neck', 'board']) { const v = this.shake[k]; this.shake[k] = v < .01 ? 0 : v * Math.exp(-dt / .16); busy ||= v > 0; }
    for (const d of this.dots) d.life -= dt / .5;
    this.dots = this.dots.filter(d => d.life > 0);
    this.time = now / 1000;
    this._draw();
    if (busy || this.dots.length) requestAnimationFrame(t => this._frame(t)); else this.running = false;
  }

  // ── Drawing ────────────────────────────────────────────────────────

  _size() {
    const { clientWidth: w, clientHeight: ht } = this.canvas, r = Math.min(2, devicePixelRatio || 1);
    if (!w) return;
    this.w = w; this.ht = ht;
    this.canvas.width = w * r; this.canvas.height = ht * r;
    this.g.setTransform(r, 0, 0, r, 0, 0);
    this._draw();
  }

  _x(s) { return 14 + s.u * (this.w - 40); }
  /** Top and bottom of a string. The frame follows the curve of a real harp: long strings on the right. */
  _ends({ u }) {
    const sway = STILL.matches ? 0 : 1, t = (this.time ?? 0) * 60, { ht } = this, bow = Math.sin(Math.PI * u);
    return [
      ht * (.33 - .27 * u + .055 * Math.sin(u * Math.PI * 2)) + sway * bow * this.shake.neck * 5 * Math.sin(t),
      ht * (.5 + .42 * u ** .8) + sway * bow * this.shake.board * 9 * Math.cos(t * .7),
    ];
  }

  _draw() {
    const { g, w, ht } = this;
    if (!w) return;
    g.clearRect(0, 0, w, ht);
    const gap = (w - 40) / (this.strings.length - 1), still = STILL.matches;
    g.lineCap = 'round';
    for (const s of this.strings) {
      const x = this._x(s), [a, b] = this._ends(s), L = b - a, root = s.p % 12 === 9;
      const thick = .8 + (HIGH - s.p) / 32;
      g.globalAlpha = 1;
      g.strokeStyle = root ? '#6d7886' : '#3a434f';
      g.lineWidth = thick;
      if (!s.e) { g.beginPath(); g.moveTo(x, a); g.lineTo(x, b); g.stroke(); continue; }
      const A = still ? 0 : s.e * Math.min(gap * .55, 4 + L / 45);
      // The blur of a fast string: everything between its two turning points.
      g.fillStyle = s.color;
      g.globalAlpha = .12 + .22 * s.e;
      g.beginPath(); g.moveTo(x, a); g.quadraticCurveTo(x + A * 2, a + L * s.at, x, b); g.quadraticCurveTo(x - A * 2, a + L * s.at, x, a); g.fill();
      const swing = A * Math.cos(s.t * s.hz * 6.283), over = A * .3 * Math.cos(s.t * s.hz * 12.566 + 1);
      g.beginPath(); g.moveTo(x, a);
      for (let i = 1; i <= 16; i++) { const v = i / 16; g.lineTo(x + swing * Math.sin(Math.PI * v) + over * Math.sin(2 * Math.PI * v), a + L * v); }
      g.globalAlpha = 1; g.stroke();
      g.strokeStyle = s.color;
      g.globalAlpha = s.e * .3; g.lineWidth = thick + 5; g.stroke();
      g.globalAlpha = Math.min(1, s.e * 2); g.lineWidth = thick + .6 + s.e * 1.4; g.stroke();
    }
    for (const d of this.dots) {
      const [a, b] = this._ends(d.s);
      g.globalAlpha = d.life; g.fillStyle = d.color;
      g.beginPath(); g.arc(this._x(d.s), a + (b - a) * d.at, d.size * (.5 + d.life / 2), 0, 7); g.fill();
    }
    g.globalAlpha = 1;
    const rail = (k, width, color) => {
      g.strokeStyle = color; g.lineWidth = width; g.beginPath();
      for (let i = 0; i <= 40; i++) { const u = i / 40 * 1.06 - .02; g.lineTo(14 + u * (w - 40), this._ends({ u })[k]); }
      g.stroke();
    };
    rail(0, 5, '#c6cfd9'); rail(1, 7, '#c6cfd9');
    g.fillStyle = '#0b0d10';
    for (const s of this.strings) { g.beginPath(); g.arc(this._x(s), this._ends(s)[0], 1.5, 0, 7); g.fill(); }
    g.font = '600 12px Bahnschrift, "Segoe UI", sans-serif'; g.fillStyle = '#98a3b1'; g.textAlign = 'center';
    for (const s of this.strings) if (s.p % 12 === 9) g.fillText(noteName(s.p), this._x(s), this._ends({ u: s.u })[1] + 22);
  }
}
