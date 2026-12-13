// Mixer, playable instrument, sounds browser and lyrics panels. Larger tools live in panels/.

import { h, icon, iconBtn, slider, select, pickFiles, check, toast, meter, fmtDb, fmtPct, fmtPan } from './ui.js';
import { MAX_TRACKS } from './storage.js';
import { SYNTHS, KITS, DRUM_LANES, padBuffer } from './instruments.js';
import { drumLane } from './midi.js';
import { isBlack, noteName, inKey, LOOPS, ONE_SHOTS } from './music.js';
import { getPeaks, drawPeaks } from './timeline.js';

const save = s => () => s.commit({ render: false, restart: false });

// ── Mixer ────────────────────────────────────────────────────────────

export function mixerPanel(s) {
  const fader = (value, label, bind, set) => {
    const out = h('output', {}, fmtPct(value));
    const input = h('input', {
      type: 'range', class: 'fader', min: 0, max: 1.25, step: .01, 'aria-label': label, data: { bind },
      oninput: () => { set(+input.value); out.textContent = fmtPct(+input.value); s.mix(); },
      onchange: save(s),
    });
    input.value = value;
    return [input, out];
  };
  const peakOut = (id, name) => h('button', { class: 'peak', title: 'Highest peak. Click to reset', 'aria-label': `Reset highest peak of ${name}`, data: { peak: id }, onclick: () => s.engine.graph.resetPeaks() }, '–');
  const strip = t => {
    const [input, out] = fader(t.volume, `${t.name} level`, t.id, v => { t.volume = v; });
    const ms = (key, letter, title) => h('button', {
      class: `ms ${key}${t[key] ? ' on' : ''}`, title, 'aria-label': `${title} ${t.name}`, 'aria-pressed': String(t[key]),
      onclick: () => { t[key] = !t[key]; s.commit({ restart: false }); },
    }, letter);
    return h('div', { class: `strip${t.id === s.trackId ? ' sel' : ''}`, style: `--c:${t.color}` },
      h('div', { class: 'strip-name', title: t.name }, t.name),
      slider({ label: 'Pan', min: -1, max: 1, step: .01, value: t.pan, def: 0, fmt: fmtPan, oninput: v => { t.pan = v; s.mix(); }, onchange: () => s.commit({ restart: false }) }),
      h('div', { class: 'strip-mid' }, input, meter(t.id, 'v')),
      out, peakOut(t.id, t.name),
      h('div', { class: 'strip-btns' }, ms('muted', 'M', 'Mute'), ms('soloed', 'S', 'Solo'),
        t.type === 'audio' && h('button', {
          class: `ms monitor${s.monitors.has(t.id) ? ' on' : ''}`, title: 'Hear the microphone through this track (use headphones)', 'aria-label': `Input monitoring ${t.name}`, 'aria-pressed': String(s.monitors.has(t.id)),
          onclick: () => s.toggleMonitor(t.id),
        }, 'In'),
        h('button', { class: 'ms', title: 'Open effects', 'aria-label': `Effects on ${t.name}`, onclick: () => { s.select([], t.id); s.openTab('fx'); } }, 'Fx')));
  };
  const m = s.project.master;
  const [input, out] = fader(m.volume, 'Master level', 'master', v => { m.volume = v; });
  return h('div', { class: 'mixer' },
    s.project.tracks.map(strip),
    h('p', { class: 'mixer-count hint' }, `${s.project.tracks.length} of ${MAX_TRACKS} tracks`),
    h('div', { class: 'strip master' },
      h('div', { class: 'strip-name' }, 'Master'),
      h('div', { class: 'strip-mid' }, input, meter('L', 'v'), meter('R', 'v')),
      out, peakOut('master', 'the master'),
      h('div', { class: 'strip-btns' }, h('button', { class: 'ms', onclick: () => s.openTab('master') }, 'Mastering'))));
}

// ── Instrument: keyboard, drum pads, sampler ─────────────────────────

const TYPING = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15 };
const DRUM_KEYS = { a: 0, s: 1, d: 2, f: 3, g: 4, h: 5, j: 6, k: 7, l: 8, ';': 9 };
const PAD_KEYS = Object.fromEntries([...'1234qwerasdfzxcv'].map((k, i) => [k, i]));

export class Instrument {
  constructor(studio) {
    this.s = studio;
    this.octave = 4;
    this.typing = true;
    this.pad = 0;
    this.held = new Map();
  }

