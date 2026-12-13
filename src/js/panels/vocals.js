// Vocal tools: cleanup, pitch editing, voice styles and harmonies. The recording itself is never
// changed. Results are new audio that the clip points to, and the way back is kept with the clip.

import { h, icon, slider, select, toast, drag, fmtPct, fmtDb } from '../ui.js';
import { VOICE_STYLES } from '../presets.js';
import { makeEffect } from '../effects.js';
import { SCALES, noteName, isBlack, inKey } from '../music.js';
import { toScale, midi } from '../dsp/pitch.js';

const VIEWS = { clean: 'Clean up', pitch: 'Pitch editor', voice: 'Voice styles', harmony: 'Harmonies' };
const INTERVALS = {
  third: ['Third above', { steps: 2 }], thirdDown: ['Third below', { steps: -2 }], fifth: ['Fifth above', { steps: 4 }], fourthDown: ['Fourth below', { steps: -3 }],
  sixth: ['Sixth above', { steps: 5 }], octave: ['Octave above', { semis: 12 }], octaveDown: ['Octave below', { semis: -12 }], unison: ['Doubled', { detune: .12 }],
};
const ROW = 16, PXS = 110;
const allowed = key => Array.from({ length: 12 }, (_, i) => SCALES[key.scale][1].includes((i - key.root + 12) % 12));

export class Vocals {
  constructor(studio) {
    this.s = studio;
    this.view = 'clean';
    this.amounts = { noise: .5, echo: 0, tone: 0 };
    this.parts = [{ interval: 'third', level: -8, pan: -.4 }];
    this.side = 1;
  }

  /** Stops listening and forgets unsaved previews, for when another clip or song state is shown. */
  leave() { this.player?.stop(); this.player = null; this.preview = null; }

