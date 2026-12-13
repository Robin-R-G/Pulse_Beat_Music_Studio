// Turns a plain melody into a played one. Everything here is rules, not a trained model, and the
// same settings with the same take number always give the same result.
//
// Notes are { p, t, d, v } in beats. A performed note may also carry `x`, which the instruments play:
//   vib    vibrato depth in cents, after `delay` seconds
//   from   semitones away from the note that it slides in from, over `glide` seconds
//   soft   0..1, how gently the note begins
//   swell  -1..1, fades (-) or grows (+) while it sounds
// Notes added by a variation are marked `added`.

import { SCALES } from './music.js';

export const CONTROLS = {
  phrasing: ['Phrasing', 0, 1, 'Shapes each phrase like one breath'],
  dynamics: ['Dynamics', 0, 1, 'Louder on high and strong notes'],
  timing: ['Timing', 0, 1, 'Small, human shifts around the beat'],
  articulation: ['Articulation', -1, 1, 'Short and separate, or long and joined'],
  vibrato: ['Vibrato', 0, 1, 'On held notes only'],
  slides: ['Slides', 0, 1, 'Glides between neighbouring notes'],
};

/** Starting points: [name, description, settings] */
export const FEELS = {
  lyrical: ['Lyrical', 'Joined up, singing', { phrasing: .7, dynamics: .55, timing: .3, articulation: .6, vibrato: .55, slides: .3 }],
  crisp: ['Crisp', 'Short and clear', { phrasing: .35, dynamics: .5, timing: .12, articulation: -.55, vibrato: 0, slides: 0 }],
  relaxed: ['Relaxed', 'Loose, behind the beat', { phrasing: .45, dynamics: .35, timing: .75, articulation: .15, vibrato: .25, slides: .25 }],
  dramatic: ['Dramatic', 'Big contrasts', { phrasing: 1, dynamics: 1, timing: .45, articulation: .4, vibrato: .85, slides: .55 }],
};

export const PLAIN = { phrasing: 0, dynamics: 0, timing: 0, articulation: 0, vibrato: 0, slides: 0 };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r3 = v => Math.round(v * 1000) / 1000;

