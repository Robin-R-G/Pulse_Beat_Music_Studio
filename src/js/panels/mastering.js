// Mastering works on a draft. The song keeps its own settings until the user presses Apply.

import { h, slider, toast, pickFiles, check, card, meter, fmtDb, fmtPct } from '../ui.js';
import { MASTER_PRESETS, masterPreset, scaleMaster, masterChanges } from '../presets.js';
import { renderMix, projectEnd } from '../engine.js';
import { createTrack, audioClip } from '../storage.js';
import { startJob, Cancelled } from '../jobs.js';
import { BANDS, bandLevel, explain, matchReference } from '../dsp/loudness.js';

const ART = {
  none: ['M6 24h36', '#8d99a6'],
  universal: ['M24 5v34M10 12h28M10 12l-6 14h12zM38 12l-6 14h12z', '#b678ff'],
  fire: ['M24 4c3 9 13 12 11 24-1 9-7 14-12 14S11 37 12 28c0-6 5-8 5-14 4 2 5 5 5 8 3-5 4-11 2-18z', '#ff5f52'],
  clarity: ['M24 4l4 14 14 6-14 5-4 15-5-15-13-5 13-6z', '#4fa8ff'],
  tape: ['M4 12h40v24H4zM16 19a5 5 0 1 0 .1 0M32 19a5 5 0 1 0 .1 0M16 29h16', '#ff9a3d'],
  natural: ['M10 40C10 18 22 8 40 8c0 20-12 30-30 30M10 40c6-12 12-18 20-22', '#9fd65c'],
  spatial: ['M4 24h40M12 15l-9 9 9 9M36 15l9 9-9 9M24 12v24', '#19d3ae'],
  cinematic: ['M3 24c5-22 10-22 14 0s9 22 14 0 9-22 14 0', '#ffd04a'],
  punch: ['M6 20v8h8l10 8V12l-10 8zM31 17a10 10 0 0 1 0 14M36 11a18 18 0 0 1 0 26', '#f26fb0'],
};

function art(id) {
  const ns = 'http://www.w3.org/2000/svg', [d, color] = ART[id], svg = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.color = color;
  p.setAttribute('d', d);
  svg.append(p);
  return svg;
}

const round = (v, n = 1) => Number.isFinite(v) ? v.toFixed(n) : '–';
const channels = b => Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, c) => b.getChannelData(c).slice());

export class Mastering {
  constructor(studio) { this.s = studio; this.draft = null; this.match = true; this.measured = null; }

  /** What is being heard. The master volume always comes from the song, as it is not part of mastering. */
  get settings() { const { master } = this.s.project; return { ...(this.draft ?? master), volume: master.volume }; }
  get changes() { return this.draft ? masterChanges(this.s.project.master, this.draft) : []; }
  get visible() { return this.s.tab === 'master' && this.s.panelOpen; }

  /** Changes the draft and plays it. */
  edit(changes) {
    this.draft = { ...this.settings, ...changes };
    this.problem = null;
    this.hear();
    this._refresh();
    this._later();
  }
  hear() {
    const { s } = this, { graph } = s.engine, d = this.gap();
    graph.match = this.match && d != null ? { original: Math.min(0, d), master: Math.min(0, -d) } : { original: 0, master: 0 };
    s.engine.trial({ master: this.draft && this.settings });
  }
  /** Loudness added by mastering, from the last measurement. */
  gap() { const m = this.measured; return m && Number.isFinite(m.after.lufs) && Number.isFinite(m.before.lufs) ? m.after.lufs - m.before.lufs : null; }

  bypass(on) { this.s.engine.graph.bypass = on; this.hear(); this.s.renderPanel(); }

  apply() {
    const { s } = this;
    s.project.master = this.settings;
    this.draft = null;
    s.engine.graph.bypass = false;
    s.commit({ restart: false });
    this.hear();
    toast('Mastering applied. Your track mix is unchanged, and Undo removes it.', 'good');
  }
  cancel() { this.draft = null; this.hear(); this.s.renderPanel(); }
  /** Forget drafts and stop any trial, for example after an undo. */
  reset() { this.draft = null; this.s.engine.graph.bypass = false; this.hear(); }

