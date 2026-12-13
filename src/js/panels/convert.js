// Audio to notes, stem separation, and MIDI export.

import { h, icon, select, slider, toast, download, check, dialog, fmtPct } from '../ui.js';
import { encodeWav, renderMix } from '../engine.js';
import { noteClip, audioClip, getSetting, putSetting } from '../storage.js';
import { builtIn, connectService, STEM_NAMES } from '../services/separation.js';
import { midiFile } from '../midi.js';
import { defaultFx } from '../presets.js';

const MODES = {
  melody: ['One note at a time', 'Singing, bass, a solo or a whistled idea', 'synth'],
  chords: ['Chords', 'Piano, guitar or synth playing several notes. Expect to fix some notes by hand', 'synth'],
  drums: ['Drums', 'Finds kick, snare and hi-hat in a drums-only recording. Quiet hats are often missed, and other percussion lands on one of the three', 'drums'],
};

export class Convert {
  constructor(studio) {
    this.s = studio;
    this.mode = 'melody'; this.sensitivity = .5; this.grid = 0;
    this.provider = builtIn; this.service = null;
    this.stems = new Set(builtIn.stems);
  }

  render() {
    const { s } = this, hit = s.audioTarget(), notes = s.selectedClips().find(x => x.clip.type === 'notes');
    const clip = hit?.clip;
    return h('div', { class: 'fx' },
      h('div', { class: 'panel-bar' }, h('strong', {}, 'Convert'), clip ? h('span', {}, 'Working on ', h('b', { style: `color:${hit.track.color}` }, clip.name)) : h('span', { class: 'hint' }, 'Select a recorded or imported clip in the timeline.'),
        notes && h('button', { class: 'btn sm', onclick: () => download(new Blob([midiFile(notes.clip, s.project.bpm, notes.track.type !== 'synth')], { type: 'audio/midi' }), `${s.project.name} - ${notes.clip.name}.mid`) }, icon('import', 15), `Download "${notes.clip.name}" as MIDI`),
        h('span', { class: 'hint' }, 'Your original audio always stays in place. Results go on new tracks.')),
      h('div', { class: 'cards' },
        h('section', { class: 'card wide' }, h('h3', {}, 'Audio to notes'),
          h('div', { class: 'options', role: 'radiogroup', 'aria-label': 'What is in the recording' }, Object.entries(MODES).map(([id, [name, about]]) =>
            h('label', { class: `option${this.mode === id ? ' on' : ''}` }, h('input', { type: 'radio', name: 'convert-mode', checked: this.mode === id, onchange: () => { this.mode = id; s.renderPanel(); } }), h('span', {}, h('b', {}, name), h('small', {}, about))))),
          slider({ label: 'Sensitivity', min: 0, max: 1, step: .05, value: this.sensitivity, def: .5, fmt: fmtPct, oninput: v => { this.sensitivity = v; } }),
          h('label', { class: 'pick' }, 'Line up with the beat', select([[0, 'Keep timing'], [.25, '1/16'], [.5, '1/8'], [1, '1/4']], this.grid, v => { this.grid = +v; }, 'Line up with the beat')),
          h('button', { class: 'btn primary', disabled: !clip, onclick: () => this.toNotes(clip.id) }, 'Create note track')),
        h('section', { class: 'card' }, h('h3', {}, 'Turn track into audio'),
          h('p', { class: 'hint' }, 'Records the selected track with its instrument and effects onto a new audio track, and mutes the original. Use it when a full song starts to drop out: audio plays with far less effort.'),
          h('button', { class: 'btn primary', disabled: !s.track?.clips.length, onclick: () => this.bounce(s.track.id) }, s.track ? `Turn "${s.track.name}" into audio` : 'Select a track')),
        h('section', { class: 'card wide' }, h('h3', {}, 'Stem separation'),
          h('label', { class: 'pick' }, 'Method', select([['built-in', builtIn.name], ...(this.service ? [['service', this.service.name]] : []), ['connect', this.service ? 'Connect another service…' : 'Connect a service…']], this.provider.id, v => v === 'connect' ? this._connect() : this._use(v === 'service' ? this.service : builtIn), 'Separation method')),
          h('p', { class: 'hint' }, this.provider.about),
          h('div', { class: 'stem-checks' }, Object.entries(STEM_NAMES).map(([id, name]) => {
            const ok = this.provider.stems.includes(id);
            const box = check(name, ok && this.stems.has(id), v => { v ? this.stems.add(id) : this.stems.delete(id); });
            if (!ok) { box.querySelector('input').disabled = true; box.classList.add('off'); box.title = 'Needs a separation service that offers it'; }
            return box;
          })),
          this.provider === builtIn && h('p', { class: 'hint' }, 'Guitar, piano, strings and backing vocals need a trained model, which this app does not include. Connect a service to use them; docs/separation-service.md explains how.'),
          h('button', { class: 'btn primary', disabled: !clip, onclick: () => this.separate(clip.id) }, 'Separate into tracks'))));
  }

  _use(provider) {
    this.provider = provider;
    this.stems = new Set(provider.stems);
    this.s.renderPanel();
  }

