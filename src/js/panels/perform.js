// Turns a melody into an expressive part on a new track. The melody itself is never changed.
// The settings are kept on the part (clip.perform), so it can be changed or made again later.

import { h, icon, select, slider, toast, check, card, dialog, pickFiles, fmtPct } from '../ui.js';
import { SYNTHS, STRUCK } from '../instruments.js';
import { CONTROLS, FEELS, summary } from '../perform.js';
import { builtIn, connectPerformer } from '../services/performer.js';
import { noteClip, getSetting, putSetting } from '../storage.js';
import { clipBeats } from '../engine.js';

const MODES = {
  faithful: ['Play it as written', 'Every note stays. Only the way it is played changes'],
  variation: ['Make a variation', 'Your notes stay in place. Connecting notes, turns and answers in the song key are added'],
};
const GRIDS = [[0, 'Keep my timing'], [.25, '1/16'], [.5, '1/8'], [1, '1/4']];
const LISTEN = 32; // beats played when comparing

/** The notes a clip really plays, counted from its start. */
const inside = clip => clip.notes.filter(n => n.t >= clip.offset - 1e-6 && n.t < clip.offset + clip.len - 1e-6).map(({ p, t, d, v }) => ({ p, t: t - clip.offset, d, v }));
/** A short fingerprint, to notice notes that were edited by hand. */
const mark = notes => { let x = 5381; for (const c of JSON.stringify(notes)) x = (x * 33 ^ c.charCodeAt(0)) >>> 0; return x; };
const signed = v => Math.abs(v) < .025 ? 'As written' : `${Math.round(Math.abs(v) * 100)}% ${v < 0 ? 'shorter' : 'joined'}`;

export class Perform {
  constructor(studio) {
    this.s = studio;
    this.mode = 'faithful'; this.variation = .5; this.seed = 1; this.mute = true; this.grid = 0;
    this.controls = { ...FEELS.lyrical[2] };
    this.instrument = null;
    this.provider = builtIn; this.service = null;
    this.result = null;
  }

  // ── What is being worked on ────────────────────────────────────────

  _clips() { return this.s.project.tracks.filter(t => t.type === 'synth').flatMap(track => track.clips.filter(c => c.type === 'notes').map(clip => ({ track, clip }))); }

  /** Follows the selection: a melody starts a new part, a part made here is opened for changes. */
  _sync() {
    const { s } = this, all = this._clips(), hit = all.find(x => s.sel.has(x.clip.id)) ?? all.find(x => x.track.id === s.trackId && x.clip.notes.length) ?? null;
    if (hit?.clip.id !== this.at) { this.at = hit?.clip.id; this.dirty = false; this.result = null; this.stopListening(); this._load(hit); }
    this.part = hit?.clip.perform ? hit : null;
    const from = this.part ? all.find(x => x.clip.id === hit.clip.perform.source) : hit;
    this.source = from ?? null;
    const now = from ? inside(from.clip) : [];
    this.notes = now.length || !this.part ? now : this.part.clip.perform.from;
    this.instrument ??= hit?.track.instrument ?? 'epiano';
  }

  _load(hit) {
    this.instrument = hit?.track.instrument ?? null;
    const p = hit?.clip.perform;
    if (!p) { this.seed = 1; this._suit(); return; }
    Object.assign(this, { mode: p.mode, variation: p.variation, seed: p.seed, controls: { ...p.controls } });
  }

  /** No vibrato or slides on instruments that have none. They come back with the next instrument that does. */
  _suit() {
    const { controls } = this, { vibrato, slides } = controls;
    if (STRUCK.includes(this.instrument)) { if (vibrato || slides) this.aside = { vibrato, slides }; Object.assign(controls, { vibrato: 0, slides: 0 }); }
    else if (this.aside) { if (!vibrato && !slides) Object.assign(controls, this.aside); this.aside = null; }
  }

  _job() {
    const { bpm, key, beatsPerBar } = this.s.project;
    return { source: this.notes, mode: this.mode, controls: { ...this.controls }, variation: this.variation, seed: this.seed, instrument: this.instrument, song: { bpm, key, beatsPerBar } };
  }

  /** A setting changed. The built-in rules are quick enough to follow at once; a service waits for the button. */
  async _changed(redraw = false) {
    this.dirty = true;
    this.stopListening();
    this.result = null;
    if (this.provider.live && this.notes.length) this.result = await this.provider.run(this._job());
    if (redraw) this.s.renderPanel(); else this._show();
  }