  press(id, pitch, vel) {
    const { s } = this, t = s.track;
    if (!t || t.type === 'audio' || this.held.has(id)) return;
    this.held.set(id, { voice: s.engine.noteOn(t, pitch, vel), pitch, rec: s.noteRecorded(t, pitch, vel) });
    s.panelEl.querySelector(`[data-key="${pitch}"]`)?.classList.add('down');
  }

  release(id) {
    const k = this.held.get(id);
    if (!k) return;
    this.held.delete(id);
    k.voice.release(this.s.engine.ctx.currentTime);
    if (k.rec) this.s.noteReleased(k.rec);
    this.s.panelEl.querySelector(`[data-key="${k.pitch}"]`)?.classList.remove('down');
  }

  releaseAll() { for (const id of [...this.held.keys()]) this.release(id); }

  /** Listens to MIDI keyboards. The browser asks for permission first. */
  async connectMidi() {
    const { s } = this;
    if (!navigator.requestMIDIAccess) { toast('This browser cannot use MIDI keyboards. Chrome and Edge can.', 'error'); return; }
    try { this.midi = await navigator.requestMIDIAccess(); } catch { toast('Access to MIDI keyboards was not allowed. Allow it from the icon in the address bar, then try again.', 'error'); return; }
    const listen = () => {
      const inputs = [...this.midi.inputs.values()].filter(i => i.state === 'connected');
      for (const i of inputs) i.onmidimessage = e => this.midiMessage(e.data);
      this.midiNames = inputs.map(i => i.name || 'MIDI keyboard');
      if (s.tab === 'keys' && !this.held.size) s.renderPanel();
    };
    this.midi.onstatechange = listen;
    listen();
    if (!this.midiNames.length) toast('No MIDI keyboard found. Plug one in and it will be picked up.');
  }
  midiMessage([status, note, vel]) {
    const kind = status & 0xf0, type = this.s.track?.type, id = `m:${note}`;
    if (kind === 0x90 && vel) this.press(id, type === 'drums' ? drumLane(note) : type === 'sampler' ? note % 16 : note, vel / 127);
    else if (kind === 0x80 || kind === 0x90) this.release(id);
  }
  disconnect() {
    if (!this.midi) return;
    this.midi.onstatechange = null;
    for (const i of this.midi.inputs.values()) i.onmidimessage = null;
  }