  // ── Measuring ──────────────────────────────────────────────────────

  _key(master) { const { tracks, bpm } = this.s.project; return JSON.stringify([tracks, bpm, master]); }
  get fresh() { return this.measured?.key === this._key(this.settings); }

  /** The song before mastering. Kept until something in the mix changes. */
  async premix() {
    const { s } = this, key = this._key();
    if (this.mix?.key !== key) {
      const neutral = { ...s.project, master: { ...s.project.master, volume: 1 } }; // the volume is applied later, after the master chain
      this.mix = { key, buffer: await renderMix(neutral, s.engine.buffers, { bypassMaster: true }) };
    }
    return this.mix;
  }
  async _original(run, volume = this.s.project.master.volume) {
    const mix = await this.premix(), m = mix.numbers ??= await run('measure', { channels: channels(mix.buffer), sr: mix.buffer.sampleRate }), d = 20 * Math.log10(volume || 1e-6), up = v => v + d;
    return { ...m, lufs: up(m.lufs), max: up(m.max), peak: up(m.peak), bands: m.bands.map(up), curve: m.curve.map(up) };
  }
  /** Renders the mix through the given settings and measures the result. */
  async _result(run, master) {
    const { buffer } = await this.premix(), t = createTrack('audio', '', 0);
    t.volume = 1;
    t.clips = [audioClip('mix', 0, buffer.duration, '')];
    const after = await renderMix({ ...this.s.project, tracks: [t], master }, new Map([['mix', buffer]]), { seconds: buffer.duration });
    return run('measure', { channels: channels(after), sr: after.sampleRate });
  }
  async _measure(run) {
    const master = this.settings, key = this._key(master), before = await this._original(run);
    return { key, before, after: await this._result(run, master) };
  }

  measure() {
    return this.s.busy('Measuring loudness…', async run => {
      this.stop();
      this.measured = await this._measure(run);
      this.problem = null;
      this.hear();
      this.s.renderPanel();
    });
  }

  /** The song changed somewhere else while this view was open. */
  touched() { if (this.visible && !this.fresh) { this._refresh(); this._later(); } }

  /** Ends any measuring that runs in the background. */
  stop() { clearTimeout(this.timer); this.job?.cancel(); this.job = null; this.working = false; }

  /** Measures again in the background a moment after the last change, so that matching stays true. */
  _later() {
    this.stop();
    if (this.fresh || this.problem) return;
    this.timer = setTimeout(async () => {
      const { s } = this;
      // Rendering the whole mix takes real effort, so it never happens on its own during playback.
      if (!this.visible || s.recording || !projectEnd(s.project) || (s.engine.playing && this.mix?.key !== this._key())) return;
      if (s.task) { this._later(); return; }
      const job = this.job = { cancel() { this.off = true; this.stop?.(); } };
      const run = (type, payload) => {
        if (job.off) throw new Cancelled('Cancelled');
        const j = startJob(type, payload);
        job.stop = j.cancel;
        return j.promise;
      };
      this.working = true;
      this._refresh();
      try {
        const m = await this._measure(run);
        if (!job.off) this.measured = m;
      } catch (err) {
        if (!(err instanceof Cancelled)) { console.error(err); this.problem = err.message; }
      }
      if (this.job !== job) return; // newer settings are already being measured
      this.job = null;
      this.working = false;
      this.hear();
      if (this.visible) this._refresh(true);
    }, 700);
  }

  // ── Suggestions ────────────────────────────────────────────────────

