// Studio controller: owns the project, undo history, saving, recording and layout.

import { h, icon, mark, iconBtn, select, dialog, toast, askText, pickFiles, download, MUSIC_FILES } from './ui.js';
import { Engine, MicRecorder, openMonitor, clipBeats, projectEnd, renderMix, bufferPeak } from './engine.js';
import { encodeAs, describeFile, compressedFormats, formatRate, WAV_FORMATS } from './encode.js';
import { getProject, saveProject, saveAudio, getAudio, getSetting, savePart, listParts, deleteParts, createTrack, audioClip, noteClip, uid, projectAudioIds, storeKind, MAX_TRACKS } from './storage.js';
import { startJob, Cancelled } from './jobs.js';
import { Timeline } from './timeline.js';
import { Editor } from './editor.js';
import { mixerPanel, lyricsPanel, Instrument, Sounds } from './panels.js';
import { effectsPanel, effectReadings } from './panels/effects.js';
import { Mastering } from './panels/mastering.js';
import { Vocals } from './panels/vocals.js';
import { Convert } from './panels/convert.js';
import { AutoMix } from './panels/automix.js';
import { Perform } from './panels/perform.js';
import { LOOPS, NOTE_NAMES, SCALES } from './music.js';
import { readMidi, drumLane } from './midi.js';
import { Coach } from './learn/coach.js';
import { Help } from './learn/help.js';
import { SHORTCUTS } from './content/guide.js';

const TYPE_NAMES = { audio: 'Voice/Audio', synth: 'Instrument', drums: 'Drums', sampler: 'Sampler' };
const PREFS = 'pulsar-recording';
const MAX_UNDO = 100;
const MAX_FILE_MB = 400;
const PART_SECONDS = 2; // how often a running recording is written to disk
const MIC_ERRORS = {
  NotAllowedError: 'Microphone access is blocked. Allow it from the icon in the address bar, then try again.',
  NotFoundError: 'No microphone was found. Connect one and try again.',
  OverconstrainedError: 'The chosen microphone is not connected. Pick another in recording settings.',
  NotReadableError: 'Another app is using the microphone.',
};
const diskFull = err => err?.name === 'QuotaExceededError';

export class Studio {
  constructor(root, onExit) {
    this.root = root;
    this.onExit = onExit;
    this.sel = new Set();
    this.trackId = null;
    this.snap = 1;
    this.tab = 'mixer';
    this.panelOpen = true;
    this.soundsOpen = window.innerWidth > 1180;
    this.recording = null;
    this.large = { master: true, perform: true }; // tools that can take the place of the timeline
    this.monitors = new Map();
    this.userPresets = [];
    this.clipboard = [];
    this.prefs = { deviceId: '', countIn: true, monitor: false, offsetMs: 0, ...JSON.parse(localStorage.getItem(PREFS) ?? '{}') };
    this.abort = new AbortController();
  }

  async open(id) {
    await this._lock(id);
    this.project = await getProject(id);
    if (!this.project) throw new Error('This project no longer exists.');
    this.userPresets = await getSetting('fxPresets').catch(() => null) ?? [];
    this.engine = new Engine();
    this.engine.onEnd = () => this._transportChanged();
    await this.engine.init(this.project);
    const missing = [];
    for (const audioId of projectAudioIds(this.project)) {
      try { await this._loadAudio(audioId); } catch { missing.push(audioId); }
    }
    if (missing.length) toast(`${missing.length} audio file(s) could not be loaded.`, 'error');
    for (const t of this.project.tracks) {
      for (const c of t.clips) {
        if (c.dur == null && c.type === 'audio') {
          c.dur = Math.max(.05, (this.engine.buffers.get(c.audioId)?.duration ?? 1) - c.offset - (c.trimEnd ?? 0));
          delete c.trimEnd;
        }
      }
    }
    this.trackId = this.project.tracks[0]?.id ?? null;
    this.history = [this._snapshot()];
    this.historyAt = 0;
    this.timeline = new Timeline(this);
    this.editor = new Editor(this);
    this.instrument = new Instrument(this);
    this.sounds = new Sounds(this);
    this.mastering = new Mastering(this);
    this.vocals = new Vocals(this);
    this.convert = new Convert(this);
    this.automix = new AutoMix(this);
    this.perform = new Perform(this);
    this.helpbar = new Help(this);
    this.coach = new Coach(this);
    this._build();
    this._bind();
    this.render();
    this._frame();
    this._offerRecovery().catch(console.error);
  }

  /** Two tabs saving the same song would overwrite each other, so only one may have it open. */
  async _lock(id) {
    if (!navigator.locks) return;
    const got = await new Promise(resolve => {
      navigator.locks.request(`pulsar-song-${id}`, { ifAvailable: true }, lock => {
        resolve(!!lock);
        return lock && new Promise(res => { this.unlock = res; });
      }).catch(() => resolve(true));
    });
    if (!got) throw new Error('this song is already open in another tab');
  }

  // ── Background work ────────────────────────────────────────────────

  /**
   * Shows a task bar while `fn(run, { signal, progress })` works. run(type, payload) starts a background
   * job. Only one task runs at a time. Throws when it fails or is cancelled.
   */
  async work(label, fn) {
    if (this.task) throw new Error('Another task is still running. Wait for it, or cancel it first.');
    const bar = h('i'), abort = new AbortController(), text = h('span', {}, label);
    const progress = p => { bar.style.width = `${Math.round(p * 100)}%`; };
    const el = h('div', { class: 'task', role: 'status' }, text, h('div', { class: 'task-bar' }, bar), h('button', { class: 'btn sm', onclick: () => abort.abort() }, 'Cancel'));
    this.task = { abort };
    this.root.append(el);
    const stopped = new Promise((_, reject) => abort.signal.addEventListener('abort', () => reject(new Cancelled('Cancelled'))));
    stopped.catch(() => {});
    const run = (type, payload) => {
      if (abort.signal.aborted) throw new Cancelled('Cancelled');
      const job = startJob(type, payload, progress);
      abort.signal.addEventListener('abort', job.cancel);
      return job.promise;
    };
    try {
      await new Promise(requestAnimationFrame);
      // Work that has no way to stop early is simply no longer waited for.
      return await Promise.race([fn(run, { signal: abort.signal, progress }), stopped]);
    } finally { el.remove(); this.task = null; }
  }

  /** Runs something that may fail and tells the user when it does. */
  async attempt(fn) {
    try { return await fn(); } catch (err) {
      if (err instanceof Cancelled || err?.name === 'AbortError') { toast('Cancelled. Nothing was changed.'); return; }
      console.error(err);
      toast(diskFull(err) ? 'Browser storage is full. Export your song and delete old projects.' : `That did not work: ${err.message}`, 'error');
    }
  }
  busy(label, fn) { return this.attempt(() => this.work(label, fn)); }

  // ── Selection helpers ──────────────────────────────────────────────