  ask() {
    return this.s.busy(`Waiting for ${this.provider.name}…`, async (run, { signal }) => {
      const job = this._job(), notes = await this.provider.run(job, { signal });
      if (signal.aborted) return;
      this.dirty = true;
      this.result = notes;
      this.s.renderPanel();
    });
  }

  reset() { this.stopListening(); this.at = this.result = null; this.dirty = false; }

  // ── Results ────────────────────────────────────────────────────────

  _stamp(notes) {
    return { source: this.source?.clip.id ?? this.part?.clip.perform.source, from: this.notes, mode: this.mode, controls: { ...this.controls }, variation: this.variation, seed: this.seed, by: this.provider.name, mark: mark(notes) };
  }

  create() {
    const { s } = this, { track, clip } = this.source ?? this.part;
    if (!this.result?.length || !s.canAdd()) return;
    const muted = this.mute && this.source && !track.muted;
    if (muted) track.muted = true;
    const t = s.addTrack('synth', `${track.name.slice(0, 26)} performed`), notes = structuredClone(this.result);
    t.instrument = this.instrument;
    const made = noteClip(clip.start, clip.len, `${clip.name.slice(0, 26)} ${this.mode === 'variation' ? 'variation' : 'performed'}`, notes);
    made.perform = this._stamp(notes);
    t.clips = [made];
    s.sel = new Set([made.id]);
    s.commit();
    s._reveal();
    toast(`New part on its own track.${muted ? ` "${track.name}" is muted, not changed.` : ''} You can still edit every note.`, 'good');
  }

  update() {
    const { s, part } = this, notes = structuredClone(this.result ?? []);
    if (!notes.length) return;
    const go = () => {
      part.clip.notes = notes;
      part.clip.perform = this._stamp(notes);
      part.track.instrument = this.instrument;
      this.dirty = false;
      this.result = null;
      s.commit();
      toast('Part updated. Undo brings the last one back.', 'good');
    };
    if (mark(part.clip.notes) === part.clip.perform.mark) { go(); return; }
    dialog({
      title: 'Replace your edits?', confirm: 'Replace',
      body: h('p', {}, 'You changed notes in this part by hand. Updating it replaces them. To keep both, use "New track" instead.'),
      onConfirm: go,
    });
  }

  // ── Comparing ──────────────────────────────────────────────────────

  async listen(which) {
    const { s } = this, again = this.playing === which;
    this.stopListening();
    if (again) { this._show(); return; }
    const notes = (which === 'source' ? this.notes : this._shown()).filter(n => n.t < LISTEN);
    if (!notes.length) return;
    if (s.engine.stopCompare) s.engine.stopCompare();
    if (s.engine.playing) { s.engine.stop(); s._transportChanged(); }
    s.sounds.stop();
    this.playing = which;
    const token = this.token = {};
    const stop = await s.engine.preview({ type: 'synth', instrument: this.instrument }, notes);
    if (this.token !== token) { stop(); return; }
    this.stopSound = stop;
    this.timer = setTimeout(() => { this.stopListening(); this._show(); }, (Math.max(...notes.map(n => n.t + n.d)) * 60 / s.project.bpm + .6) * 1000);
    this._show();
  }
  stopListening() { clearTimeout(this.timer); this.stopSound?.(); this.stopSound = this.playing = this.token = null; }

  _shown() { return this.result ?? (this.part && !this.dirty ? this.part.clip.notes : []); }

  // ── Getting a melody in ────────────────────────────────────────────

  /** Records on a normal audio track with the metronome, so the take is saved and protected like any other. */
  async hum() {
    const { s } = this;
    if (s.recording) { await s.stopRecording(); return; }
    if (!s.canAdd(2)) return;
    this.stopListening();
    const track = s.addTrack('audio', 'Hum');
    s.commit();
    this.humming = { id: track.id, metronome: s.engine.metronome };
    s.engine.metronome = true;
    s._syncControls();
    await s.record();
    if (!s.recording) { this._humEnds(); s.deleteTrack(track.id); return; }
    s.renderPanel();
  }
  _humEnds() {
    if (!this.humming) return;
    this.s.engine.metronome = this.humming.metronome;
    this.humming = null;
    this.s._syncControls();
  }
  /** Called when any recording ends. */
  async recorded(track, clip) {
    if (this.humming?.id !== track.id) return;
    this._humEnds();
    if (clip) await this.fromAudio(clip.id); else this.s.renderPanel();
  }