  autoGain() {
    return this.s.busy('Measuring the mix…', async run => {
      const m = await this._original(run, 1);
      if (!Number.isFinite(m.lufs)) { toast('The mix is silent, so there is nothing to measure.'); return; }
      // The presets are tuned for a mix around -18 LUFS.
      const gain = Math.round(Math.max(-18, Math.min(18, -18 - m.lufs)) * 2) / 2;
      this.edit({ inGain: gain });
      this.s.renderPanel();
      toast(`Your mix measures ${round(m.lufs)} LUFS. Input gain set to ${fmtDb(gain)}.`);
    });
  }

  addReference() {
    pickFiles(false, ([file]) => this.s.attempt(async () => {
      const { id, buf, name } = await this.s.storeFile(file);
      this.s.project.reference = { audioId: id, name: name.slice(0, 60) };
      this.s.commit({ restart: false });
      await this.compareReference(buf);
    }));
  }

  compareReference(buf = this.s.engine.buffers.get(this.s.project.reference.audioId)) {
    return this.s.busy('Comparing with the reference…', async run => {
      if (!buf) throw new Error('the reference file could not be loaded. Remove it and choose it again');
      const ref = await run('measure', { channels: channels(buf), sr: buf.sampleRate });
      if (!Number.isFinite(ref.lufs)) throw new Error('that file is silent');
      const own = await this._original(run);
      if (!Number.isFinite(own.lufs)) throw new Error('your mix is silent, so there is nothing to compare');
      this.ref = { id: this.s.project.reference.audioId, key: this._key(), ref, own, tips: matchReference(own, ref) };
      this.s.renderPanel();
    });
  }

  /** Starts without compressor and tape, because both change the tone that was just compared. */
  get suggestion() {
    const { tips } = this.ref;
    return { ...this.settings, preset: 'custom', amount: 1, ratio: 1, tape: 0, low: tips.low, mid: tips.mid, high: tips.high, width: tips.width, inGain: 0, gain: Math.max(-6, Math.min(12, tips.gain)) };
  }

  /** Loads the suggestion as a draft, then corrects its loudness by measuring the real result. */
  useReference() {
    return this.s.busy('Trying the suggestions…', async run => {
      this.stop();
      const { ref } = this.ref, before = await this._original(run);
      const first = this.suggestion;
      let draft = first;
      const miss = m => { const t = matchReference(m, ref); return { t, off: ref.lufs - m.lufs, size: Math.abs(t.low) + Math.abs(t.mid) + Math.abs(t.high) + Math.abs(ref.lufs - m.lufs) }; };
      const near = (v, lo, hi, step) => Math.round(Math.max(lo, Math.min(hi, v)) / step) * step;
      // The limiter undoes part of every change, so the result is measured and corrected, by at most 2 dB of EQ:
      // chasing a very different reference any further would do more harm than good.
      const eq = (k, t) => near(draft[k] + t[k], first[k] - 2, first[k] + 2, .25);
      let after = await this._result(run, draft), left = miss(after);
      for (let i = 0; i < 4 && left.size > 1.5; i++) {
        const { t, off } = left;
        const next = { ...draft, low: eq('low', t), mid: eq('mid', t), high: eq('high', t), gain: near(draft.gain + off, -6, 12, .5) };
        const m = await this._result(run, next), better = miss(m);
        if (better.size >= left.size) break;
        [draft, after, left] = [next, m, better];
      }
      this.s.engine.graph.bypass = false;
      this.draft = draft;
      this.measured = { key: this._key(this.settings), before, after };
      this.hear();
      this.s.renderPanel();
      const { t, off } = left, far = Math.abs(off) > 1 || Math.max(Math.abs(t.low), Math.abs(t.mid), Math.abs(t.high)) > 1.5;
      toast(`Preview loaded. It measures ${round(after.lufs)} LUFS, the reference ${round(ref.lufs)} LUFS.${far ? ' The rest is a difference in the mix itself, which mastering should not force.' : ''}`, 'good');
    });
  }