  /** Returns true when the key was used as a musical key. */
  keydown(e) {
    const { s } = this, t = s.track;
    if (!this.typing || s.tab !== 'keys' || !t || t.type === 'audio' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
    const k = e.key.toLowerCase();
    if (t.type === 'synth' && (k === 'z' || k === 'x')) {
      this.releaseAll();
      this.octave = Math.max(1, Math.min(6, this.octave + (k === 'z' ? -1 : 1)));
      s.renderPanel();
      return true;
    }
    const map = { drums: DRUM_KEYS, sampler: PAD_KEYS, synth: TYPING }[t.type];
    if (!(k in map)) return false;
    if (!e.repeat) this.press(`k:${e.code}`, map[k] + (t.type === 'synth' ? (this.octave + 1) * 12 : 0));
    return true;
  }

  keyup(e) { this.release(`k:${e.code}`); }

  _touch(pitch, also) {
    return {
      onpointerdown: e => { e.currentTarget.setPointerCapture(e.pointerId); this.press(`p:${e.pointerId}`, pitch); also?.(); },
      onpointerup: e => this.release(`p:${e.pointerId}`),
      onpointercancel: e => this.release(`p:${e.pointerId}`),
      oncontextmenu: e => e.preventDefault(),
    };
  }

  render() {
    const { s } = this, t = s.track;
    if (!t || t.type === 'audio') {
      return h('div', { class: 'empty' },
        h('p', {}, t ? 'This is an audio track. Press record to capture your microphone, or import a file.' : 'Add a track to start playing.'),
        h('div', {},
          t && h('button', { class: 'btn primary', onclick: () => s.record() }, icon('rec', 16), 'Record'), ' ',
          t && h('button', { class: 'btn', onclick: () => pickFiles(true, f => s.importFiles(f, t)) }, icon('import', 16), 'Import audio'), ' ',
          h('button', { class: 'btn', onclick: () => s.addTrackDialog() }, icon('plus', 16), 'Add track')));
    }
    const sounds = { drums: KITS, synth: SYNTHS }[t.type];
    const bar = h('div', { class: 'panel-bar' },
      h('strong', { style: `color:${t.color}` }, t.name),
      sounds && h('label', {}, 'Sound ', select(Object.entries(sounds).map(([id, v]) => [id, v.name]), t.instrument, v => { t.instrument = v; s.commit(); }, 'Sound')),
      t.type === 'synth' && h('label', {}, 'Octave ', select([1, 2, 3, 4, 5, 6].map(o => [o, o]), this.octave, v => { this.octave = +v; s.renderPanel(); }, 'Octave')),
      check('Play with computer keys', this.typing, v => { this.typing = v; s.renderPanel(); }),
      this.midiNames?.length ? h('span', { class: 'hint' }, `MIDI: ${this.midiNames.join(', ')}`) : h('button', { class: 'btn sm', onclick: () => this.connectMidi() }, 'Connect MIDI keyboard'),
      h('span', { class: 'hint' }, 'Press record and play to capture a performance'));
    const body = { drums: () => this._drums(t), sampler: () => this._sampler(t), synth: () => this._piano() }[t.type]();
    return h('div', { class: 'keys-panel' }, bar, body);
  }

  _letter(map, value) {
    const k = this.typing && Object.keys(map).find(x => map[x] === value);
    return k && h('small', {}, k.toUpperCase());
  }

  _drums(t) {
    return h('div', { class: 'pads drums' }, DRUM_LANES.map((name, i) =>
      h('button', { class: 'pad', data: { key: i }, style: `--c:${t.color}`, ...this._touch(i) }, name, this._letter(DRUM_KEYS, i))));
  }

  _piano() {
    const base = (this.octave + 1) * 12;
    const pitches = Array.from({ length: 29 }, (_, i) => base + i);
    let w = 0;
    const keys = pitches.map(p => {
      const black = isBlack(p), pos = black ? w - .31 : w++;
      return h('button', { class: `${black ? 'bk' : 'wk'}${inKey(p, this.s.project.key) ? ' in' : ''}`, data: { key: p }, style: `--i:${pos}`, 'aria-label': noteName(p), ...this._touch(p) },
        this._letter(TYPING, p - base), !black && p % 12 === 0 && h('em', {}, noteName(p)));
    });
    return h('div', { class: 'piano', style: `--n:${w}` }, keys);
  }

  _sampler(t) {
    const { s } = this;
    const colors = ['#b678ff', '#ff8a3d', '#19d3ae', '#4fa8ff'];
    const pad = t.pads[this.pad];
    const pick = i => {
      if (this.pad === i) return;
      this.pad = i;
      const next = this._padEditor(t);
      s.panelEl.querySelector('.pad-edit').replaceWith(next);
      for (const el of s.panelEl.querySelectorAll('.pad')) el.classList.toggle('sel', +el.dataset.key === i);
    };
    const grid = h('div', { class: 'pads sampler' }, t.pads.map((p, i) => {
      const canvas = h('canvas', { width: 120, height: 50 });
      const buf = p && padBuffer(s.engine.buffers, p);
      if (buf) { const pk = getPeaks(buf); drawPeaks(canvas, pk, 0, pk.length, 'rgba(255,255,255,.75)'); }
      return h('button', {
        class: `pad${i === this.pad ? ' sel' : ''}${p ? '' : ' blank'}`, data: { key: i }, style: `--c:${colors[Math.floor(i / 4)]}`, ...this._touch(i, () => pick(i)),
        ondragover: e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; },
        ondrop: e => {
          e.preventDefault();
          const shot = ONE_SHOTS.find(o => o.id === e.dataTransfer.getData('application/x-pulsar-shot'));
          this.pad = i;
          if (shot) s.setPad(t, i, { drum: shot.drum, name: shot.name });
          else if (e.dataTransfer.files.length) s.loadPad(t, i, e.dataTransfer.files[0]);
        },
      }, canvas, h('span', {}, p?.name ?? 'Empty'), this._letter(PAD_KEYS, i));
    }));
    return h('div', { class: 'sampler-wrap' }, grid, this._padEditor(t, pad));
  }

  _padEditor(t) {
    const { s } = this, i = this.pad, pad = t.pads[i];
    return h('div', { class: 'pad-edit' },
      h('h3', {}, `Pad ${i + 1}: ${pad?.name ?? 'Empty'}`),
      h('button', { class: 'btn', onclick: () => pickFiles(false, ([f]) => s.loadPad(t, i, f)) }, icon('import', 16), 'Load sample'),
      pad && slider({ label: 'Level', min: -24, max: 12, step: .5, value: pad.gain, def: 0, fmt: fmtDb, oninput: v => { pad.gain = v; }, onchange: save(s) }),
      pad && slider({ label: 'Tune', min: -24, max: 24, step: 1, value: pad.tune, def: 0, fmt: v => `${v > 0 ? '+' : ''}${v} st`, oninput: v => { pad.tune = v; }, onchange: save(s) }),
      pad && h('button', { class: 'btn', onclick: () => { t.pads[i] = null; s.commit(); } }, icon('trash', 16), 'Clear pad'),
      h('p', { class: 'hint' }, 'You can also drop a file or a one-shot onto a pad.'));
  }
}