  fromAudio(id) {
    const { s } = this;
    if (!s.canAdd()) return;
    return s.busy('Listening for the melody…', async run => {
      const { track, clip } = s.findClip(id), notes = await s.convert.listen(run, clip, { mode: 'melody', sensitivity: .5, grid: this.grid });
      if (!notes.length) { toast('No clear melody was found. The recording is still on its track. Hum louder and closer to the microphone, on "da" or "du".', 'error'); return; }
      const t = s.addTrack('synth', `${track.name.slice(0, 26)} melody`);
      t.clips = [noteClip(clip.start, clipBeats(clip, s.project.bpm), `${clip.name} melody`, notes)];
      track.muted = true;
      s.sel = new Set([t.clips[0].id]);
      s.tab = 'perform';
      s.commit();
      toast(`${notes.length} notes found. Check them in the note editor if something sounds wrong. The recording is kept and muted.`, 'good');
    });
  }

  importMidi() { pickFiles(false, files => this.s.importFiles(files), '.mid,.midi,audio/midi'); }

  draw() {
    const { s } = this;
    if (s.recording || !s.addTrack('synth', 'Melody')) return;
    s.addNoteClip(s.track, s.barStart());
    toast('Draw your melody here, then come back to Perform.');
  }
  playKeys() {
    const { s } = this;
    if (s.recording || !s.addTrack('synth', 'Melody')) return;
    s.commit();
    s.openTab('keys');
    toast('Press record and play. When you are done, come back to Perform.');
  }

  // ── View ───────────────────────────────────────────────────────────

  render() {
    const { s } = this;
    this._sync();
    const ready = this.notes.length > 0, { part } = this;
    if (ready && this.provider.live && !this.result && (!part || this.dirty)) {
      this.provider.run(this._job()).then(notes => { if (!this.result) { this.result = notes; this._show(); } });
    }
    this.bar = h('div', { class: 'panel-bar' });
    this.view = h('div', { class: 'card roll' });
    const view = h('div', { class: 'fx perform' }, this.bar, h('div', { class: 'cards' }, ready && this.view, this._melody(ready), ready && this._style(), ready && this._controls()));
    this._show();
    return view;
  }

  _melody(ready) {
    const { s } = this, all = this._clips().filter(x => x.clip.notes.length), audio = s.selectedClips().find(x => x.clip.type === 'audio' && s.engine.buffers.has(x.clip.audioId));
    const el = card('1. Melody', ready), recording = !!this.humming;
    if (all.length) el.append(h('label', { class: 'pick' }, 'Use', select([...(this.at ? [] : [['', 'Choose']]), ...all.map(({ track, clip }) => [clip.id, `${track.name}: ${clip.name}`])], this.at ?? '', id => { if (id) s.select([id], s.findClip(id).track.id); }, 'Melody to use')));
    el.append(
      recording
        ? h('button', { class: 'btn danger', onclick: () => this.hum() }, 'Stop and find the notes')
        : h('button', { class: `btn${ready ? '' : ' primary'}`, onclick: () => this.hum() }, icon('mic', 15), 'Hum a melody'),
      h('p', { class: 'hint' }, recording ? 'Recording. One note at a time, in time with the click.' : 'Records with the metronome, then finds the notes. Use headphones so the click is not picked up.'),
      ...(recording ? [] : [
        h('label', { class: 'pick' }, 'Line up with the beat', select(GRIDS, this.grid, v => { this.grid = +v; }, 'Line up hummed notes with the beat')),
        audio && h('button', { class: 'btn sm', onclick: () => this.fromAudio(audio.clip.id) }, `Find the melody in "${audio.clip.name.slice(0, 18)}"`),
        h('div', { class: 'row-btns' }, h('button', { class: 'btn sm', onclick: () => this.playKeys() }, 'Play it'), h('button', { class: 'btn sm', onclick: () => this.draw() }, 'Draw it'), h('button', { class: 'btn sm', onclick: () => this.importMidi() }, 'Open MIDI file')),
      ].filter(Boolean)));
    return el;
  }