  async hearReference() {
    const { s } = this, buf = s.engine.buffers.get(s.project.reference?.audioId);
    if (!buf) { toast('The reference file could not be loaded. Remove it and choose it again.', 'error'); return; }
    if (s.engine.stopCompare) { s.engine.stopCompare(); return; }
    const gain = this.ref && Number.isFinite(this.ref.own.lufs) ? Math.min(0, this.ref.own.lufs - this.ref.ref.lufs) : 0;
    await s.engine.compare([buf], { gains: [gain], onEnd: () => s.renderPanel() });
    s._transportChanged();
    s.renderPanel();
  }

  // ── View ───────────────────────────────────────────────────────────

  render() {
    const { s } = this, m = this.settings, { graph } = s.engine;
    const ctl = (label, min, max, step, key, def, fmt, keep) => slider({
      label, min, max, step, value: m[key], def, fmt, oninput: v => this.edit({ [key]: v, ...(!keep && { preset: 'custom' }) }),
    });
    const side = (label, on) => h('button', { class: graph.bypass === on ? 'on' : '', 'aria-pressed': String(graph.bypass === on), onclick: () => this.bypass(on) }, label);
    this.bar = h('div', { class: 'panel-bar' });
    this.status = h('span', { class: 'hint', role: 'status' });
    this.findings = h('div', { class: 'findings' });
    let from = null;
    const intensity = slider({
      label: 'Intensity', min: .1, max: 1.5, step: .05, value: m.amount, def: 1, fmt: fmtPct,
      oninput: v => { from ??= this.settings; this.edit(MASTER_PRESETS[from.preset] ? masterPreset(from.preset, v, this.settings) : scaleMaster(from, v)); },
      onchange: () => s.renderPanel(),
    });
    intensity.querySelector('input').disabled = m.preset === 'none';
    const view = h('div', { class: 'fx mastering' }, this.bar,
      h('div', { class: 'panel-bar slim' },
        h('div', { class: 'segmented', role: 'group', 'aria-label': 'Compare' }, side('Original', true), side('Mastered', false)),
        check('Match loudness', this.match, v => { this.match = v; this.hear(); this._refresh(); this._later(); }), this.status),
      h('div', { class: 'presets' }, [['none', ['None', 'No mastering']], ...Object.entries(MASTER_PRESETS)].map(([id, [name, about]]) =>
        h('button', {
          class: `preset${m.preset === id ? ' on' : ''}`, 'aria-pressed': String(m.preset === id),
          onclick: () => { graph.bypass = false; this.edit(masterPreset(id, id === 'none' ? 1 : this.settings.amount, this.settings)); s.renderPanel(); },
        }, art(id), name, h('small', {}, about)))),
      h('div', { class: 'zones' },
        h('div', { class: 'cards' },
          card('Level in', m.inGain !== 0, ctl('Input gain', -18, 18, .5, 'inGain', 0, fmtDb, true),
            h('button', { class: 'btn sm', onclick: () => this.autoGain() }, 'Set automatically'), intensity,
            h('p', { class: 'hint' }, m.preset === 'none' ? 'Pick a starting point to use intensity.' : 'Turns EQ, compressor, tape, width and loudness gain up or down together.')),
          card('Three-band EQ', m.low || m.mid || m.high, ctl('Low', -9, 9, .25, 'low', 0, fmtDb), ctl('Mid', -9, 9, .25, 'mid', 0, fmtDb), ctl('High', -9, 9, .25, 'high', 0, fmtDb)),
          card('Limiter', m.limiter, check('Enabled', m.limiter, v => { this.edit({ limiter: v }); s.renderPanel(); }),
            ctl('Loudness gain', -6, 18, .5, 'gain', 0, fmtDb), ctl('Output ceiling', -6, 0, .1, 'ceiling', -1, fmtDb, true),
            h('p', { class: 'hint' }, 'Holds sample peaks. True peaks, between samples, can land slightly higher.')),
          card('Colour and width', m.tape > 0 || m.width !== 1, ctl('Tape', 0, 1, .01, 'tape', 0, fmtPct), ctl('Stereo width', 0, 2, .05, 'width', 1, fmtPct)),
          card('Three-band compressor', m.ratio > 1, ctl('Ratio', 1, 6, .1, 'ratio', 1, v => v <= 1 ? 'Off' : `${v.toFixed(1)}:1`), ctl('Low threshold', -45, 0, 1, 'tlow', -20, fmtDb), ctl('Mid threshold', -45, 0, 1, 'tmid', -20, fmtDb), ctl('High threshold', -45, 0, 1, 'thigh', -20, fmtDb)),
          card('Live levels', false, meter('L'), meter('R'),
            [['Loudness now', 'short'], ['Highest peak', 'peak'], ['Limiting', 'gr']].map(([label, id]) => h('p', { class: 'readout' }, label, h('b', { data: { out: id } }, '–'))))),
        this.findings));
    this._refresh(true);
    this._later();
    return view;
  }

