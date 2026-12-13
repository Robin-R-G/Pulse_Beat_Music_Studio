// Arrangement view: ruler, track headers, lanes and clips share one scroller, so nothing needs syncing.

import { h, icon, drag, dialog, knob, fmtPct, fmtPan } from './ui.js';
import { clipBeats, projectEnd } from './engine.js';
import { fxLabel } from './presets.js';
import { DRUM_LANES } from './instruments.js';

const PEAK_RATE = 200; // waveform peaks per second
const CLIP_H = 48;
const peakCache = new WeakMap();

export function getPeaks(buffer) {
  if (peakCache.has(buffer)) return peakCache.get(buffer);
  const step = buffer.sampleRate / PEAK_RATE;
  const out = new Float32Array(Math.ceil(buffer.length / step));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < out.length; i++) {
      const end = Math.min(d.length, Math.floor((i + 1) * step));
      for (let j = Math.floor(i * step); j < end; j++) {
        const a = Math.abs(d[j]);
        if (a > out[i]) out[i] = a;
      }
    }
  }
  peakCache.set(buffer, out);
  return out;
}

/** Draws `peaks[from..to)` across a canvas. `level(0..1)` scales each column. */
export function drawPeaks(canvas, peaks, from, to, color, level = () => 1) {
  const g = canvas.getContext('2d'), { width: w, height } = canvas;
  g.fillStyle = color;
  for (let x = 0; x < w; x++) {
    const a = Math.floor(from + x / w * (to - from));
    const b = Math.max(a + 1, Math.floor(from + (x + 1) / w * (to - from)));
    let p = 0;
    for (let i = a; i < b; i++) if (peaks[i] > p) p = peaks[i];
    const y = Math.max(.5, Math.min(1, p * level(x / w)) * height / 2);
    g.fillRect(x, height / 2 - y, 1, y * 2);
  }
}