  render() {
    const { s } = this, hit = s.audioTarget();
    const tabs = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Vocal tools' }, Object.entries(VIEWS).map(([id, label]) =>
      h('button', { class: this.view === id ? 'on' : '', 'aria-pressed': String(this.view === id), onclick: () => { this.leave(); this.view = id; s.renderPanel(); } }, label)));
    const clip = hit?.clip;
    if (this.clipId !== clip?.id || this.source !== clip?.audioId) {
      this.leave();
      this.notes = null; // they describe sound that is no longer there (after undo, for example)
      this.clipId = clip?.id; this.source = clip?.audioId;
    }
    const bar = h('div', { class: 'panel-bar' }, tabs, clip ? h('span', {}, h('strong', { style: `color:${hit.track.color}` }, clip.name)) : h('span', { class: 'hint' }, 'Select a recording in the timeline.'),
      clip?.raw && h('button', { class: 'btn sm', onclick: () => this.restore(clip) }, icon('undo', 15), 'Restore original recording'));
    const body = this.view === 'voice' ? this._voice() : !clip
      ? h('div', { class: 'empty' }, h('p', {}, 'These tools work on recorded or imported audio. Record a take or import a file, then select its clip.'))
      : { clean: () => this._clean(clip), pitch: () => this._pitch(hit), harmony: () => this._harmony(hit) }[this.view]();
    return h('div', { class: `fx vocals view-${this.view}` }, bar, body);
  }

  restore(clip) {
    const { raw } = clip;
    clip.audioId = raw.audioId;
    clip.offset += raw.from;
    delete clip.raw;
    delete clip.pitch;
    this.notes = null;
    this.s.commit();
    toast('The original recording is back.');
  }

  /** Points a clip at processed audio that starts `from` seconds into its current audio. */
  _swap(clip, audioId, from) {
    clip.raw = { audioId: clip.raw?.audioId ?? clip.audioId, from: (clip.raw?.from ?? 0) + from };
    clip.audioId = audioId;
    clip.offset -= from;
  }

  /** Original / processed switch and play button for a ready preview. */
  _compare(label, trackId, get) {
    const { s } = this, on = !!this.player;
    const play = () => s.attempt(async () => {
      if (this.player) { this.player.stop(); return; }
      const { buffers, gains } = await get();
      this.player = await s.engine.compare(buffers, { trackId, pick: this.side, gains, onEnd: () => { this.player = null; s.renderPanel(); } });
      s._transportChanged();
      s.renderPanel();
    });
    const side = (text, i) => h('button', { class: this.side === i ? 'on' : '', 'aria-pressed': String(this.side === i), onclick: () => { this.side = i; this.player?.pick(i); s.renderPanel(); } }, text);
    return h('div', { class: 'row-btns' }, h('button', { class: 'btn', onclick: play }, icon(on ? 'stop' : 'play', 15), on ? 'Stop' : 'Listen'),
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Compare' }, side('Original', 0), side(label, 1)));
  }

  // ── Clean up ───────────────────────────────────────────────────────

  _clean(clip) {
    const { s, amounts } = this, any = Object.values(amounts).some(Boolean);
    const ctl = (key, label, about) => h('section', { class: 'card' }, slider({
      label, min: 0, max: 1, step: .01, value: amounts[key], def: 0, fmt: v => v ? fmtPct(v) : 'Off',
      oninput: v => { amounts[key] = v; this.preview = null; this.player?.stop(); }, onchange: () => s.renderPanel(),
    }), h('p', { class: 'hint' }, about));
    const get = async () => {
      if (this.preview) return this.preview;
      // Up to 15 seconds, starting at the playhead when it is over the clip.
      const spb = 60 / s.project.bpm, into = (s.engine.position() - clip.start) * spb, start = into > 0 && into < clip.dur - 1 ? into : 0, secs = Math.min(15, clip.dur - start);
      const part = s.region(clip), lead = clip.offset - part.from + start, sr = part.sr;
      const out = await s.work('Cleaning the preview…', run => run('cleanup', { channels: part.channels, sr, amounts: { ...amounts } }));
      const cut = ch => s.makeBuffer(ch.map(d => d.slice(Math.round(lead * sr), Math.round((lead + secs) * sr))), sr);
      return this.preview = { buffers: [cut(part.channels), cut(out)] };
    };
    return h('div', { class: 'cards' },
      ctl('noise', 'Background noise', 'Learns steady noise, such as hiss, fans and hum, from the quietest moments.'),
      ctl('echo', 'Room echo', 'Turns down the tail that follows each word. Strong settings can sound dry.'),
      ctl('tone', 'Tonal balance', 'Moves boomy, dull or thin recordings towards an even vocal tone.'),
      h('section', { class: 'card wide' }, h('h3', {}, 'Compare, then apply'),
        any ? this._compare('Cleaned', s.audioTarget().track.id, get) : h('p', { class: 'hint' }, 'Raise at least one control.'),
        h('button', { class: 'btn primary', disabled: !any, onclick: () => this.applyClean(clip.id) }, 'Apply to clip'),
        h('p', { class: 'hint' }, 'Listen plays up to 15 seconds from the playhead. Applying keeps your recording: Undo or "Restore original recording" brings it back.')));
  }

  applyClean(id) {
    const { s } = this;
    return s.busy('Cleaning the recording…', async run => {
      const { clip } = s.findClip(id), audio = clip.audioId, part = s.region(clip);
      const out = await run('cleanup', { channels: part.channels, sr: part.sr, amounts: { ...this.amounts } });
      const now = s.findClip(id)?.clip;
      if (now?.audioId !== audio) { toast('The clip changed meanwhile, so nothing was applied.'); return; }
      const key = await s.storeSound(out, part.sr, `${clip.name} cleaned`);
      this._swap(now, key, part.from);
      delete now.pitch; // pitch edits are part of the sound that was just cleaned
      s.commit();
      toast('Cleanup applied. Undo brings the original back.', 'good');
    });
  }

  // ── Pitch editor ───────────────────────────────────────────────────

  async analyse(clip) {
    const { s } = this;
    await s.busy('Finding the notes…', async run => {
      const base = clip.pitch?.base;
      const part = base ? s.region({ audioId: base.audioId, offset: base.from, dur: base.dur }, 0) : s.region(clip);
      const { curve, notes } = await run('pitch', { channels: part.channels, sr: part.sr });
      if (!notes.length) { toast('No clear notes were found. This works on one voice or instrument at a time, without backing music.', 'error'); return; }
      const saved = clip.pitch?.notes;
      this.notes = {
        clipId: clip.id, curve, part, base: base ?? { audioId: clip.audioId, from: part.from, dur: part.channels[0].length / part.sr, at: part.from + (clip.raw?.from ?? 0) },
        list: saved ? structuredClone(saved) : notes.map(n => ({ ...n, shift: 0 })), flatten: clip.pitch?.flatten ?? 0, dirty: false,
      };
      s.renderPanel();
    });
  }

  _edited() { this.notes.dirty = true; this.preview = null; this.player?.stop(); }

  _pitch({ track, clip }) {
    const { s } = this, n = this.notes?.clipId === clip.id ? this.notes : null;
    if (!n) {
      return h('div', { class: 'empty' }, h('p', {}, 'Shows the sung notes so you can move them. Works best on one clear voice or instrument.'),
        h('button', { class: 'btn primary', onclick: () => s.attempt(() => this.analyse(clip)) }, clip.pitch ? 'Open pitch edits' : 'Find the notes'));
    }
    const snap = amount => { const ok = allowed(s.project.key); for (const k of n.list) k.shift = Math.round((k.shift * (1 - amount) + toScale(k.p, ok) * amount) * 100) / 100; this._edited(); s.renderPanel(); };
    const get = async () => {
      if (this.preview) return this.preview;
      const out = await this._retune(n);
      const lead = this._lead(clip, n), cut = ch => s.makeBuffer(ch.map(d => d.slice(Math.max(0, Math.round(lead * n.part.sr)), Math.round((lead + clip.dur) * n.part.sr))), n.part.sr);
      return this.preview = { buffers: [cut(n.part.channels), cut(out)], out };
    };
    return h('div', { class: 'pitch-edit' },
      h('div', { class: 'panel-bar slim' }, this._compare('Edited', track.id, get),
        h('button', { class: 'btn primary sm', disabled: !n.dirty, onclick: () => this.applyPitch(clip.id) }, 'Apply'),
        h('button', { class: 'btn sm', onclick: () => snap(1) }, `Snap to ${noteName(s.project.key.root + 60).replace(/\d/, '')} ${SCALES[s.project.key.scale][0]}`),
        h('button', { class: 'btn sm', onclick: () => snap(.5) }, 'Half way'),
        h('button', { class: 'btn sm', onclick: () => { for (const k of n.list) k.shift = 0; n.flatten = 0; this._edited(); s.renderPanel(); } }, 'Reset all'),
        slider({ label: 'Straighten', min: 0, max: 1, step: .01, value: n.flatten, def: 0, fmt: fmtPct, oninput: v => { n.flatten = v; this._edited(); }, onchange: () => s.renderPanel() }),
        h('span', { class: 'hint' }, 'Drag a note up or down. Hold Alt for fine steps. With the keyboard: arrows, or Shift+arrows for fine.')),
      this._grid(clip, n));
  }

  /**
   * Seconds from the start of the analysed audio to the start of the clip. Both are placed on the
   * clock of the original recording, where raw.from is the start of any processed version.
   */
  _lead(clip, n) { return clip.offset + (clip.raw?.from ?? 0) - n.base.at; }

  _grid(clip, n) {
    const { s } = this, lead = this._lead(clip, n), to = lead + clip.dur;
    const shown = n.list.filter(k => k.e > lead && k.s < to), at = shown.length ? shown : n.list;
    const lo = Math.floor(Math.min(...at.map(k => k.p + Math.min(0, k.shift)))) - 5, hi = Math.ceil(Math.max(...at.map(k => k.p + Math.max(0, k.shift)))) + 5;
    const W = Math.max(300, (to - lead) * PXS), H = (hi - lo + 1) * ROW, y = p => (hi + .5 - p) * ROW, x = t => (t - lead) * PXS;
    const rows = Array.from({ length: hi - lo + 1 }, (_, i) => hi - i);
    const canvas = h('canvas', { width: Math.min(16000, Math.ceil(W)), height: H, 'aria-hidden': 'true' }), g = canvas.getContext('2d'), k = canvas.width / W;
    const { curve } = n, dt = curve.hop / curve.sr;
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 1.5; g.beginPath();
    for (let i = Math.max(0, Math.floor(lead / dt)), on = false; i < curve.f0.length && i * dt < to; i++) {
      if (!curve.f0[i]) { on = false; continue; }
      const px = x(i * dt) * k, py = y(midi(curve.f0[i]));
      on ? g.lineTo(px, py) : g.moveTo(px, py); on = true;
    }
    g.stroke();
    const notes = shown.map(note => {
      const el = h('button', { class: 'pnote' });
      const show = () => {
        const p = note.p + note.shift;
        el.style.cssText = `left:${x(note.s)}px;width:${Math.max(8, (note.e - note.s) * PXS)}px;top:${y(p) - ROW / 2}px;height:${ROW}px`;
        el.textContent = noteName(Math.round(p));
        el.classList.toggle('moved', Math.abs(note.shift) > .005);
        el.setAttribute('aria-label', `${noteName(Math.round(p))} at ${(note.s - lead).toFixed(1)} seconds, moved ${note.shift.toFixed(2)} semitones`);
        el.title = `${note.shift > 0 ? '+' : ''}${note.shift.toFixed(2)} semitones`;
      };
      const set = v => { note.shift = Math.round(Math.max(-12, Math.min(12, v)) * 100) / 100; this._edited(); show(); };
      el.addEventListener('pointerdown', e => {
        const from = note.shift;
        drag(e, (dx, dy, ev) => { const raw = from - dy / ROW; set(ev.altKey ? raw : Math.round(note.p + raw) - note.p); }, moved => moved && s.renderPanel());
      });
      el.addEventListener('dblclick', () => { set(0); s.renderPanel(); });
      el.addEventListener('keydown', e => {
        const d = { ArrowUp: 1, ArrowDown: -1 }[e.key];
        if (!d) return;
        e.preventDefault(); e.stopPropagation();
        set(e.shiftKey ? note.shift + d * .1 : Math.round(note.p + note.shift + d) - note.p);
      });
      show();
      return el;
    });
    return h('div', { class: 'pitch-scroll' },
      h('div', { class: 'pitch-keys', 'aria-hidden': 'true' }, rows.map(p => h('div', { class: isBlack(p) ? 'black' : '', style: `height:${ROW}px` }, noteName(p)))),
      h('div', { class: 'pitch-grid', style: `width:${W}px;height:${H}px` }, rows.map(p => h('div', { class: `note-row${inKey(p, s.project.key) ? '' : ' alt'}`, style: `top:${y(p) - ROW / 2}px;height:${ROW}px` })), canvas, notes));
  }

  _retune(n) {
    const { s } = this;
    return s.work('Moving the notes…', run => run('retune', { channels: n.part.channels.map(c => c.slice()), sr: n.part.sr, curve: n.curve, notes: n.list, flatten: n.flatten }));
  }

  applyPitch(id) {
    const { s } = this, n = this.notes;
    return s.attempt(async () => {
      const before = s.findClip(id).clip.audioId, out = this.preview?.out ?? await this._retune(n), now = s.findClip(id)?.clip;
      if (!now || now.audioId !== before || this.notes !== n) { toast('The clip changed meanwhile, so nothing was applied.'); return; }
      const key = await s.storeSound(out, n.part.sr, `${now.name} tuned`);
      if (now.pitch) now.audioId = key; // a new version of the same stretch
      else this._swap(now, key, n.base.from);
      now.pitch = { base: { ...n.base }, notes: structuredClone(n.list), flatten: n.flatten };
      n.dirty = false;
      this.leave();
      this.source = key;
      s.commit();
      toast('Pitch edits applied. You can reopen and change them at any time.', 'good');
    });
  }

  // ── Voice styles ───────────────────────────────────────────────────

  _voice() {
    const { s } = this, t = s.track;
    if (!t) return h('div', { class: 'empty' }, h('p', {}, 'Select a track first.'));
    const now = t.fx.chain.find(f => f.type === 'voice');
    const edit = fn => { fn(); if (t.fx.preset !== 'custom') { t.fx.preset = 'custom'; t.fx.name = 'Custom'; } s.commit({ restart: false }); };
    const pick = p => edit(() => {
      const next = makeEffect('voice', p), i = t.fx.chain.indexOf(now);
      // First in the chain, where it hears the clean voice.
      if (i >= 0) t.fx.chain[i] = next; else t.fx.chain.unshift(next);
    });
    const is = p => now && JSON.stringify(now.p) === JSON.stringify(makeEffect('voice', p).p);
    return h('div', {},
      h('div', { class: 'presets' }, h('button', { class: `preset text${now ? '' : ' on'}`, 'aria-pressed': String(!now), onclick: () => now && edit(() => { t.fx.chain = t.fx.chain.filter(f => f !== now); }) }, 'Natural', h('small', {}, 'Your own voice')),
        Object.values(VOICE_STYLES).map(([name, about, p]) => h('button', { class: `preset text${is(p) ? ' on' : ''}`, 'aria-pressed': String(!!is(p)), onclick: () => pick(p) }, name, h('small', {}, about)))),
      h('div', { class: 'panel-bar slim' }, h('span', { class: 'hint' }, `Applies live to the whole "${t.name}" track as a Voice Changer effect. Press play to hear it.`),
        now && h('button', { class: 'btn sm', onclick: () => s.openTab('fx') }, 'Adjust in Effects')));
  }

  // ── Harmonies ──────────────────────────────────────────────────────

  _harmony({ clip }) {
    const { s, parts } = this;
    const card = (p, i) => h('section', { class: 'card' }, h('h3', {}, `Part ${i + 1}`),
      h('label', { class: 'pick' }, 'Interval', select(Object.entries(INTERVALS).map(([id, [n]]) => [id, n]), p.interval, v => { p.interval = v; }, `Part ${i + 1} interval`)),
      slider({ label: 'Level', min: -30, max: 6, step: .5, value: p.level, def: -8, fmt: fmtDb, oninput: v => { p.level = v; } }),
      slider({ label: 'Pan', min: -1, max: 1, step: .05, value: p.pan, def: 0, fmt: v => Math.abs(v) < .03 ? 'Centre' : `${Math.round(Math.abs(v) * 100)} ${v < 0 ? 'left' : 'right'}`, oninput: v => { p.pan = v; } }),
      parts.length > 1 && h('button', { class: 'btn sm', onclick: () => { parts.splice(i, 1); s.renderPanel(); } }, 'Remove part'));
    const next = [['third', -.4], ['fifth', .4], ['octaveDown', 0]];
    return h('div', { class: 'cards' }, parts.map(card),
      h('section', { class: 'card' }, h('h3', {}, 'Create'),
        parts.length < 3 && h('button', { class: 'btn', onclick: () => { const [interval, pan] = next[parts.length]; parts.push({ interval, level: -8, pan }); s.renderPanel(); } }, icon('plus', 15), 'Add a part'),
        h('button', { class: 'btn primary', onclick: () => this.makeHarmony(clip.id) }, `Create ${parts.length} part${parts.length > 1 ? 's' : ''}`),
        h('p', { class: 'hint' }, `Follows ${noteName(s.project.key.root + 60).replace(/\d/, '')} ${SCALES[s.project.key.scale][0]}, the key in the toolbar. Each part gets its own track; your vocal is not changed.`)));
  }

  makeHarmony(id) {
    const { s } = this, parts = structuredClone(this.parts);
    if (!s.canAdd(parts.length)) return;
    return s.busy('Creating harmonies…', async run => {
      const { track, clip } = s.findClip(id), part = s.region(clip);
      const out = await run('harmony', { channels: part.channels, sr: part.sr, parts: parts.map((p, i) => ({ ...INTERVALS[p.interval][1], formant: [1, 1.02, .98][i] })), allowed: allowed(s.project.key) });
      if (!out.length) { toast('No clear notes were found. Harmonies need one voice without backing music.', 'error'); return; }
      if (!s.canAdd(parts.length)) return;
      const made = [];
      for (const [i, p] of parts.entries()) {
        const name = INTERVALS[p.interval][0], key = await s.storeSound([out[i]], part.sr, name), t = s.addTrack('audio', `${track.name.slice(0, 20)}: ${name}`);
        const { raw, pitch, ...rest } = structuredClone(clip);
        t.clips = [{ ...rest, id: crypto.randomUUID(), audioId: key, offset: clip.offset - part.from, name }];
        t.volume = Math.min(1.25, track.volume * 10 ** (p.level / 20));
        t.pan = p.pan;
        // The same sound as the lead, without pitch correction, which would pull parts together.
        t.fx = structuredClone(track.fx);
        t.fx.chain = t.fx.chain.filter(f => f.type !== 'tune').map(f => ({ ...f, id: crypto.randomUUID() }));
        made.push(t.id);
      }
      s.trackId = track.id;
      s.commit();
      toast(`${made.length} harmony track${made.length > 1 ? 's' : ''} added`, 'good');
    });
  }
}