  async _connect() {
    const { s } = this, last = await getSetting('separationService').catch(() => '');
    const input = h('input', { type: 'text', value: last || 'http://localhost:8000', 'aria-label': 'Service address', spellcheck: false, autocomplete: 'off' }), note = h('p', { class: 'hint', role: 'status' }, '');
    dialog({
      title: 'Connect a separation service', confirm: 'Connect',
      body: h('div', { class: 'stack' }, h('p', {}, 'Enter the address of a separation service you run or trust. None is included with Pulse Beat.'), input, note),
      onConfirm: async () => {
        note.textContent = 'Checking…';
        try {
          this.service = await connectService(input.value.trim());
          putSetting('separationService', input.value.trim()).catch(() => {});
          this._use(this.service);
          toast(`Connected. It offers ${this.service.stems.map(x => STEM_NAMES[x].toLowerCase()).join(', ')}.`, 'good');
          return true;
        } catch (err) { note.textContent = err.message; return false; }
      },
    });
    s.renderPanel();
  }

  /** Finds the notes in an audio clip. Times are in beats from the start of the clip. */
  async listen(run, clip, { mode, sensitivity, grid }) {
    const { s } = this, part = s.region(clip, 0), found = await run('notes', { channels: part.channels, sr: part.sr, mode, sensitivity });
    const beats = s.project.bpm / 60, seen = new Set(), snap = v => grid ? Math.round(v / grid) * grid : v, notes = [];
    for (const n of found) {
      // The grid is the song's, so the clip's own start position counts.
      const t = Math.max(0, snap(clip.start + n.s * beats) - clip.start), d = mode === 'drums' ? .25 : Math.max(grid || .1, (n.e - n.s) * beats), key = `${n.p}:${t.toFixed(3)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      notes.push({ p: n.p, t, d, v: n.v });
    }
    return notes;
  }

  toNotes(id) {
    const { s } = this;
    if (!s.canAdd(1)) return;
    return s.busy('Listening for notes…', async run => {
      const { track, clip } = s.findClip(id), type = MODES[this.mode][2], beats = s.project.bpm / 60, notes = await this.listen(run, clip, this);
      if (!notes.length) { toast('No clear notes were found. Try another type or a higher sensitivity.', 'error'); return; }
      const t = s.addTrack(type, `${track.name.slice(0, 26)} notes`);
      if (!t) return;
      if (type === 'synth' && this.mode === 'melody' && notes.reduce((a, n) => a + n.p, 0) / notes.length < 47) t.instrument = 'bass';
      const made = noteClip(clip.start, clip.dur * beats, `${clip.name} notes`, notes);
      t.clips = [made];
      s.sel = new Set([made.id]);
      s.tab = 'editor';
      s.commit();
      toast(`${notes.length} notes found. Check them in the note editor.`, 'good');
    });
  }

  /** Records a track with its effects. Volume and pan stay adjustable on the new track. */
  bounce(id) {
    const { s } = this;
    if (!s.canAdd(1)) return;
    return s.busy('Recording the track…', async (run, { signal }) => {
      const { project } = s, t = project.tracks.find(x => x.id === id), spb = 60 / project.bpm, start = Math.min(...t.clips.map(c => c.start));
      const solo = { ...project, tracks: [{ ...t, volume: 1, pan: 0, muted: false, soloed: false }] };
      const buf = await renderMix(solo, s.engine.buffers, { bypassMaster: true, from: start * spb });
      if (signal.aborted) return;
      const name = `${t.name.slice(0, 28)} (audio)`, key = await s.storeSound([0, 1].map(c => buf.getChannelData(c)), buf.sampleRate, name), made = s.addTrack('audio', name);
      if (!made) return;
      made.clips = [audioClip(key, start, buf.duration, name)];
      made.volume = t.volume; made.pan = t.pan; made.fx = defaultFx();
      t.muted = true;
      s.commit();
      toast(`"${t.name}" is now audio. The original is muted, so you can go back to it.`, 'good');
    });
  }

  separate(id) {
    const { s, provider } = this, stems = provider.stems.filter(x => this.stems.has(x));
    if (!stems.length) { toast('Choose at least one stem.'); return; }
    if (!s.canAdd(stems.length)) return;
    return s.busy(provider.remote ? `Sending audio to ${provider.name}…` : 'Separating…', async (run, { signal, progress }) => {
      const { track, clip } = s.findClip(id), part = s.region(clip, 0);
      const source = s.makeBuffer(part.channels, part.sr);
      const out = await provider.run(
        { channels: part.channels, sr: part.sr, stems, ...(provider.id === 'service' && { wav: encodeWav(source, 24) }) },
        { signal, progress, decode: b => s.engine.decode(b) });
      const found = s.findClip(id);
      if (!found || !s.canAdd(stems.length)) return;
      for (const stem of stems) {
        const { channels, sampleRate } = out[stem], name = `${STEM_NAMES[stem]}`, key = await s.storeSound(channels, sampleRate, `${clip.name} ${name}`);
        const t = s.addTrack('audio', `${track.name.slice(0, 18)}: ${name}`);
        const { raw, pitch, ...rest } = structuredClone(clip);
        t.clips = [{ ...rest, id: crypto.randomUUID(), audioId: key, offset: 0, dur: Math.min(clip.dur, channels[0].length / sampleRate), name }];
        t.volume = track.volume; t.pan = track.pan; t.fx = defaultFx();
      }
      // The stems replace the sound of the source, so it is muted, not deleted.
      found.track.muted = true;
      s.commit();
      toast(`${stems.length} stems added. "${track.name}" is muted so you do not hear it twice.`, 'good');
    });
  }
}