export class Timeline {
  constructor(studio) {
    this.s = studio;
    this.ppb = 28;
    this.headerW = 0;
    this.ruler = h('div', { class: 'ruler', onpointerdown: e => this._rulerDown(e), title: 'Click to move the playhead. Drag along the top edge to set a loop.' });
    this.loopEl = h('div', { class: 'loop-region' });
    this.headMark = h('div', { class: 'head-mark' });
    this.playhead = h('div', { class: 'playhead' });
    this.rows = h('div', { class: 'rows' });
    this.corner = h('div', { class: 'corner' },
      h('button', { class: 'btn sm', onclick: () => studio.addTrackDialog() }, icon('plus', 15), 'Add track'));
    this.inner = h('div', { class: 'tl-inner' }, h('div', { class: 'ruler-row' }, this.corner, this.ruler), this.rows, this.playhead);
    this.el = h('div', {
      class: 'timeline',
      ondragover: e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; },
      ondrop: e => this._drop(e),
    }, this.inner);
    this.el.addEventListener('wheel', e => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      this.zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX);
    }, { passive: false });
  }

  beatAt(clientX) { return (clientX - this.ruler.getBoundingClientRect().left) / this.ppb; }

  snap(beat) {
    const g = this.s.snap;
    return Math.max(0, g ? Math.round(beat / g) * g : beat);
  }

  zoom(factor, clientX) {
    const box = this.el.getBoundingClientRect();
    const x = clientX ?? box.left + (this.headerW + this.el.clientWidth) / 2;
    const beat = this.beatAt(x);
    this.ppb = Math.min(240, Math.max(4, this.ppb * factor));
    this.render();
    this.el.scrollLeft += (beat - this.beatAt(x)) * this.ppb;
  }

  render() {
    const { project } = this.s;
    const bpb = project.beatsPerBar;
    const bars = Math.max(32, Math.ceil(Math.max(projectEnd(project), this.s.engine.beat) / bpb) + 16);
    this.inner.style.setProperty('--lane', `${bars * bpb * this.ppb}px`);
    this.inner.style.setProperty('--bar', `${bpb * this.ppb}px`);
    this.inner.style.setProperty('--beat', `${(this.ppb >= 14 ? 1 : bpb) * this.ppb}px`);

    const every = [1, 2, 4, 8, 16, 32].find(n => n * bpb * this.ppb >= 46) ?? 64;
    const marks = [];
    for (let b = 0; b < bars; b += every) marks.push(h('span', { style: `left:${b * bpb * this.ppb}px` }, String(b + 1)));
    this.ruler.replaceChildren(this.loopEl, ...marks, this.headMark);
    this.renderLoop();

    this.rows.replaceChildren(...project.tracks.map(t => this._row(t)));
    if (!project.tracks.length) {
      this.rows.append(h('div', { class: 'start-hint' },
        h('h2', {}, 'Start your song'),
        h('div', {}, [['mic', 'Record voice or guitar', 'audio'], ['drums', 'Make a beat', 'drums'], ['synth', 'Play an instrument', 'synth'], ['sampler', 'Play the sampler', 'sampler']]
          .map(([ic, label, type]) => h('button', { class: 'start-card', onclick: () => this.s.startWith(type) }, icon(ic, 26), label)))));
    }
    this.headerW = this.corner.offsetWidth;
    this.updateSelection();
    this.setHead(this.s.engine.position());
  }

  renderLoop() {
    const { loop } = this.s.project;
    this.loopEl.classList.toggle('on', loop.on);
    this.loopEl.style.left = `${loop.start * this.ppb}px`;
    this.loopEl.style.width = `${(loop.end - loop.start) * this.ppb}px`;
  }

  _row(track) {
    const lane = h('div', {
      class: 'lane',
      onpointerdown: e => { if (e.target === lane) this.s.select([], track.id); },
      ondblclick: e => {
        if (e.target !== lane || track.type === 'audio') return;
        const bar = this.s.project.beatsPerBar;
        this.s.addNoteClip(track, Math.floor(this.beatAt(e.clientX) / bar) * bar);
      },
    }, track.clips.map(c => this._clip(track, c)));
    if (!track.clips.length) {
      lane.append(h('div', { class: 'lane-hint' }, track.type === 'audio'
        ? 'Press record, or drop an audio file here'
        : 'Double-click to create a pattern, or press record and play'));
    }
    return h('div', { class: 'row', data: { track: track.id }, style: `--c:${track.color}` }, this._header(track), lane);
  }

  _header(track) {
    const s = this.s;
    const save = () => s.commit({ render: false, restart: false });
    const toggle = (key, letter, title) => h('button', {
      class: `ms ${key}${track[key] ? ' on' : ''}`, title, 'aria-label': `${title} ${track.name}`, 'aria-pressed': String(track[key]),
      onclick: () => { track[key] = !track[key]; s.commit({ restart: false }); },
    }, letter);
    const name = h('input', {
      type: 'text', class: 'track-name', value: track.name, maxLength: 40, 'aria-label': 'Track name', spellcheck: false,
      onchange: () => { track.name = name.value.trim() || track.name; s.commit({ restart: false }); },
      onkeydown: e => { if (e.key === 'Enter') name.blur(); },
    });
    const vol = h('input', {
      type: 'range', min: 0, max: 1.25, step: .01, 'aria-label': `${track.name} volume`, title: 'Volume', data: { bind: track.id },
      oninput: () => { track.volume = +vol.value; vol.title = `Volume ${fmtPct(track.volume)}`; s.mix(); },
      onchange: save,
    });
    vol.value = track.volume;
    const { chain } = track.fx, on = chain.some(f => f.on);
    return h('div', { class: 'head', onpointerdown: () => { if (s.trackId !== track.id) s.select([], track.id); } },
      h('div', { class: 'head-ms' }, toggle('muted', 'M', 'Mute'), toggle('soloed', 'S', 'Solo')),
      h('div', { class: 'head-main' },
        h('div', { class: 'head-top' },
          h('span', { class: 'track-icon' }, icon(track.type === 'audio' ? 'mic' : track.type, 16)), name,
          h('button', {
            class: 'icon-btn small', title: 'Delete track', 'aria-label': `Delete ${track.name}`,
            onclick: () => dialog({
              title: 'Delete track?', body: h('p', {}, `"${track.name}" and its clips will be removed. Undo brings them back.`),
              confirm: 'Delete', danger: true, onConfirm: () => s.deleteTrack(track.id),
            }),
          }, icon('close', 14))),
        h('button', { class: `fx-badge${on ? ' on' : ''}`, title: 'Open effects', 'aria-label': `Effects on ${track.name}: ${chain.length ? fxLabel(track.fx) : 'none'}`, onclick: () => { s.select([], track.id); s.openTab('fx'); } },
          h('b', {}, 'Fx'), chain.length ? fxLabel(track.fx) : 'Add'),
        h('div', { class: 'head-vol' }, vol, h('div', { class: 'meter', data: { meter: track.id } }, h('i')))),
      knob({ label: 'Pan', value: track.pan, fmt: fmtPan, oninput: v => { track.pan = v; s.mix(); }, onchange: save }));
  }

  _clip(track, c) {
    const s = this.s;
    const width = clipBeats(c, s.project.bpm) * this.ppb;
    const canvas = h('canvas');
    const el = h('div', {
      class: `clip ${c.type}`, data: { clip: c.id },
      style: `left:${c.start * this.ppb}px;width:${Math.max(3, width)}px`,
      onpointerdown: e => this._clipDown(e, track, c, el),
      ondblclick: () => { if (c.type === 'notes') s.openTab('editor'); },
    },
    h('div', { class: 'clip-name' }, c.name), canvas,
    h('div', { class: 'trim l', onpointerdown: e => this._trim(e, track, c, el, 'l') }),
    h('div', { class: 'trim r', onpointerdown: e => this._trim(e, track, c, el, 'r') }));
    if (c.type === 'audio') {
      for (const side of ['fadeIn', 'fadeOut']) {
        el.append(h('div', { class: `fade ${side}`, title: side === 'fadeIn' ? 'Drag to fade in' : 'Drag to fade out', onpointerdown: e => this._fade(e, track, c, el, side) }));
      }
      this._placeFades(c, el);
    }
    this._draw(canvas, track, c, width);
    return el;
  }

  _placeFades(c, el) {
    const pxs = this.ppb * this.s.project.bpm / 60;
    el.querySelector('.fadeIn').style.left = `${c.fadeIn * pxs}px`;
    el.querySelector('.fadeOut').style.right = `${c.fadeOut * pxs}px`;
  }

  _draw(canvas, track, c, width) {
    canvas.width = Math.max(1, Math.min(6000, Math.ceil(width)));
    canvas.height = CLIP_H;
    const w = canvas.width, g = canvas.getContext('2d');
    if (c.type === 'audio') {
      const buf = this.s.engine.buffers.get(c.audioId);
      if (!buf) {
        g.fillStyle = '#fff';
        g.fillText('Audio missing', 6, CLIP_H / 2);
        return;
      }
      const gain = 10 ** (c.gain / 20);
      drawPeaks(canvas, getPeaks(buf), c.offset * PEAK_RATE, (c.offset + c.dur) * PEAK_RATE, track.color,
        x => gain * Math.min(1, c.fadeIn ? x * c.dur / c.fadeIn : 1, c.fadeOut ? (1 - x) * c.dur / c.fadeOut : 1));
      return;
    }
    const visible = c.notes.filter(n => n.t >= c.offset - 1e-6 && n.t < c.offset + c.len);
    if (!visible.length) return;
    const lanes = { drums: DRUM_LANES.length, sampler: 16 }[track.type];
    const lo = lanes ? 0 : Math.min(...visible.map(n => n.p)) - 2;
    const hi = lanes ? lanes - 1 : Math.max(...visible.map(n => n.p)) + 2;
    const rowH = CLIP_H / (hi - lo + 1);
    g.fillStyle = track.color;
    for (const n of visible) {
      const len = Math.min(n.d, c.offset + c.len - n.t);
      g.globalAlpha = .45 + n.v * .55;
      g.fillRect((n.t - c.offset) / c.len * w, (lanes ? n.p : hi - n.p) * rowH, Math.max(2, len / c.len * w - 1), Math.max(2, rowH - 1));
    }
  }

  updateSelection() {
    for (const el of this.rows.querySelectorAll('.clip')) el.classList.toggle('sel', this.s.sel.has(el.dataset.clip));
    for (const el of this.rows.querySelectorAll('.row')) el.classList.toggle('sel', el.dataset.track === this.s.trackId);
  }

  _clipDown(e, track, c, el) {
    if (e.button !== 0) return;
    const s = this.s;
    if (e.shiftKey) {
      const next = new Set(s.sel);
      next.has(c.id) ? next.delete(c.id) : next.add(c.id);
      s.select([...next], track.id);
      return;
    }
    if (!s.sel.has(c.id)) s.select([c.id], track.id);
    if (s.recording) return;
    const items = s.selectedClips().map(({ clip }) => ({ clip, start: clip.start, el: this.rows.querySelector(`[data-clip="${clip.id}"]`) }));
    const min = -Math.min(...items.map(i => i.start));
    const orig = c.start;
    let target = track;
    drag(e, (dx, dy, ev) => {
      const delta = Math.max(min, this.snap(orig + dx / this.ppb) - orig);
      for (const i of items) {
        i.clip.start = i.start + delta;
        i.el.style.left = `${i.clip.start * this.ppb}px`;
      }
      if (items.length > 1) return;
      const row = document.elementsFromPoint(ev.clientX, ev.clientY).find(n => n.classList.contains('row'));
      const over = s.project.tracks.find(t => t.id === row?.dataset.track);
      if (over?.type === track.type) target = over;
      const top = id => this.rows.querySelector(`[data-track="${id}"]`).offsetTop;
      el.style.transform = `translateY(${top(target.id) - top(track.id)}px)`;
    }, moved => {
      if (!moved) return;
      if (target !== track) {
        track.clips = track.clips.filter(x => x !== c);
        target.clips.push(c);
        s.trackId = target.id;
      }
      s.commit();
    });
  }

  _trim(e, track, c, el, side) {
    e.stopPropagation();
    const s = this.s, spb = 60 / s.project.bpm, audio = c.type === 'audio';
    s.select([c.id], track.id);
    if (s.recording) return;
    const { start } = c, len = clipBeats(c, s.project.bpm), min = .0625;
    const unit = audio ? spb : 1; // clip-internal units per beat
    const off = c.offset / unit;
    const source = audio ? (s.engine.buffers.get(c.audioId)?.duration ?? c.offset + c.dur) / unit : Infinity;
    drag(e, dx => {
      let newLen;
      if (side === 'l') {
        const pos = Math.min(start + len - min, Math.max(start - off, 0, this.snap(start + dx / this.ppb)));
        c.start = pos;
        c.offset = Math.max(0, (off + pos - start) * unit);
        newLen = len - (pos - start);
      } else {
        newLen = Math.min(source - off, Math.max(min, this.snap(start + len + dx / this.ppb) - start));
      }
      if (audio) {
        c.dur = newLen * spb;
        c.fadeIn = Math.min(c.fadeIn, c.dur);
        c.fadeOut = Math.min(c.fadeOut, c.dur - c.fadeIn);
        this._placeFades(c, el);
      } else c.len = newLen;
      el.style.left = `${c.start * this.ppb}px`;
      el.style.width = `${newLen * this.ppb}px`;
      this._draw(el.querySelector('canvas'), track, c, newLen * this.ppb);
    }, moved => { if (moved) s.commit(); });
  }

  _fade(e, track, c, el, side) {
    e.stopPropagation();
    const s = this.s, from = c[side], other = c[side === 'fadeIn' ? 'fadeOut' : 'fadeIn'];
    const pxs = this.ppb * s.project.bpm / 60;
    s.select([c.id], track.id);
    if (s.recording) return;
    drag(e, dx => {
      c[side] = Math.max(0, Math.min(c.dur - other, from + (side === 'fadeIn' ? dx : -dx) / pxs));
      this._placeFades(c, el);
      this._draw(el.querySelector('canvas'), track, c, c.dur * pxs);
    }, moved => { if (moved) s.commit(); });
  }

  _rulerDown(e) {
    const s = this.s;
    if (s.recording) return;
    const from = this.beatAt(e.clientX);
    const loopZone = e.clientY - this.ruler.getBoundingClientRect().top < 12;
    if (!loopZone) {
      s.seek(this.snap(from));
      drag(e, (dx, dy, ev) => s.seek(this.snap(this.beatAt(ev.clientX))));
      return;
    }
    const { loop } = s.project, grid = s.snap || .25;
    drag(e, (dx, dy, ev) => {
      const a = Math.round(from / grid) * grid, b = Math.round(this.beatAt(ev.clientX) / grid) * grid;
      loop.start = Math.max(0, Math.min(a, b));
      loop.end = Math.max(loop.start + grid, a, b);
      loop.on = true;
      this.renderLoop();
    }, moved => {
      if (moved) s.commit();
      else s.seek(this.snap(from));
    });
  }

  _drop(e) {
    e.preventDefault();
    const track = this.s.project.tracks.find(t => t.id === e.target.closest('.row')?.dataset.track);
    const beat = this.snap(this.beatAt(e.clientX));
    const loop = e.dataTransfer.getData('application/x-pulsar-loop');
    if (loop) { this.s.addLoop(loop, track, beat); return; }
    if (e.dataTransfer.files.length) this.s.importFiles([...e.dataTransfer.files], track, beat);
  }

  setHead(beat, follow = false) {
    const x = beat * this.ppb;
    this.playhead.style.transform = `translateX(${this.headerW + x}px)`;
    this.headMark.style.transform = `translateX(${x}px)`;
    if (!follow) return;
    const view = this.el.clientWidth - this.headerW, left = this.el.scrollLeft;
    if (x > left + view - 40 || x < left) this.el.scrollLeft = Math.max(0, x - 60);
  }

  /** Draws a take while it is being recorded. */
  drawTake(track, start, beats, peaks) {
    if (!this.take?.isConnected) {
      const lane = this.rows.querySelector(`[data-track="${track.id}"] .lane`);
      if (!lane) return;
      this.take = h('div', { class: 'clip take' }, h('div', { class: 'clip-name' }, 'Recording'), h('canvas'));
      lane.querySelector('.lane-hint')?.remove();
      lane.append(this.take);
    }
    const w = Math.max(2, beats * this.ppb);
    this.take.style.left = `${start * this.ppb}px`;
    this.take.style.width = `${w}px`;
    const cv = this.take.querySelector('canvas');
    cv.width = Math.min(6000, Math.ceil(w));
    cv.height = CLIP_H;
    drawPeaks(cv, peaks, 0, peaks.length, '#ff5a52');
  }

  endTake() { this.take?.remove(); this.take = null; }
}