  _style() {
    const { s } = this, p = this.provider, struck = STRUCK.includes(this.instrument);
    return h('section', { class: 'card on' }, h('h3', {}, '2. Style'),
      h('label', { class: 'pick' }, 'Instrument', select(Object.entries(SYNTHS).map(([id, v]) => [id, v.name]), this.instrument, v => {
        this.instrument = v;
        this._suit();
        this._changed(true);
      }, 'Instrument')),
      struck && h('p', { class: 'hint' }, 'Vibrato and slides start at zero for this sound, because the real instrument has neither.'),
      h('div', { class: 'options', role: 'radiogroup', 'aria-label': 'What to do with the melody' }, Object.entries(MODES).map(([id, [name, about]]) => h('label', { class: `option${this.mode === id ? ' on' : ''}` },
        h('input', { type: 'radio', name: 'perform-mode', checked: this.mode === id, disabled: !p.modes.includes(id), onchange: () => { this.mode = id; this._changed(true); } }), h('span', {}, h('b', {}, name), h('small', {}, about))))),
      this.mode === 'variation' && slider({ label: 'How much is added', min: .1, max: 1, step: .05, value: this.variation, def: .5, fmt: fmtPct, oninput: v => { this.variation = v; this._changed(); } }),
      h('label', { class: 'pick' }, 'Method', select([['built-in', builtIn.name], ...(this.service ? [['service', this.service.name]] : []), ['connect', this.service ? 'Connect another service…' : 'Connect a service…']], p.id, v => v === 'connect' ? this._connect() : this._use(v === 'service' ? this.service : builtIn), 'Performance method')),
      h('p', { class: 'hint' }, p.about));
  }