  /** Updates what depends on the settings without touching the controls, which may be in use. */
  _refresh(all = false) {
    if (!this.bar) return;
    const { s } = this, n = this.changes.length, state = `${n > 0}${s.large.master}`;
    if (this.bar.dataset.state !== state) {
      this.bar.dataset.state = state;
      this.bar.replaceChildren(h('strong', {}, 'Mastering'),
        ...(n ? [h('button', { class: 'btn sm primary', onclick: () => this.apply() }, 'Apply'), h('button', { class: 'btn sm', onclick: () => this.cancel() }, 'Discard')] : []),
        h('span', { class: 'hint' }, n ? 'You are hearing a preview. The song is not changed until you apply it.' : 'Pick a starting point and press play. Nothing changes until you apply it.'), h('span', { class: 'grow' }),
        s.sizeButton());
    }
    const m = this.measured, { fresh } = this;
    this.status.textContent = !projectEnd(s.project) ? 'Add music first. There is nothing to measure yet.'
      : this.problem ? `Measuring failed: ${this.problem}. Press Measure to try again.`
        : !this.match ? 'Not matched. Louder often sounds better, so compare with care.'
          : fresh && this.gap() == null ? 'The song is silent.'
            : fresh ? `Matched by measurement: both versions average ${round(Math.min(m.before.lufs, m.after.lufs))} LUFS over the whole song.`
              : this.working ? 'Measuring your latest settings…'
                : s.engine.playing && this.mix?.key !== this._key() ? 'Not matched yet. Stop playback or press Measure.' : 'Not matched to your latest settings yet.';
    if (all) { this.findings.replaceChildren(this.proposed = this._changes(), this._levels(), this._balance(), this._reference()); return; }
    const was = this.proposed;
    was.replaceWith(this.proposed = this._changes());
    if (this.stale) this.stale.hidden = !m || fresh;
  }

  /** Settings that would change, each as "before → after". */
  _diff(rows) {
    return h('ul', { class: 'diff' }, rows.map(([label, a, b]) => h('li', {}, h('span', {}, label), h('span', {}, a, h('i', { 'aria-label': 'changes to' }, ' → '), h('b', {}, b)))));
  }

  _changes() {
    const { changes } = this;
    return card('Proposed changes', changes.length > 0, changes.length
      ? this._diff(changes)
      : h('p', { class: 'hint' }, 'None. You hear the song as it is saved. Changes you try are listed here before you apply them.'));
  }