/** Repeatable random numbers. */
function dice(seed) {
  let a = seed * 2654435761 >>> 0;
  return () => {
    a = a + 0x6D2B79F5 >>> 0;
    let t = Math.imul(a ^ a >>> 15, a | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/** Notes that start together form one step. */
function steps(notes) {
  const out = [];
  for (const n of [...notes].sort((a, b) => a.t - b.t || a.p - b.p)) {
    const last = out.at(-1);
    if (last && n.t - last.t < .03) last.notes.push(n); else out.push({ t: n.t, notes: [n] });
  }
  for (const s of out) { s.end = Math.max(...s.notes.map(n => n.t + n.d)); s.top = s.notes.at(-1).p; s.solo = s.notes.length === 1; }
  return out;
}

/** Splits steps into phrases at rests, and after long notes once a phrase has gone on for two bars. */
export function phrases(notes, beatsPerBar = 4) {
  const out = [];
  let now = null;
  for (const s of steps(notes)) {
    const prev = now?.at(-1);
    if (!prev || s.t - prev.end >= .5 || (s.t - now[0].t >= beatsPerBar * 2 && s.t - prev.t >= 1)) out.push(now = []);
    now.push(s);
  }
  return out;
}

// ── Variation ────────────────────────────────────────────────────────

/** All pitches of the key, low to high, so that melodies can move by scale step. */
const ladder = key => Array.from({ length: 128 }, (_, p) => p).filter(p => SCALES[key.scale][1].includes((p - key.root + 120) % 12));
const rung = (scale, p) => scale.reduce((best, q, i) => Math.abs(q - p) < Math.abs(scale[best] - p) ? i : best, 0);

/**
 * Adds connecting notes, turns and answers. Every original note keeps its pitch and its start;
 * some become shorter to make room.
 */
export function vary(source, amount, { key, seed }) {
  const roll = dice(seed + 101), scale = ladder(key), list = steps(source), out = source.map(n => ({ ...n })), at = new Map(source.map((n, i) => [n, out[i]]));
  const add = (p, t, d, v) => out.push({ p, t: r3(t), d: r3(d), v: r3(clamp(v, .15, 1)), added: true });
  for (const [i, s] of list.entries()) {
    const next = list[i + 1], wants = roll(), which = roll();
    if (!s.solo || wants > amount) continue;
    const n = at.get(s.notes[0]), here = rung(scale, n.p);
    if (next) {
      const there = rung(scale, next.top), rest = next.t - (n.t + n.d), gap = there - here;
      if (rest >= 1) {
        // Answer in the silence, walking towards the next note and stopping one step before it.
        const count = Math.min(3, Math.floor(rest / .5)), dir = Math.sign(gap) || (which < .5 ? 1 : -1);
        for (let k = 0; k < count; k++) add(scale[clamp(there - dir * (count - k), 0, scale.length - 1)], next.t - (count - k) * .5, .42, n.v * (.7 + .06 * k));
        continue;
      }
      if (Math.abs(gap) >= 2 && n.d >= .5) {
        const len = Math.min(.5, n.d / 2), end = n.t + n.d;
        n.d = r3(n.d - len);
        add(scale[here + Math.round(gap / 2)], end - len, len * .95, n.v * .8);
        continue;
      }
    }
    if (n.d >= 1) {
      // A turn: up (or down) to the neighbour and back.
      const end = n.t + n.d, len = Math.min(.25, n.d / 4), dir = which < .6 ? 1 : -1;
      n.d = r3(n.d / 2);
      add(scale[here + dir], n.t + n.d, len, n.v * .75);
      add(n.p, n.t + n.d + len, end - (n.t + n.d + len), n.v * .85);
    }
  }
  return out.sort((a, b) => a.t - b.t || a.p - b.p);
}

// ── Expression ───────────────────────────────────────────────────────

/** Plays the given notes with feeling. Pitches, note count and order never change. */
export function express(notes, c, { bpm, beatsPerBar = 4, seed }) {
  const spb = 60 / bpm, out = [];
  const all = notes.map(n => n.p), low = Math.min(...all), span = Math.max(5, Math.max(...all) - low);
  for (const phrase of phrases(notes, beatsPerBar)) {
    const t0 = phrase[0].t, length = Math.max(.01, phrase.at(-1).t - t0);
    for (const [i, s] of phrase.entries()) {
      // Each step has its own dice, so that moving one control does not reshuffle the others.
      const roll = dice(seed * 7919 + Math.round(s.t * 480) + 1), late = roll(), shade = roll(), slideDice = roll(), rateDice = roll();
      const prev = phrase[i - 1], next = phrase[i + 1], last = !next && phrase.length > 1, u = (s.t - t0) / length;
      const arc = phrase.length > 2 ? Math.sin(Math.PI * u ** .8) : .5, strong = s.t % beatsPerBar < .05 ? 1 : s.t % 1 < .05 ? .4 : -.4;
      // A phrase starts a touch late and the rest leans around the beat. Never more than 45 ms, or a
      // third of the way to the neighbouring notes.
      const want = c.timing * (.045 * (late * 1.5 - .5) + (i ? 0 : .012)) / spb, room = .33 * Math.min(prev ? s.t - prev.t : 1, next ? next.t - s.t : 1);
      const shift = clamp(want, -Math.min(room, s.t), room);
      for (const n of s.notes) {
        const height = (n.p - low) / span - .5, x = {};
        const v = n.v + c.dynamics * (.2 * height + .09 * strong + .05 * (shade - .5)) + c.phrasing * (.2 * (arc - .5) - (last ? .08 : 0));
        let { d } = n;
        const gap = next ? next.t - s.t : Infinity;
        if (c.articulation < 0) d *= 1 + c.articulation * .62;
        else if (c.articulation > 0 && next) { const full = gap + .04; if (d < full) d += (full - d) * c.articulation; }
        if (last && c.articulation >= 0) d *= 1 - .14 * c.phrasing; // a breath
        const secs = d * spb, touches = prev && s.t - prev.end < .12;
        if (c.articulation > .05 && touches) x.soft = r3(c.articulation * .5);
        if (c.phrasing > .05 && secs > .7) x.swell = r3(c.phrasing * (last ? -.6 : u < .6 ? .5 : -.25));
        if (s.solo) {
          if (c.vibrato > .02 && secs >= .4) {
            x.vib = Math.round(c.vibrato * (16 + 26 * Math.min(1, (secs - .4) / 1.4)));
            x.delay = r3(Math.min(.35, secs * .3));
            x.rate = r3(5 + rateDice * .7);
          }
          const jump = prev?.solo ? prev.top - n.p : 0;
          if (touches && jump && Math.abs(jump) <= 12 && slideDice < c.slides * (Math.abs(jump) > 2 ? 1 : .6)) {
            x.from = clamp(jump, -5, 5);
            x.glide = r3(Math.min(secs * .35, .05 + .09 * c.slides));
          } else if (!prev && secs > .4 && slideDice < c.slides * .4) { x.from = -1; x.glide = .08; }
        }
        out.push({ p: n.p, t: r3(Math.max(0, n.t + shift)), d: r3(Math.max(.05, d)), v: r3(clamp(v, .12, 1)), ...(Object.keys(x).length && { x }), ...(n.added && { added: true }) });
      }
    }
  }
  return out;
}

/** mode: 'faithful' keeps exactly the source notes, 'variation' adds to them. */
export function perform(source, { mode, controls, variation = .5, seed = 1 }, song) {
  if (!source.length) return [];
  return express(mode === 'variation' ? vary(source, variation, { key: song.key, seed }) : source, { ...PLAIN, ...controls }, { ...song, seed });
}

/** Counts for the panel, so that it describes what was really done. */
export const summary = notes => ({
  notes: notes.length, added: notes.filter(n => n.added).length, vibrato: notes.filter(n => n.x?.vib).length, slides: notes.filter(n => n.x?.from).length,
});