  _controls() {
    const same = f => Object.entries(f).every(([k, v]) => this.controls[k] === v);
    return h('section', { class: 'card on' }, h('h3', {}, '3. Expression'),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Starting points' }, Object.entries(FEELS).map(([id, [name, about, f]]) =>
        h('button', { class: same(f) ? 'on' : '', title: about, 'aria-pressed': String(same(f)), onclick: () => { this.controls = { ...f }; this._changed(true); } }, name))),
      Object.entries(CONTROLS).map(([k, [label, min, max, about]]) => {
        const el = slider({ label, min, max, step: .05, value: this.controls[k], def: 0, fmt: k === 'articulation' ? signed : fmtPct, oninput: v => { this.controls[k] = v; this._changed(); } });
        el.title = about;
        return el;
      }));
  }

  /** Redraws the result and its buttons, but not the controls. */
  _show() {
    if (!this.bar) return;
    const { s, part } = this, ready = this.notes.length > 0, notes = this._shown(), done = notes.length > 0, n = summary(notes), p = this.provider;
    const ear = (which, label, can) => h('button', { class: this.playing === which ? 'on' : '', disabled: !can, 'aria-pressed': String(this.playing === which), onclick: () => this.listen(which) }, this.playing === which ? 'Stop' : label);
    this.bar.replaceChildren(h('strong', {}, 'Perform'), ...(ready ? [
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Listen and compare' }, ear('source', 'Hear melody', true), ear('part', 'Hear performance', done)),
      p.live
        ? h('button', { class: 'btn sm', title: 'Same settings, different choices', onclick: () => { this.seed++; this._changed(true); } }, 'Another take')
        : h('button', { class: `btn sm${done ? '' : ' primary'}`, onclick: () => { if (this.result) this.seed++; this.ask(); } }, this.result ? 'Another take' : 'Send to service'),
      part && h('button', { class: 'btn sm primary', disabled: !this.dirty || !this.result?.length, onclick: () => this.update() }, 'Update this part'),
      h('button', { class: `btn sm${part ? '' : ' primary'}`, disabled: !this.result?.length, onclick: () => this.create() }, part ? 'New track' : 'Create track'),
      this.source && check('Mute the melody track', this.mute, v => { this.mute = v; }),
      part && h('button', { class: 'btn sm', onclick: () => s.openTab('editor') }, 'Edit notes'),
    ].filter(Boolean) : [h('span', { class: 'hint' }, 'Turns a simple melody into an expressive part on a new track. Start with a melody.')]), h('span', { class: 'grow' }), s.sizeButton());
    if (!ready) return;
    this.view.replaceChildren(h('h3', {}, part ? 'This part' : 'Preview'), this._roll(notes),
      h('p', { class: 'hint', role: 'status' }, !done ? (p.live ? '' : 'Nothing made yet. Send the melody to the service first.')
        : `${this.notes.length} melody ${this.notes.length === 1 ? 'note' : 'notes'}, ${n.added} added, ${n.vibrato} with vibrato, ${n.slides} with a slide.${part && !this.source ? ' The original melody was deleted; a saved copy of it is used.' : ''}${part && !this.dirty && mark(part.clip.notes) !== part.clip.perform.mark ? ' Contains your own edits.' : ''}`));
  }

  /** The melody as grey boxes with the performance on top. */
  _roll(notes) {
    const { s } = this, len = (this.source ?? this.part).clip.len, W = 1200, H = 190, all = [...this.notes, ...notes].map(n => n.p), lo = Math.min(...all) - 2, hi = Math.max(...all) + 2;
    const cv = h('canvas', { width: W, height: H, role: 'img', 'aria-label': 'Melody in grey with the performance drawn over it' }), g = cv.getContext('2d'), row = H / (hi - lo + 1);
    const x = t => t / len * W, y = p => (hi - p) * row;
    for (let b = 0; b <= len; b++) { g.fillStyle = b % s.project.beatsPerBar ? '#1a1f26' : '#343c47'; if (W / len > 4 || b % s.project.beatsPerBar === 0) g.fillRect(x(b), 0, 1, H); }
    g.strokeStyle = '#98a3b1'; g.lineWidth = 1.5;
    for (const n of this.notes) g.strokeRect(x(n.t) + 1, y(n.p) + 1, Math.max(3, x(n.d) - 2), Math.max(2, row - 2));
    const spb = 60 / s.project.bpm;
    for (const n of notes) {
      g.fillStyle = n.added ? '#ffc24b' : '#19d3ae';
      g.globalAlpha = .3 + .7 * n.v;
      g.fillRect(x(n.t) + 1, y(n.p) + row * .22, Math.max(3, x(n.d) - 2), Math.max(2, row * .56));
      g.globalAlpha = 1;
      g.strokeStyle = '#eef2f6'; g.lineWidth = 1.6;
      const mid = y(n.p) + row / 2;
      if (n.x?.from) { g.beginPath(); g.moveTo(x(n.t), mid - n.x.from * row); g.lineTo(x(n.t + n.x.glide / spb), mid); g.stroke(); }
      if (n.x?.vib) {
        g.beginPath();
        for (let t = n.x.delay / spb; t < n.d; t += .03) g.lineTo(x(n.t + t), mid + Math.sin(t * spb * n.x.rate * 2 * Math.PI) * Math.max(2, row * .3) * n.x.vib / 42);
        g.stroke();
      }
    }
    return h('figure', { class: 'balance' }, cv, h('figcaption', {}, h('span', { class: 'key was' }, 'Melody'), h('span', { class: 'key own' }, 'Performance'), h('span', { class: 'key plus' }, 'Added notes'), h('span', {}, 'White lines: slides and vibrato')));
  }

  // ── Optional service ───────────────────────────────────────────────

  _use(provider) {
    this.provider = provider;
    if (!provider.modes.includes(this.mode)) [this.mode] = provider.modes;
    this._changed(true);
  }

  async _connect() {
    const { s } = this, last = await getSetting('performanceService').catch(() => '');
    const input = h('input', { type: 'text', value: last || 'http://localhost:8001', 'aria-label': 'Service address', spellcheck: false, autocomplete: 'off' }), note = h('p', { class: 'hint', role: 'status' }, '');
    dialog({
      title: 'Connect a performance service', confirm: 'Connect',
      body: h('div', { class: 'stack' }, h('p', {}, 'Enter the address of a service you run or trust, for example one around a trained model. None is included with Pulse Beat; docs/performance-service.md explains how to make one.'), input, note),
      onConfirm: async () => {
        note.textContent = 'Checking…';
        try {
          this.service = await connectPerformer(input.value.trim());
          putSetting('performanceService', input.value.trim()).catch(() => {});
          this._use(this.service);
          toast('Connected.', 'good');
          return true;
        } catch (err) { note.textContent = err.message; return false; }
      },
    });
    s.renderPanel(); // puts the list back to the method in use
  }
}