  _levels() {
    const { s } = this, m = this.measured, el = card('Loudness and peaks', !!m);
    const button = h('div', {}, h('button', { class: 'btn sm', disabled: !projectEnd(s.project), onclick: () => this.measure() }, m ? 'Measure again' : 'Measure'));
    this.stale = h('p', { class: 'hint', hidden: !m || this.fresh }, 'Settings or tracks changed since this was measured.');
    this.head = null;
    if (!m) { el.append(h('p', { class: 'hint' }, 'Measures the whole song before and after mastering.'), button); return el; }
    const before = explain(m.before), after = explain(m.after);
    if (Number.isFinite(m.before.lufs)) el.append(this._curve(m));
    el.append(h('div', { class: 'scroll-x' }, h('table', { class: 'numbers' },
      h('thead', {}, h('tr', {}, h('td', {}), h('th', { scope: 'col' }, 'Original'), h('th', { scope: 'col' }, 'Mastered'), h('th', { scope: 'col', class: 'why' }, 'What the mastered value means'))),
      h('tbody', {}, after.map(([label, v, why]) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', {}, before.find(r => r[0] === label)?.[1] ?? '–'), h('td', {}, v), h('td', { class: 'why' }, why)))))),
    h('p', { class: 'hint' }, 'Measured from a full render of this song at 44.1 kHz. These are readings, not a check against any streaming service.'), this.stale, button);
    return el;
  }

  /** Loudness over time. The slider on top of it is the playhead. */
  _curve({ before, after }) {
    const { s } = this, W = 640, H = 130, LO = -42, end = before.seconds, spb = 60 / s.project.bpm;
    const cv = h('canvas', { width: W, height: H, 'aria-hidden': 'true' }), g = cv.getContext('2d'), y = v => 4 + Math.min(1, v / LO) * (H - 8);
    g.font = '11px sans-serif';
    for (const v of [-10, -20, -30]) { g.fillStyle = '#2b333e'; g.fillRect(0, y(v), W, 1); g.fillStyle = '#98a3b1'; g.fillText(`${v} LUFS`, 5, y(v) - 4); }
    for (const [m, color] of [[before, '#98a3b1'], [after, '#19d3ae']]) {
      const n = m.curve.length, span = Math.max(0, m.seconds - 3), x = i => (n > 1 ? i / (n - 1) * span + Math.min(3, m.seconds) / 2 : 0) / end * W;
      g.beginPath();
      m.curve.forEach((v, i) => g.lineTo(x(i), y(v)));
      if (n === 1) g.lineTo(W, y(m.curve[0]));
      g.strokeStyle = color; g.lineWidth = 2.5; g.stroke();
    }
    this.head = h('input', { type: 'range', min: 0, max: end, step: .1, 'aria-label': 'Position in the song, in seconds', title: 'Click to move the playhead', oninput: () => s.seek(+this.head.value / spb) });
    this.head.value = s.engine.position() * spb;
    return h('figure', { class: 'balance' }, h('div', { class: 'song-curve' }, cv, this.head),
      h('figcaption', {}, h('span', { class: 'key was' }, 'Original'), h('span', { class: 'key own' }, 'Mastered'), h('span', {}, 'Loudness over the song. Click to jump.')));
  }
  setHead(beat) { if (this.head?.isConnected) this.head.value = beat * 60 / this.s.project.bpm; }

  _balance() {
    const m = this.measured, cmp = this.ref?.id === this.s.project.reference?.audioId ? this.ref : null, el = card('Tonal balance', !!m);
    if (!m || !Number.isFinite(m.before.lufs)) { el.append(h('p', { class: 'hint' }, 'Shows how low, middle and high sounds relate, once the song is measured.')); return el; }
    const lines = [['Original', m.before.bands, 'was'], ...(cmp ? [[this.s.project.reference.name.slice(0, 28), cmp.ref.bands, 'ref']] : []), ['Mastered', m.after.bands, 'own']];
    const shift = (lo, hi) => bandLevel(m.after.bands, lo, hi) - bandLevel(m.before.bands, lo, hi), all = shift(40, 14000);
    const moved = [['lows', 40, 130], ['mids', 400, 2500], ['highs', 6000, 14000]].map(([n, lo, hi]) => `${n} ${fmtDb(shift(lo, hi) - all)}`).join(', ');
    el.append(balanceChart(lines), h('p', {}, `Measured shift from original to mastered: ${moved}. Overall loudness is left out, so this shows tone only.`));
    return el;
  }

  _reference() {
    const { s } = this, r = s.project.reference, el = card('Reference track', !!r);
    if (!r) {
      el.append(h('p', { class: 'hint' }, 'Add a finished song you like the sound of. Its loudness and tonal balance are compared with your mix. The file stays on this computer.'),
        h('div', {}, h('button', { class: 'btn sm', onclick: () => this.addReference() }, 'Choose a song')));
      return el;
    }
    const cmp = this.ref?.id === r.audioId ? this.ref : null, playing = !!s.engine.stopCompare;
    el.append(h('p', { class: 'ref-name' }, r.name), h('div', { class: 'row-btns' },
      h('button', { class: 'btn sm', onclick: () => this.hearReference() }, playing ? 'Stop' : 'Listen'),
      h('button', { class: 'btn sm', onclick: () => this.compareReference() }, cmp ? 'Compare again' : 'Compare with my mix'),
      h('button', { class: 'btn sm', onclick: () => { s.project.reference = null; this.ref = null; s.commit({ restart: false }); } }, 'Remove')));
    if (!cmp) return el;
    if (cmp.key !== this._key()) el.append(h('p', { class: 'hint' }, 'Your tracks changed since this comparison. Compare again for current suggestions.'));
    el.append(h('p', {}, `The reference measures ${round(cmp.ref.lufs)} LUFS and ${fmtPct(cmp.ref.width)} width. Your mix measures ${round(cmp.own.lufs)} LUFS and ${fmtPct(cmp.own.width)} width.`));
    const tips = masterChanges(this.settings, this.suggestion).filter(([label]) => label !== 'Starting point' && label !== 'Intensity');
    if (!tips.length) { el.append(h('p', { class: 'hint' }, 'Your current settings already follow the suggestions.')); return el; }
    el.append(this._diff(tips),
      h('p', { class: 'hint' }, 'These move tone and level towards the reference. They cannot copy its sound. When you preview them, EQ and loudness gain are corrected by measuring the result, so the final values can differ.'),
      h('div', {}, h('button', { class: 'btn sm', onclick: () => this.useReference() }, 'Preview these settings')));
    return el;
  }
}

const LINE = { was: ['#98a3b1', []], own: ['#19d3ae', []], ref: ['#ffc24b', [7, 5]] };

/** Third-octave curves with their overall level removed, so only the balance shows. */
function balanceChart(lines) {
  const W = 640, H = 190, cv = h('canvas', { width: W, height: H, role: 'img', 'aria-label': `Tonal balance from low to high: ${lines.map(l => l[0]).join(', ')}` }), g = cv.getContext('2d');
  const level = b => { const m = b.slice(2, 25).reduce((x, y) => x + y, 0) / 23; return b.map(v => v - m); };
  const curves = lines.map(([, b, kind]) => [level(b), kind]), every = curves.flatMap(c => c[0]), hi = Math.max(...every, 6) + 3, lo = Math.max(hi - 50, Math.min(...every) - 3);
  const x = i => 8 + i / (BANDS.length - 1) * (W - 16), y = v => 6 + (hi - Math.max(lo, v)) / (hi - lo) * (H - 30);
  g.font = '12px sans-serif';
  for (const f of [63, 250, 1000, 4000, 16000]) {
    const i = Math.log2(f / BANDS[0]) * 3;
    g.fillStyle = '#2b333e'; g.fillRect(x(i), 0, 1, H - 18);
    g.fillStyle = '#98a3b1'; g.textAlign = i > 25 ? 'right' : 'center'; g.fillText(f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`, x(i), H - 4);
  }
  for (const [v, kind] of curves) {
    const [color, dash] = LINE[kind];
    g.beginPath();
    v.forEach((q, i) => g.lineTo(x(i), y(q)));
    g.strokeStyle = color; g.setLineDash(dash); g.lineWidth = 2.5; g.stroke();
  }
  return h('figure', { class: 'balance' }, cv, h('figcaption', {}, lines.map(([name, , kind]) => h('span', { class: `key ${kind}` }, name))));
}