  get track() { return this.project.tracks.find(t => t.id === this.trackId); }
  selectedClips() {
    return this.project.tracks.flatMap(track => track.clips.filter(c => this.sel.has(c.id)).map(clip => ({ track, clip })));
  }
  findClip(id) {
    for (const track of this.project.tracks) for (const clip of track.clips) if (clip.id === id) return { track, clip };
    return null;
  }
  /** The audio clip that clip tools work on: the selected one, or the one on the selected track. */
  audioTarget() {
    const has = x => x.clip.type === 'audio' && this.engine.buffers.has(x.clip.audioId);
    const picked = this.selectedClips().find(has);
    if (picked || !this.track) return picked ?? null;
    const own = this.track.clips.map(clip => ({ track: this.track, clip })).filter(has), at = this.engine.position();
    return own.find(({ clip }) => at >= clip.start && at < clip.start + clipBeats(clip, this.project.bpm)) ?? own[0] ?? null;
  }
  /** Copies the sound a clip uses, with `spare` seconds around it so its edges can still be moved. */
  region({ audioId, offset, dur }, spare = 1) {
    const buf = this.engine.buffers.get(audioId), sr = buf.sampleRate;
    const a = Math.max(0, Math.round((offset - spare) * sr)), b = Math.min(buf.length, Math.round((offset + dur + spare) * sr));
    return { sr, from: a / sr, channels: Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c).slice(a, b)) };
  }
  makeBuffer(channels, sampleRate) {
    const buf = new AudioBuffer({ length: Math.max(1, channels[0].length), sampleRate, numberOfChannels: channels.length });
    channels.forEach((d, c) => buf.copyToChannel(d, c));
    return buf;
  }
  barStart() {
    const bar = this.project.beatsPerBar;
    return Math.floor((this.engine.position() + 1e-6) / bar) * bar;
  }
  select(ids, trackId = this.trackId) {
    if (trackId !== this.trackId) this.instrument.releaseAll();
    this.sel = new Set(ids);
    this.trackId = trackId;
    this.timeline.updateSelection();
    this._updateTools();
    this.renderPanel();
  }

  // ── Editing and history ────────────────────────────────────────────

  _snapshot() { return JSON.stringify(this.project); }

  commit({ render = true, restart = true, panel = true } = {}) {
    const snap = this._snapshot();
    if (snap !== this.history[this.historyAt]) {
      this.history.splice(this.historyAt + 1);
      this.history.push(snap);
      if (this.history.length > MAX_UNDO) this.history.shift();
      this.historyAt = this.history.length - 1;
      this.scheduleSave();
    }
    this.engine.setProject(this.project, { restart: restart && !this.recording });
    if (render) this.render(panel);
    else { this._updateTools(); this.mastering.touched(); }
  }

  mix() {
    this.engine.applyMix();
    const level = id => id === 'master' ? this.project.master.volume : this.project.tracks.find(t => t.id === id)?.volume;
    for (const el of this.root.querySelectorAll('[data-bind]')) {
      if (el !== document.activeElement) el.value = level(el.dataset.bind);
    }
  }

  _travel(step) {
    const snap = this.history[this.historyAt + step];
    if (!snap || this.recording) return;
    this.historyAt += step;
    this.vocals.leave();
    this.mastering.reset();
    this.automix.reset();
    this.perform.reset();
    const { audioIds, lyrics } = this.project;
    this.project = JSON.parse(snap);
    // Audio stays owned by the project even when the clip using it is undone.
    this.project.audioIds = audioIds;
    this.project.lyrics = lyrics;
    this.sel = new Set(this.selectedClips().map(({ clip }) => clip.id));
    if (!this.track) this.trackId = this.project.tracks[0]?.id ?? null;
    this.engine.setProject(this.project);
    this.scheduleSave();
    this.render();
  }
  undo() { this._travel(-1); }
  redo() { this._travel(1); }

  scheduleSave() {
    this.dirty = true;
    this._status('Saving…');
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 500);
  }

  /** Says where the song stands. Nothing is sent anywhere unless a cloud store is plugged in. */
  _status(text, bad = false) {
    this.status.textContent = text;
    this.status.classList.toggle('bad', bad);
    this.status.disabled = !bad;
    this.status.title = bad ? 'Click to try saving again' : 'Songs are kept in this browser, on this computer';
  }

  async save() {
    clearTimeout(this.saveTimer);
    // One save at a time, so an older one can never land after a newer one.
    if (this.saving) { await this.saving; }
    if (!this.dirty) return;
    this.dirty = false;
    this.saving = saveProject(this.project);
    try {
      await this.saving;
      this.saveFailed = false;
      this._status(this.dirty ? 'Saving…' : storeKind() === 'local' ? 'Saved on this computer' : 'Saved');
    } catch (err) {
      this.dirty = true;
      this._status('Not saved. Retry', true);
      // Keeps trying quietly; says it out loud only the first time.
      if (!this.saveFailed) toast(diskFull(err) ? 'Browser storage is full. Export your song and delete old projects, then press Retry.' : `Could not save: ${err.message}. Your work is still open here; it will be tried again.`, 'error');
      this.saveFailed = true;
      if (!this.abort.signal.aborted) this.saveTimer = setTimeout(() => this.save(), 15000);
    } finally { this.saving = null; }
  }

  // ── Tracks and clips ───────────────────────────────────────────────

  canAdd(n = 1) {
    const left = MAX_TRACKS - this.project.tracks.length;
    if (n <= left) return true;
    toast(left > 0 ? `This needs ${n} tracks, but a song holds ${MAX_TRACKS} and only ${left} ${left === 1 ? 'is' : 'are'} free.` : `A song can have ${MAX_TRACKS} tracks. Delete one to make room.`, 'error');
    return false;
  }

  /** Adds a track and selects it. Returns null when the song is full. */
  addTrack(type, name) {
    if (!this.canAdd()) return null;
    const count = this.project.tracks.filter(t => t.type === type).length + 1;
    const used = this.project.tracks.length;
    const track = createTrack(type, name ?? `${TYPE_NAMES[type]} ${count}`, used);
    this.project.tracks.push(track);
    this.trackId = track.id;
    this.sel.clear();
    return track;
  }

  startWith(type) {
    if (!this.addTrack(type)) return;
    this.tab = type === 'audio' ? 'fx' : 'keys';
    this.panelOpen = true;
    this.commit();
    this._reveal();
  }

  /** Scrolls to the selected track, and to the selected clip when it is out of sight. */
  _reveal() {
    const { el, rows, headerW, ppb } = this.timeline, row = rows.querySelector(`[data-track="${this.trackId}"]`);
    if (!row) return;
    const top = row.offsetTop, room = el.clientHeight - 32;
    if (top < el.scrollTop || top + row.offsetHeight > el.scrollTop + room) el.scrollTop = Math.max(0, top + row.offsetHeight - room);
    const first = Math.min(...this.selectedClips().map(({ clip }) => clip.start)) * ppb;
    if (Number.isFinite(first) && (first < el.scrollLeft || first > el.scrollLeft + el.clientWidth - headerW - 60)) el.scrollLeft = Math.max(0, first - 60);
  }

  addTrackDialog() {
    if (this.recording || !this.canAdd()) return;
    const about = {
      audio: ['mic', 'Record a microphone or import a file'], synth: ['synth', 'Piano, bass, leads, pads and more'],
      drums: ['drums', 'Beat grid with three drum kits'], sampler: ['sampler', '16 pads for your own sounds'],
    };
    const dlg = dialog({
      title: 'Add track',
      body: h('div', { class: 'choices' }, Object.entries(about).map(([type, [ic, text]]) =>
        h('button', { type: 'button', class: 'choice', onclick: () => { dlg.close(); this.startWith(type); } },
          icon(ic, 24), h('b', {}, TYPE_NAMES[type]), h('small', {}, text)))),
    });
  }

  deleteTrack(id) {
    if (this.recording) return;
    this.monitors.get(id)?.close();
    this.monitors.delete(id);
    this.project.tracks = this.project.tracks.filter(t => t.id !== id);
    if (this.trackId === id) this.trackId = this.project.tracks[0]?.id ?? null;
    this.sel = new Set(this.selectedClips().map(({ clip }) => clip.id));
    this.commit();
  }

  addNoteClip(track, start) {
    const bar = this.project.beatsPerBar;
    const clip = noteClip(start, bar * (track.type === 'synth' ? 4 : 2), 'Pattern');
    track.clips.push(clip);
    this.sel = new Set([clip.id]);
    this.trackId = track.id;
    this.tab = 'editor';
    this.panelOpen = true;
    this.commit();
  }

  addLoop(id, target, beat = this.barStart()) {
    const loop = LOOPS.find(l => l.id === id);
    if (!loop || this.recording) return;
    const len = loop.bars * 4;
    const free = t => t.clips.every(c => c.start + clipBeats(c, this.project.bpm) <= beat + 1e-6 || c.start >= beat + len - 1e-6);
    const fits = t => t?.type === loop.type && t.instrument === loop.instrument && free(t);
    let track = fits(target) ? target : this.project.tracks.find(fits);
    if (!track) {
      track = this.addTrack(loop.type, loop.kind === 'Beats' ? 'Drums' : loop.kind);
      if (!track) return;
      track.instrument = loop.instrument;
    }
    const clip = noteClip(beat, len, loop.name, loop.notes(this.project.key));
    track.clips.push(clip);
    this.trackId = track.id;
    this.sel = new Set([clip.id]);
    this.commit();
    this._reveal();
    toast(`${loop.name} added`);
  }

  deleteSelection() {
    if (this.recording || !this.sel.size) return;
    for (const t of this.project.tracks) t.clips = t.clips.filter(c => !this.sel.has(c.id));
    this.sel.clear();
    this.commit();
  }

  split() {
    if (this.recording) return;
    const at = this.engine.position(), bpm = this.project.bpm;
    const under = ({ clip }) => at > clip.start + .01 && at < clip.start + clipBeats(clip, bpm) - .01;
    let hits = this.selectedClips().filter(under);
    if (!hits.length && this.track) hits = this.track.clips.map(clip => ({ track: this.track, clip })).filter(under);
    if (!hits.length) { toast('Move the playhead over a clip on the selected track to split it.'); return; }
    this.sel.clear();
    for (const { track, clip } of hits) {
      const right = { ...structuredClone(clip), id: uid(), start: at };
      if (clip.type === 'audio') {
        const secs = (at - clip.start) * 60 / bpm;
        right.offset = clip.offset + secs;
        right.dur = clip.dur - secs;
        right.fadeIn = 0;
        right.fadeOut = Math.min(clip.fadeOut, right.dur);
        clip.dur = secs;
        clip.fadeIn = Math.min(clip.fadeIn, secs);
        clip.fadeOut = 0;
      } else {
        const beats = at - clip.start;
        right.offset = clip.offset + beats;
        right.len = clip.len - beats;
        clip.len = beats;
      }
      track.clips.push(right);
      this.sel.add(right.id);
    }
    this.commit();
  }

  duplicate() {
    const hits = this.selectedClips();
    if (!hits.length || this.recording) return;
    const start = Math.min(...hits.map(x => x.clip.start));
    const end = Math.max(...hits.map(x => x.clip.start + clipBeats(x.clip, this.project.bpm)));
    const copies = hits.map(({ track, clip }) => ({ trackId: track.id, clip: structuredClone(clip) }));
    this._place(copies, end - start);
  }

  copy() {
    this.clipboard = this.selectedClips().map(({ track, clip }) => ({ trackId: track.id, clip: structuredClone(clip) }));
    if (this.clipboard.length) toast(`Copied ${this.clipboard.length} clip${this.clipboard.length > 1 ? 's' : ''}`);
  }

  paste() {
    if (!this.clipboard.length || this.recording) return;
    const first = Math.min(...this.clipboard.map(x => x.clip.start));
    this._place(this.clipboard.map(x => ({ ...x, clip: structuredClone(x.clip) })), this.timeline.snap(this.engine.position()) - first);
  }

  _place(items, shift) {
    this.sel.clear();
    for (const { trackId, clip } of items) {
      const track = this.project.tracks.find(t => t.id === trackId);
      if (!track) continue;
      clip.id = uid();
      clip.start += shift;
      track.clips.push(clip);
      this.sel.add(clip.id);
    }
    this.commit();
  }

  // ── Audio files ────────────────────────────────────────────────────

  async _loadAudio(id) {
    const entry = await getAudio(id);
    if (!entry) throw new Error('missing');
    const channels = entry.channels ?? (entry.pcm && [entry.pcm]);
    const buf = channels ? this.makeBuffer(channels, entry.sampleRate) : await this.engine.decode(entry.bytes ?? entry.arrayBuffer);
    this.engine.buffers.set(id, buf);
  }

  /** Keeps sound made in the studio. Returns its id. */
  async storeSound(channels, sampleRate, name) {
    const id = uid(), copy = channels.map(d => Float32Array.from(d));
    await this._storing(() => saveAudio({ id, name, sampleRate, channels: copy }));
    this.engine.buffers.set(id, this.makeBuffer(copy, sampleRate));
    this.project.audioIds.push(id);
    return id;
  }

  async _storing(fn) {
    this._status('Storing audio…');
    try { return await fn(); } finally { this._status(this.dirty || this.saveFailed ? 'Saving…' : 'Saved on this computer'); }
  }

  async storeFile(file) {
    if (file.size > MAX_FILE_MB * 1e6) throw new Error(`${file.name} is larger than ${MAX_FILE_MB} MB. Save it as a shorter or compressed file, such as FLAC or MP3, and import that.`);
    const room = await navigator.storage?.estimate?.().catch(() => null);
    if (room?.quota && room.quota - room.usage < file.size * 1.1) throw new Error(`There is not enough browser storage left for ${file.name}. Delete old songs or free some disk space.`);
    const bytes = await file.arrayBuffer();
    let buf;
    try { buf = await this.engine.decode(bytes.slice(0)); }
    catch { throw new Error(`${file.name} is not an audio file this browser can read.`); }
    if (!buf.length) throw new Error(`${file.name} has no sound in it.`);
    const id = uid();
    await this._storing(() => saveAudio({ id, name: file.name, bytes }));
    this.engine.buffers.set(id, buf);
    this.project.audioIds.push(id);
    return { id, buf, name: file.name.replace(/\.[^.]+$/, '') };
  }

  async importFiles(files, target, beat = this.barStart()) {
    if (this.recording) return;
    let added = 0, midi = 0;
    for (const file of files) {
      try {
        if (/\.midi?$/i.test(file.name)) { if (await this._importMidi(file, beat)) { midi++; continue; } break; }
        const reuse = target?.type === 'audio' && !added;
        if (!reuse && !this.canAdd()) break;
        const { id, buf, name } = await this.storeFile(file);
        const track = reuse ? target : this.addTrack('audio', name.slice(0, 40));
        const clip = audioClip(id, beat, buf.duration, name);
        track.clips.push(clip);
        this.trackId = track.id;
        this.sel = new Set([clip.id]);
        added++;
      } catch (err) { toast(diskFull(err) ? 'Browser storage is full. Delete old songs and try again.' : err.message, 'error'); }
    }
    if (!added && !midi) return;
    this.commit();
    this._reveal();
    if (added) toast(added > 1 ? `${added} files imported` : 'Audio imported');
  }

  /** Puts each part of a MIDI file on its own track. Returns false when it does not fit. */
  async _importMidi(file, beat) {
    if (file.size > 5e6) throw new Error(`${file.name} is too large for a MIDI file.`);
    const { bpm, parts } = readMidi(new Uint8Array(await file.arrayBuffer())), bar = this.project.beatsPerBar, name = file.name.replace(/\.[^.]+$/, '');
    if (!this.canAdd(parts.length)) return false;
    const first = !this.project.tracks.some(t => t.clips.length);
    if (first) this.project.bpm = Math.max(40, Math.min(240, bpm));
    let moved = 0;
    for (const part of parts) {
      const t = this.addTrack(part.drums ? 'drums' : 'synth', (part.name || name).slice(0, 40));
      const notes = part.notes.map(n => {
        if (part.drums) return { ...n, p: drumLane(n.p), d: .25 };
        // The note editor shows C1 to C7, so notes outside it move by whole octaves.
        const p = n.p < 24 ? n.p % 12 + 24 : n.p > 96 ? n.p % 12 + 84 : n.p;
        if (p !== n.p) moved++;
        return { ...n, p };
      });
      t.clips = [noteClip(beat, Math.max(bar, Math.ceil(Math.max(...notes.map(n => n.t + n.d)) / bar - .02) * bar), name.slice(0, 40), notes)];
      this.sel = new Set([t.clips[0].id]);
    }
    toast(`${parts.length} ${parts.length === 1 ? 'part' : 'parts'} imported from ${file.name}${first ? `, tempo set to ${this.project.bpm} BPM` : ''}.${moved ? ` ${moved} very high or low notes were moved by octaves.` : ''}`, 'good');
    return true;
  }

  setPad(track, i, pad) {
    track.pads[i] = { gain: 0, tune: 0, ...pad };
    this.commit();
  }

  async loadPad(track, i, file) {
    try {
      const { id, name } = await this.storeFile(file);
      this.setPad(track, i, { audioId: id, name: name.slice(0, 24) });
    } catch (err) { toast(err.message, 'error'); }
  }

  shotToPad(shot) {
    const t = this.track?.type === 'sampler' ? this.track : this.project.tracks.find(x => x.type === 'sampler') ?? this.addTrack('sampler');
    if (!t) return;
    this.trackId = t.id;
    this.tab = 'keys';
    this.panelOpen = true;
    this.setPad(t, this.instrument.pad, { drum: shot.drum, name: shot.name });
    toast(`${shot.name} is on pad ${this.instrument.pad + 1}`);
  }

  // ── Transport ──────────────────────────────────────────────────────

  async togglePlay() {
    if (this.recording) { await this.stopRecording(); return; }
    if (this.engine.stopCompare) { this.engine.stopCompare(); return; }
    if (this.engine.playing) this.engine.stop();
    else {
      this.sounds.stop();
      await this.engine.play();
    }
    this._transportChanged();
  }

  async stop() {
    if (this.recording) { await this.stopRecording(); return; }
    this.engine.stop(0);
    this._transportChanged();
    this.timeline.el.scrollLeft = 0;
  }

  seek(beat) {
    if (this.recording) return;
    this.engine.seek(beat);
    this._showPosition();
  }

  _transportChanged() {
    const on = this.engine.playing;
    this.playBtn.replaceChildren(icon(on ? 'pause' : 'play', 20));
    this.playBtn.title = on ? 'Pause (Space)' : 'Play (Space)';
    this.playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
    this.recBtn.classList.toggle('on', !!this.recording);
    this.recBtn.title = this.recording ? 'Stop recording (R)' : 'Record (R)';
    this.recBtn.setAttribute('aria-label', this.recording ? 'Stop recording' : 'Record');
    this.root.classList.toggle('is-recording', !!this.recording);
    this._showPosition();
  }

  // ── Recording ──────────────────────────────────────────────────────

  async record() {
    if (this.starting) return;
    if (this.recording) { await this.stopRecording(); return; }
    this.starting = true;
    try {
      let track = this.track;
      if (!track) {
        track = this.addTrack('audio');
        if (!track) return;
        this.commit();
      }
      if (this.engine.playing) this.engine.stop();
      this.sounds.stop();
      const rec = { track, notes: [] };
      if (track.type === 'audio') {
        if (!await this._mayUseMic()) return;
        rec.mic = new MicRecorder(this.engine);
        try {
          await rec.mic.open({
            deviceId: this.prefs.deviceId,
            // A track that is already being monitored must not be heard twice.
            monitorInto: this.prefs.monitor && !this.monitors.has(track.id) ? this.engine.graph.strip(track.id).input : null,
            onChunk: () => this._backUp(rec),
          });
        } catch (err) {
          rec.mic.close();
          toast(MIC_ERRORS[err.name] ?? err.message, 'error');
          return;
        }
      } else if (this.tab !== 'keys') this.openTab('keys');
      rec.start = this.engine.beat;
      await this.engine.play({ countIn: this.prefs.countIn ? this.project.beatsPerBar : 0, record: true });
      rec.time = this.engine.passes[0].time;
      Object.assign(rec, { take: uid(), saved: 0, parts: 0 });
      this.recording = rec;
      this._transportChanged();
    } finally { this.starting = false; }
  }

  /** The first time, explains why the browser will ask for the microphone. Resolves to false when the user says no. */
  async _mayUseMic() {
    const state = await navigator.permissions?.query({ name: 'microphone' }).then(p => p.state).catch(() => null);
    if (state === 'granted' || state === 'denied' || this.prefs.micExplained) return true;
    return new Promise(done => {
      let ok = false;
      dialog({
        title: 'Use your microphone?', confirm: 'Continue', cancel: 'Not now',
        body: h('div', { class: 'stack' }, h('p', {}, 'To record, Pulse Beat needs to hear your microphone or audio input. Your browser will ask you to allow it next.'),
          h('p', { class: 'hint' }, 'It is used only while you record or listen to yourself. The recording is saved in this browser, on this computer.')),
        onConfirm: () => { ok = true; this.prefs.micExplained = true; localStorage.setItem(PREFS, JSON.stringify(this.prefs)); },
      }).addEventListener('close', () => done(ok));
    });
  }

  async stopRecording() {
    const rec = this.recording;
    if (!rec || rec.stopping) return;
    rec.stopping = true;
    this.instrument.releaseAll();
    const end = this.engine.position();
    const { track } = rec;
    let clip;
    try {
      if (rec.mic) {
        const take = await rec.mic.finish(rec.time, this.prefs.offsetMs / 1000);
        const lead = Math.max(0, take.lead);
        const dur = take.data.length / take.sampleRate - lead;
        if (dur > .05) {
          const id = uid();
          const buf = new AudioBuffer({ length: take.data.length, sampleRate: take.sampleRate, numberOfChannels: 1 });
          buf.copyToChannel(take.data, 0);
          this.engine.buffers.set(id, buf);
          this.project.audioIds.push(id);
          clip = audioClip(id, rec.start, dur, `Take ${track.clips.length + 1}`, lead);
          await this._storing(() => saveAudio({ id, name: clip.name, sampleRate: take.sampleRate, channels: [take.data] }));
          rec.kept = true;
          if (Math.max(...rec.mic.peaks) < .0005) toast('The take is silent. Check that the right microphone is selected and not muted.', 'error');
        }
      } else if (rec.notes.length) {
        const bar = this.project.beatsPerBar;
        const start = Math.floor(rec.start / bar) * bar;
        const last = Math.max(...rec.notes.map(n => n.t + n.d));
        const len = Math.max(bar, Math.ceil((Math.max(last, Math.min(end, last + bar)) - start) / bar - .02) * bar);
        clip = noteClip(start, len, `Take ${track.clips.length + 1}`, rec.notes.map(n => ({ ...n, t: Math.max(0, n.t - start) })));
      }
    } catch (err) {
      toast(diskFull(err) ? 'Browser storage is full, so this take is only kept until you close the page. Export it now, then delete old songs.' : `The recording could not be saved: ${err.message}. Export it before closing the page.`, 'error');
    }
    this.engine.stop(rec.start);
    this.recording = null;
    this.timeline.endTake();
    if (clip) {
      track.clips.push(clip);
      this.sel = new Set([clip.id]);
      this.trackId = track.id;
      this.commit();
    } else this.render();
    this._transportChanged();
    if (rec.kept) { await this.save(); if (!this.dirty) deleteParts(rec.take).catch(() => {}); }
    else if (rec.mic && !clip) deleteParts(rec.take).catch(() => {});
    await this.perform.recorded(track, clip);
  }

  /** Writes what has been recorded so far, so a crash or power cut does not lose the take. */
  _backUp(rec, all = false) {
    const { mic } = rec;
    if (!rec.take || rec.stopping) return;
    const { sampleRate } = this.engine.ctx;
    if (!all && mic.chunks.slice(rec.saved).reduce((n, c) => n + c.length, 0) < PART_SECONDS * sampleRate) return;
    const fresh = mic.chunks.slice(rec.saved), data = new Float32Array(fresh.reduce((n, c) => n + c.length, 0));
    let o = 0;
    for (const c of fresh) { data.set(c, o); o += c.length; }
    rec.saved = mic.chunks.length;
    const lead = Math.max(0, rec.time + mic.delay(this.prefs.offsetMs / 1000) - (mic.firstFrame ?? 0) / sampleRate);
    savePart({ take: rec.take, n: rec.parts++, song: this.project.id, track: rec.track.id, start: rec.start, at: Date.now(), lead, sampleRate, data })
      .catch(err => { if (!rec.warned) toast(diskFull(err) ? 'Browser storage is almost full. Stop and export soon.' : `The running recording cannot be backed up: ${err.message}`, 'error'); rec.warned = true; });
  }

  async _offerRecovery() {
    const takes = Map.groupBy ? Map.groupBy((await listParts()).filter(p => p.song === this.project.id), p => p.take) : new Map();
    for (const [take, parts] of takes) {
      parts.sort((a, b) => a.n - b.n);
      const { sampleRate, lead, start, track: trackId, at } = parts[0], length = parts.reduce((n, p) => n + p.data.length, 0);
      const secs = length / sampleRate - lead;
      if (secs < .5) { await deleteParts(take); continue; }
      await new Promise(done => dialog({
        title: 'Recover a recording?', confirm: 'Recover', cancel: 'Delete it',
        body: h('p', {}, `Pulse Beat closed while recording on ${new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. ${Math.round(secs)} seconds were kept.`),
        onCancel: async () => { await deleteParts(take); done(); },
        onConfirm: () => this.attempt(async () => {
          const data = new Float32Array(length);
          let o = 0;
          for (const p of parts) { data.set(p.data, o); o += p.data.length; }
          const track = this.project.tracks.find(t => t.id === trackId && t.type === 'audio') ?? this.addTrack('audio', 'Recovered');
          if (!track) return;
          const id = await this.storeSound([data], sampleRate, 'Recovered take'), clip = audioClip(id, start, secs, 'Recovered take', lead);
          track.clips.push(clip);
          this.sel = new Set([clip.id]);
          this.trackId = track.id;
          this.commit();
          await this.save();
          if (!this.dirty) await deleteParts(take);
        }).finally(done),
      }));
    }
  }

  async toggleMonitor(id) {
    const open = this.monitors.get(id);
    if (open) { open.close(); this.monitors.delete(id); this.renderPanel(); return; }
    if (!await this._mayUseMic()) return;
    try {
      this.monitors.set(id, await openMonitor(this.engine, this.prefs.deviceId, this.engine.graph.strip(id).input));
      toast('You now hear the microphone through this track. Use headphones to avoid feedback.');
    } catch (err) { toast(MIC_ERRORS[err.name] ?? err.message, 'error'); }
    this.renderPanel();
  }

  noteRecorded(track, pitch, vel = .85) {
    const rec = this.recording;
    if (!rec || rec.mic || rec.track !== track) return null;
    const t = this.engine.position(this.engine.ctx.currentTime - this.engine.outputLatency);
    const note = { p: pitch, t: Math.max(rec.start, t), d: .25, v: Math.round(Math.max(.05, vel) * 100) / 100 };
    rec.notes.push(note);
    return note;
  }

  noteReleased(note) {
    if (this.track?.type === 'synth') note.d = Math.max(.1, this.engine.position(this.engine.ctx.currentTime - this.engine.outputLatency) - note.t);
  }

  async recordingSettings() {
    let devices = [];
    try { devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId); } catch { /* listed as default only */ }
    const p = this.prefs;
    const store = () => localStorage.setItem(PREFS, JSON.stringify(p));
    const box = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: p[key], onchange: e => { p[key] = e.target.checked; store(); } }), label);
    dialog({
      title: 'Recording settings',
      body: h('div', { class: 'stack' },
        h('label', {}, 'Microphone', select([['', 'System default'], ...devices.map((d, i) => [d.deviceId, d.label || `Microphone ${i + 1}`])], p.deviceId, v => { p.deviceId = v; store(); }, 'Microphone')),
        box('countIn', 'Count in one bar before recording'),
        box('monitor', 'Hear myself while recording (use headphones)'),
        h('label', {}, 'Timing correction (ms)', h('input', {
          type: 'number', min: -300, max: 300, step: 1, value: p.offsetMs,
          onchange: e => { p.offsetMs = Math.max(-300, Math.min(300, +e.target.value || 0)); e.target.value = p.offsetMs; store(); },
        })),
        h('p', { class: 'hint' }, 'Latency is corrected automatically. If takes still land late, raise this number.')),
    });
  }

  // ── Export ─────────────────────────────────────────────────────────

  async exportDialog() {
    if (this.recording) return;
    if (!projectEnd(this.project)) { toast('There is nothing to export yet. Add a clip first.'); return; }
    const small = await compressedFormats(), formats = [...Object.entries(WAV_FORMATS).map(([id, f]) => [id, f.label]), ...small];
    const last = this.prefs.export ?? {}, pick = { what: 'mix', format: formats.some(([id]) => id === last.format) ? last.format : 'wav16', rate: last.rate === 48000 ? 48000 : 44100 };
    const mastered = this.project.master.preset !== 'none';
    const rates = select([[44100, '44.1 kHz (music)'], [48000, '48 kHz (video)']], pick.rate, v => { pick.rate = +v; }, 'Sample rate');
    const sync = () => { rates.disabled = !WAV_FORMATS[pick.format]; rates.value = formatRate(pick.format, pick.rate); };
    sync();
    dialog({
      title: 'Export song', confirm: 'Export',
      body: h('div', { class: 'stack' },
        h('label', {}, 'What to export', select([['mix', mastered ? 'Mastered song' : 'Song'], ['plain', 'Mix without mastering'], ['stems', 'Separate file for each track']], pick.what, v => { pick.what = v; }, 'What to export')),
        h('label', {}, 'Format', select(formats, pick.format, v => { pick.format = v; sync(); }, 'Format')),
        h('label', {}, 'Sample rate', rates),
        this.mastering.changes.length > 0 && h('p', {}, 'You have a mastering preview that is not applied. It will not be in the export.'),
        h('p', { class: 'hint' }, small.length ? 'Small files lose a little quality and always use 48 kHz. Not every player opens Opus or AAC files; WAV works everywhere.' : 'This browser cannot write compressed files, so only WAV is offered.'),
        h('p', { class: 'hint' }, 'Muted tracks are left out of the song.')),
      onConfirm: () => {
        this.prefs.export = { format: pick.format, rate: pick.rate };
        localStorage.setItem(PREFS, JSON.stringify(this.prefs));
        this._export(pick.what, pick.format, formatRate(pick.format, pick.rate));
      },
    });
  }

  _export(what, format, sampleRate) {
    return this.busy('Rendering your song…', async (run, { signal, progress }) => {
      const { project, engine } = this, files = [];
      let lowered = 0;
      const write = async (buf, name, peak = bufferPeak(buf)) => {
        if (signal.aborted) return;
        // Only float files can hold peaks above full scale.
        const scale = peak > 1 && format !== 'wav32' ? .999 / peak : 1;
        if (scale < 1) lowered = Math.min(lowered, 20 * Math.log10(scale));
        const made = await encodeAs(format, buf, scale, { signal, progress: what === 'stems' ? null : progress });
        if (!made || signal.aborted) return;
        const facts = await describeFile(made.blob, buf.duration);
        // A compressed file is opened again before it is handed over, so a broken one is never reported as good.
        if (!WAV_FORMATS[format]) {
          const back = await engine.ctx.decodeAudioData(await made.blob.arrayBuffer()).catch(() => null);
          if (!back || Math.abs(back.duration - buf.duration) > .25) throw new Error('the finished file could not be read back. Export as WAV instead');
        }
        if (signal.aborted) return;
        download(made.blob, `${name}.${made.ext}`);
        files.push({ name: `${name}.${made.ext}`, size: made.blob.size, seconds: buf.duration, ...facts });
      };
      if (what !== 'stems') {
        const buf = await renderMix(project, engine.buffers, { sampleRate, bypassMaster: what === 'plain' });
        await write(buf, `${project.name}${what === 'plain' ? ' (unmastered)' : ''}`);
      } else {
        const tracks = project.tracks.filter(t => t.clips.length);
        const solo = t => renderMix({ ...project, tracks: project.tracks.map(x => ({ ...x, muted: false, soloed: x.id === t.id })) }, engine.buffers, { sampleRate, bypassMaster: true });
        // All stems are turned down together, so that they still add up to the mix. Their loudest
        // peak is needed first; very long songs are rendered twice instead of being held in memory.
        const keep = tracks.length * projectEnd(project) * 60 / project.bpm * sampleRate * 8 < 8e8, kept = [], steps = tracks.length * (keep ? 1 : 2);
        let peak = 0;
        for (const [i, t] of tracks.entries()) {
          if (signal.aborted) return;
          progress(i / steps);
          const buf = await solo(t);
          peak = Math.max(peak, bufferPeak(buf));
          if (keep) kept.push(buf);
        }
        for (const [i, t] of tracks.entries()) {
          if (signal.aborted) return;
          if (!keep) progress((tracks.length + i) / steps);
          await write(kept[i] ?? await solo(t), `${project.name} - ${t.name}`, peak);
        }
      }
      if (files.length) this._exported(files, lowered);
    });
  }

  /** Lists what was written. The details are read back from the files themselves. */
  _exported(files, lowered) {
    const time = v => `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`;
    dialog({
      title: 'Export finished', wide: true,
      body: h('div', { class: 'stack' },
        h('div', { class: 'scroll-x' }, h('table', { class: 'numbers files' },
          h('thead', {}, h('tr', {}, ['File', 'Format', 'Sample rate', 'Depth or bitrate', 'Length', 'Size'].map(t => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, files.map(f => h('tr', {}, h('th', { scope: 'row' }, f.name), h('td', {}, f.format), h('td', {}, `${f.rate / 1000} kHz`), h('td', {}, f.depth), h('td', {}, time(f.seconds)), h('td', {}, `${(f.size / 1e6).toFixed(1)} MB`)))))),
        lowered < 0 && h('p', {}, `Turned down by ${(-lowered).toFixed(1)} dB so the loudest peaks do not distort.`),
        h('p', { class: 'hint' }, 'Find the files in your downloads folder.')),
    });
  }

  // ── Layout ─────────────────────────────────────────────────────────

  _build() {
    const p = this.project;
    const name = h('button', { class: 'song-name', title: 'Rename song', onclick: () => askText('Rename song', p.name, 'Rename', v => { this.project.name = v; name.textContent = v; this.commit({ restart: false }); }) }, p.name);
    this.status = h('button', { class: 'status', 'aria-live': 'polite', onclick: () => { this.dirty = true; this._status('Saving…'); this.save(); } });
    this._status('Saved on this computer');
    this.undoBtn = iconBtn('undo', 'Undo (Ctrl+Z)', () => this.undo());
    this.redoBtn = iconBtn('redo', 'Redo (Ctrl+Y)', () => this.redo());
    this.playBtn = h('button', { class: 'play-btn', onclick: () => this.togglePlay() });
    this.recBtn = h('button', { class: 'rec-btn', onclick: () => this.record() }, icon('rec', 20));
    this.loopBtn = iconBtn('loop', 'Loop (L)', () => this.toggleLoop());
    this.metroBtn = iconBtn('metro', 'Metronome (M)', () => this.toggleMetronome());
    this.clock = h('div', { class: 'clock' }, h('b', {}), h('small', {}));
    this.bpm = h('input', { type: 'number', min: 40, max: 240, step: 1, 'aria-label': 'Tempo in BPM', onchange: () => this.setBpm(+this.bpm.value) });
    this.sig = select([3, 4, 5, 6, 7].map(n => [n, `${n}/4`]), p.beatsPerBar, v => this._guard(() => { this.project.beatsPerBar = +v; this.commit(); }), 'Time signature');
    this.keySel = select(NOTE_NAMES.map((n, i) => [i, n]), p.key.root, v => { this.project.key.root = +v; this.commit({ restart: false }); }, 'Key');
    this.scaleSel = select(Object.entries(SCALES).map(([id, [n]]) => [id, n]), p.key.scale, v => { this.project.key.scale = v; this.commit({ restart: false }); }, 'Scale');
    this.masterVol = h('input', {
      type: 'range', min: 0, max: 1.25, step: .01, 'aria-label': 'Master volume', title: 'Master volume', data: { bind: 'master' },
      oninput: () => { this.project.master.volume = +this.masterVol.value; this.mix(); },
      onchange: () => this.commit({ render: false, restart: false }),
    });

    const snaps = [[4, 'Bar'], [1, 'Beat'], [.5, '1/8'], [.25, '1/16'], [0, 'Off']];
    this.splitBtn = iconBtn('split', 'Split at playhead (S)', () => this.split());
    this.dupBtn = iconBtn('copy', 'Duplicate (Ctrl+D)', () => this.duplicate());
    this.delBtn = iconBtn('trash', 'Delete clip (Del)', () => this.deleteSelection());

    this.panelEl = h('div', { class: 'panel-body' });
    const tabs = { keys: ['synth', 'Instrument'], fx: ['fx', 'Effects'], editor: ['edit', 'Note editor'], perform: ['perform', 'Perform'], vocals: ['mic', 'Vocals'], mixer: ['mixer', 'Mixer'], automix: ['auto', 'AutoMix'], master: ['master', 'Mastering'], convert: ['convert', 'Convert'], lyrics: ['lyrics', 'Lyrics'] };
    this.tabBtns = Object.entries(tabs).map(([id, [ic, label]]) => h('button', {
      class: 'tab', data: { tab: id }, title: label,
      onclick: () => {
        if (this.tab === id && this.panelOpen) { this.panelOpen = false; this.renderPanel(); } else { this.asked = id; this.openTab(id); }
      },
    }, icon(ic, 17), h('span', {}, label)));
    this.soundsBtn = h('button', { class: 'tab sounds-tab', title: 'Sounds', onclick: () => this.toggleSounds() }, icon('sounds', 17), h('span', {}, 'Sounds'));

    this.mainEl = h('div', { class: 'main' }, h('div', { class: 'stage' }, this.timeline.el, h('div', { class: 'grip', title: 'Drag to resize', onpointerdown: e => this._resizePanel(e) }), this.panelEl));
    this.root.className = 'studio';
    this.root.replaceChildren(
      h('header', { class: 'topbar' },
        iconBtn('back', 'Back to projects', () => this.onExit()),
        h('div', { class: 'logo' }, mark(), 'Pulse Beat'), name, this.status, h('span', { class: 'grow' }),
        this.helpbar.button,
        h('button', { class: 'btn', title: 'Import', 'aria-label': 'Import', onclick: () => pickFiles(true, f => this.importFiles(f), MUSIC_FILES) }, icon('import', 16), h('span', {}, 'Import')),
        h('button', { class: 'btn primary', onclick: () => this.exportDialog() }, 'Export')),
      h('div', { class: 'toolbar' },
        h('div', { class: 'tb left' }, this.undoBtn, this.redoBtn, h('span', { class: 'sep' }), this.splitBtn, this.dupBtn, this.delBtn,
          h('label', { class: 'mini' }, 'Snap', select(snaps, this.snap, v => { this.snap = +v; }, 'Snap'))),
        h('div', { class: 'tb mid' },
          h('div', { class: 'pill' }, this.metroBtn, this.bpm, h('small', {}, 'BPM'), this.sig),
          h('div', { class: 'pill key' }, this.keySel, this.scaleSel),
          h('div', { class: 'pill transport' }, iconBtn('start', 'Stop and return to start (Home)', () => this.stop()), this.playBtn, this.recBtn, this.loopBtn),
          this.clock),
        h('div', { class: 'tb right' },
          iconBtn('minus', 'Zoom out (-)', () => this.timeline.zoom(1 / 1.35)), iconBtn('plus', 'Zoom in (+)', () => this.timeline.zoom(1.35)),
          this.masterVol, iconBtn('gear', 'Recording settings', () => this.recordingSettings()), iconBtn('help', 'Keyboard shortcuts', () => this.help()))),
      this.mainEl,
      h('nav', { class: 'tabs', 'aria-label': 'Panels' }, this.tabBtns, h('span', { class: 'grow' }), this.soundsBtn));
    this._renderSounds();
    this._transportChanged();
  }

  _guard(fn) {
    if (this.recording) { toast('Stop recording first.'); this._syncControls(); return; }
    fn();
  }

  setBpm(v) {
    this._guard(() => {
      this.project.bpm = Math.max(40, Math.min(240, Math.round(v) || this.project.bpm));
      this.commit();
    });
  }

  toggleLoop() {
    this._guard(() => {
      this.project.loop.on = !this.project.loop.on;
      this.commit();
    });
  }

  toggleMetronome() {
    this.engine.metronome = !this.engine.metronome;
    this._syncControls();
  }

  toggleSounds() {
    this.soundsOpen = !this.soundsOpen;
    if (this.soundsOpen && this.helpbar.open) this.helpbar.toggle(false);
    this._renderSounds();
    this.timeline.render();
  }

  _renderSounds() {
    this.sounds.stop();
    this.mainEl.querySelector('.sounds')?.remove();
    if (this.soundsOpen) this.mainEl.append(this.sounds.render());
    this.soundsBtn.classList.toggle('on', this.soundsOpen);
  }

  _resizePanel(e) {
    const from = this.panelEl.offsetHeight;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const y = e.clientY;
    const move = ev => this.root.style.setProperty('--panel', `${Math.max(140, Math.min(window.innerHeight - 260, from + y - ev.clientY))}px`);
    el.addEventListener('pointermove', move);
    el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', move), { once: true });
  }

  /** Button that gives a tool the whole window, or brings the tracks back. */
  sizeButton() {
    const { tab } = this;
    return h('button', { class: 'btn sm', onclick: () => { this.large[tab] = !this.large[tab]; this.renderPanel(); } }, this.large[tab] ? 'Show tracks' : 'Full view');
  }

  openTab(tab) {
    this.tab = tab;
    this.panelOpen = true;
    // On small screens the sounds list lies on top of the tool that was asked for.
    if (this.soundsOpen && window.innerWidth <= 1180) this.toggleSounds();
    this.renderPanel();
    this.tabBtns.find(b => b.dataset.tab === tab)?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  _syncControls() {
    const p = this.project;
    this.bpm.value = p.bpm;
    this.sig.value = p.beatsPerBar;
    this.keySel.value = p.key.root;
    this.scaleSel.value = p.key.scale;
    this.masterVol.value = p.master.volume;
    this.loopBtn.classList.toggle('on', p.loop.on);
    this.metroBtn.classList.toggle('on', this.engine.metronome);
    this.root.querySelector('.song-name').textContent = p.name;
  }

  _updateTools() {
    this.undoBtn.disabled = this.historyAt === 0;
    this.redoBtn.disabled = this.historyAt >= this.history.length - 1;
    this.dupBtn.disabled = this.delBtn.disabled = !this.sel.size;
    this.dupBtn.title = this.sel.size ? 'Duplicate (Ctrl+D)' : 'Select a clip to duplicate it';
    this.delBtn.title = this.sel.size ? 'Delete clip (Del)' : 'Select a clip to delete it';
  }

  render(panel = true) {
    this.timeline.render();
    this._syncControls();
    this._updateTools();
    if (panel) this.renderPanel();
  }

  renderPanel() {
    if (this.tab !== 'vocals' || !this.panelOpen) this.vocals.leave();
    if (this.tab !== 'perform' || !this.panelOpen) this.perform.stopListening();
    this.root.classList.toggle('panel-open', this.panelOpen);
    const full = this.panelOpen && this.large[this.tab] === true;
    if (this.root.classList.contains('panel-full') !== full) { this.root.classList.toggle('panel-full', full); if (!full) this.timeline.render(); }
    for (const b of this.tabBtns) b.classList.toggle('on', this.panelOpen && b.dataset.tab === this.tab);
    if (this.tab !== 'keys' || !this.panelOpen) this.instrument.releaseAll();
    if (!this.panelOpen) { this.panelEl.replaceChildren(); this.helpbar.toolChanged(); return; }
    const inner = this.panelEl.firstChild;
    const same = this.panelEl.dataset.tab === this.tab;
    queueMicrotask(() => this.helpbar.toolChanged());
    if (!same) queueMicrotask(() => { if (this.asked === this.tab) this.coach.toolOpened(this.tab); this.asked = null; });
    const scroll = same && inner ? [inner.scrollLeft, inner.scrollTop] : [0, 0];
    this.panelEl.dataset.tab = this.tab;
    const view = {
      keys: () => this.instrument.render(), fx: () => effectsPanel(this), editor: () => this.editor.render(),
      mixer: () => mixerPanel(this), master: () => this.mastering.render(), vocals: () => this.vocals.render(),
      convert: () => this.convert.render(), automix: () => this.automix.render(), perform: () => this.perform.render(), lyrics: () => lyricsPanel(this),
    }[this.tab]();
    this.panelEl.replaceChildren(view);
    [view.scrollLeft, view.scrollTop] = scroll;
  }

  help() {
    dialog({ title: 'Keyboard shortcuts', body: h('dl', { class: 'keys-list' }, SHORTCUTS.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])) });
  }

  // ── Input ──────────────────────────────────────────────────────────

  _bind() {
    const { signal } = this.abort;
    window.addEventListener('keydown', e => this._key(e), { signal });
    window.addEventListener('keyup', e => this.instrument.keyup(e), { signal });
    window.addEventListener('blur', () => this.instrument.releaseAll(), { signal });
    window.addEventListener('resize', () => this.timeline.render(), { signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.save(); }, { signal });
    window.addEventListener('beforeunload', e => { if (this.recording || this.dirty) { this.save(); e.preventDefault(); } }, { signal });
  }

  _key(e) {
    const el = document.activeElement;
    if (document.querySelector('dialog[open]')) return;
    if (el?.matches('textarea, select, input:not([type=range]):not([type=checkbox])')) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    const run = fn => { e.preventDefault(); fn(); };
    if (mod) {
      const fn = { z: () => e.shiftKey ? this.redo() : this.undo(), y: () => this.redo(), d: () => this.duplicate(), c: () => this.copy(), v: () => this.paste(), s: () => this.save() }[k];
      if (fn) run(fn);
      return;
    }
    if (k === ' ') {
      if (el?.matches('button:focus-visible')) return;
      run(() => { if (!e.repeat) this.togglePlay(); });
      return;
    }
    if (this.instrument.keydown(e)) { e.preventDefault(); return; }
    if (e.altKey) return;
    const fn = {
      r: () => this.record(), s: () => this.split(), l: () => this.toggleLoop(), m: () => this.toggleMetronome(), home: () => this.stop(),
      delete: () => this._delete(), backspace: () => this._delete(), '+': () => this.timeline.zoom(1.35), '=': () => this.timeline.zoom(1.35), '-': () => this.timeline.zoom(1 / 1.35),
    }[k];
    if (fn && !e.repeat) run(fn);
  }

  _delete() {
    if (this.tab === 'editor' && this.panelOpen && this.editor.deleteNotes()) return;
    this.deleteSelection();
  }

  // ── Per-frame display ──────────────────────────────────────────────

  _showPosition() {
    const { engine, project } = this;
    const beat = engine.position(engine.ctx.currentTime - engine.outputLatency);
    const secs = beat * 60 / project.bpm;
    const bar = Math.floor(beat / project.beatsPerBar + 1e-6) + 1;
    const inBar = Math.floor(beat + 1e-6) % project.beatsPerBar + 1;
    this.clock.firstChild.textContent = engine.countingIn ? 'Count-in' : `${String(Math.floor(secs / 60)).padStart(2, '0')}:${(Math.floor(secs % 60 * 10) / 10).toFixed(1).padStart(4, '0')}`;
    this.clock.lastChild.textContent = `${bar}.${inBar}`;
    this.timeline.setHead(beat, engine.playing);
    this.editor.setHead(beat);
    this.mastering.setHead(beat);
    return beat;
  }

  _frame() {
    if (this.abort.signal.aborted) return;
    requestAnimationFrame(() => this._frame());
    if (this.engine.playing) {
      this._watchLoad();
      const beat = this._showPosition();
      const rec = this.recording;
      if (rec && !rec.stopping && !this.engine.countingIn) {
        const skip = rec.mic ? Math.max(0, Math.floor((rec.time * this.engine.ctx.sampleRate - (rec.mic.firstFrame ?? 0)) / 128)) : 0;
        this.timeline.drawTake(rec.track, rec.start, beat - rec.start, rec.mic ? rec.mic.peaks.slice(skip) : []);
      }
    } else this.load = null;
    this._meters();
  }

  /** When effects need more time than there is, the audio clock falls behind the real one. */
  _watchLoad() {
    const now = performance.now(), { currentTime } = this.engine.ctx;
    this.load ??= { at: now + 700, audio: null };
    if (this.load.audio === null) { if (now >= this.load.at) this.load = { at: now, audio: currentTime }; return; }
    const secs = (now - this.load.at) / 1000;
    if (secs < 2) return;
    const speed = (currentTime - this.load.audio) / secs;
    this.load = { at: now, audio: currentTime };
    if (speed > .93) return;
    const heavy = 'Switch off some live effects. Voice Changer, Pitch Correction, De-Reverb and Multiband Compressor need the most. Or use Convert > Turn track into audio.';
    if (speed < .6 && !this.recording) {
      this.engine.stop();
      this._transportChanged();
      toast(`Playback stopped, because this computer cannot run everything in this song at once. ${heavy}`, 'error');
    } else if (!(now - this.warnedAt < 60000)) {
      this.warnedAt = now;
      toast(`Playback is dropping out${this.recording ? ' and this take may have gaps' : ''}. ${heavy}`, 'error');
    }
  }

  _meters() {
    const { graph } = this.engine;
    this._buf ??= new Float32Array(1024);
    this._levels ??= new Map();
    this._raw ??= new Map();
    const read = id => {
      const node = { L: graph.master.meterL, R: graph.master.meterR }[id] ?? graph.strip(id)?.meter;
      if (!node) return 0;
      node.getFloatTimeDomainData(this._buf);
      let p = 0;
      for (const v of this._buf) p = Math.max(p, Math.abs(v));
      this._raw.set(id, p);
      const level = Math.max(p, (this._levels.get(id) ?? 0) * .9);
      this._levels.set(id, level);
      return level;
    };
    const seen = new Map();
    for (const el of this.root.querySelectorAll('[data-meter]')) {
      const id = el.dataset.meter;
      if (!seen.has(id)) seen.set(id, read(id));
      const db = 20 * Math.log10(seen.get(id) + 1e-6);
      el.style.setProperty('--v', Math.max(0, Math.min(1, (db + 54) / 54)).toFixed(3));
      el.classList.toggle('hot', db > -.1);
    }
    const show = v => v > 1e-4 ? (20 * Math.log10(v)).toFixed(1) : '–';
    for (const [id, strip] of graph.strips) strip.peak = Math.max(strip.peak, this._raw.get(id) ?? 0);
    for (const el of this.panelEl.querySelectorAll('[data-peak]')) {
      const main = el.dataset.peak === 'master', v = main ? graph.peakHold ?? 0 : graph.strip(el.dataset.peak)?.peak ?? 0;
      const clipped = main ? graph.loudness?.clips > 0 : v > 1;
      el.textContent = clipped ? (main ? 'Clipping' : `+${show(v)}`) : show(v);
      el.classList.toggle('over', clipped);
    }
    if (this.tab === 'master' && this.panelOpen) {
      const out = { short: graph.loudness?.short > -70 ? `${graph.loudness.short.toFixed(1)} LUFS` : '–', peak: `${show(graph.peakHold ?? 0)} dB`, gr: `${(20 * Math.log10(Math.max(1e-4, graph.reduction))).toFixed(1)} dB` };
      for (const el of this.panelEl.querySelectorAll('[data-out]')) el.textContent = out[el.dataset.out];
    }
    if (this.tab === 'fx' && this.panelOpen) effectReadings(this);
  }

  async close() {
    if (this.recording) await this.stopRecording();
    this.coach.close();
    this.helpbar.stopAsking();
    this.abort.abort();
    this.sounds.stop();
    this.vocals.leave();
    this.mastering.stop();
    this.perform.reset();
    this.instrument.disconnect();
    this.task?.abort.abort();
    for (const m of this.monitors.values()) m.close();
    this.monitors.clear();
    await this.save();
    clearTimeout(this.saveTimer);
    this.engine.destroy();
    this.unlock?.();
  }
}