// ── Sounds browser ───────────────────────────────────────────────────

export class Sounds {
  constructor(studio) {
    this.s = studio;
    this.kind = 'All';
    this.query = '';
    this.playing = null;
  }

  stop() {
    clearTimeout(this.timer);
    this.halt?.();
    this.halt = null;
    this.playing = null;
    for (const el of this.el?.querySelectorAll('.sound.on') ?? []) this._mark(el, false);
  }

  _mark(el, on) {
    el.classList.toggle('on', on);
    el.querySelector('.play').replaceChildren(icon(on ? 'stop' : 'play', 16));
  }

  async toggle(item, el) {
    const { s } = this, same = this.playing === item.id;
    this.stop();
    if (same) return;
    this.playing = item.id;
    this._mark(el, true);
    const sound = item.drum ? { type: 'drums', instrument: item.drum[0] } : item;
    const notes = item.drum ? [{ p: item.drum[1], t: 0, d: .25, v: 1 }] : item.notes(s.project.key);
    this.halt = await s.engine.preview(sound, notes);
    const secs = item.drum ? 1 : item.bars * 4 * 60 / s.project.bpm;
    this.timer = setTimeout(() => this.stop(), secs * 1000 + 100);
  }

  render() {
    const kinds = ['All', 'Beats', 'Bass', 'Chords', 'Melody', 'One-shots'];
    const list = h('div', { class: 'sound-list' });
    const fill = () => {
      this.stop();
      const q = this.query.toLowerCase();
      const pool = this.kind === 'One-shots' ? ONE_SHOTS : LOOPS.filter(l => this.kind === 'All' || l.kind === this.kind);
      const found = pool.filter(i => `${i.name} ${i.pack} ${i.kind ?? ''}`.toLowerCase().includes(q));
      list.replaceChildren(...found.map(item => {
        const row = h('div', {
          class: 'sound', draggable: true,
          ondragstart: e => {
            e.dataTransfer.effectAllowed = 'copy';
            e.dataTransfer.setData(item.drum ? 'application/x-pulsar-shot' : 'application/x-pulsar-loop', item.id);
          },
        },
        h('button', { class: 'play', 'aria-label': `Preview ${item.name}`, onclick: () => this.toggle(item, row) }, icon('play', 16)),
        h('div', { class: 'sound-info' }, h('b', {}, item.name), h('small', {}, item.drum ? item.pack : `${item.pack} · ${item.kind} · ${item.bars} bars`)),
        item.drum
          ? iconBtn('sampler', `Put ${item.name} on the selected sampler pad`, () => this.s.shotToPad(item))
          : iconBtn('plus', `Add ${item.name} to the song`, () => this.s.addLoop(item.id)));
        return row;
      }));
      if (!found.length) list.append(h('p', { class: 'hint' }, 'Nothing matches that search.'));
    };
    const chips = h('div', { class: 'chips' }, kinds.map(k => h('button', {
      class: k === this.kind ? 'on' : '',
      onclick: e => {
        this.kind = k;
        for (const c of chips.children) c.classList.toggle('on', c === e.currentTarget);
        fill();
      },
    }, k)));
    this.el = h('aside', { class: 'sounds' },
      h('div', { class: 'sounds-top' }, icon('sounds'), h('strong', {}, 'Sounds'), iconBtn('close', 'Close sounds', () => this.s.toggleSounds())),
      h('input', { type: 'search', placeholder: 'Search sounds', 'aria-label': 'Search sounds', value: this.query, oninput: e => { this.query = e.target.value; fill(); } }),
      chips, list,
      h('p', { class: 'hint' }, 'Loops follow your key and tempo, and stay editable note by note.'));
    fill();
    return this.el;
  }
}

export function lyricsPanel(s) {
  return h('div', { class: 'lyrics' }, h('textarea', {
    placeholder: 'Write lyrics, chords or ideas here…', 'aria-label': 'Lyrics and notes', value: s.project.lyrics,
    oninput: e => { s.project.lyrics = e.target.value; s.scheduleSave(); },
    onchange: save(s),
  }));
}
