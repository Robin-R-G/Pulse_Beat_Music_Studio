// AutoMix: measures each track, suggests levels and positions, and waits for the user to decide.

import { h, icon, slider, select, toast, fmtPct, fmtPan } from '../ui.js';
import { ROLES, GENRES, guessRole, parseInstruction, propose } from '../automix.js';
import { renderMix } from '../engine.js';
import { makeEffect } from '../effects.js';
import { defaultMaster } from '../presets.js';

export class AutoMix {
  constructor(studio) { this.s = studio; this.genre = 'pop'; this.text = ''; this.roles = new Map(); this.draft = null; this.hearing = false; }

  role(t) { return this.roles.get(t.id) ?? guessRole(t); }

  reset() { this.draft = null; if (this.hearing) this._hear(false); }

  _hear(on) {
    this.hearing = on;
    const { s } = this;
    const tracks = on && this.draft ? Object.fromEntries(this.draft.map(o => {
      const t = s.project.tracks.find(x => x.id === o.id);
      return t ? [o.id, { volume: o.volume, pan: o.pan, ...(o.effect && o.useEffect && { fx: { ...t.fx, chain: [...t.fx.chain, o.made] } }) }] : [];
    }).filter(e => e.length)) : null;
    s.engine.trial({ tracks });
  }

  /** Loudness of each track on its own, with its effects, at full fader. */
  async _measure(run, progress) {
    const { s } = this, { project } = s, spb = 60 / project.bpm, sounding = project.tracks.filter(t => t.clips.length && !t.muted);
    const out = new Map();
    for (const [i, t] of sounding.entries()) {
      progress(i / sounding.length);
      const key = JSON.stringify([t.clips, t.fx, t.instrument, project.bpm]);
      if (this.cache?.get(t.id)?.key !== key) {
        const from = Math.min(...t.clips.map(c => c.start)) * spb, to = Math.max(...t.clips.map(c => c.start + (c.type === 'audio' ? c.dur / spb : c.len))) * spb;
        const solo = { ...project, master: defaultMaster(), tracks: [{ ...t, volume: 1, pan: 0, muted: false, soloed: false }] };
        const buf = await renderMix(solo, s.engine.buffers, { bypassMaster: true, from, seconds: Math.min(45, to - from) });
        const lufs = await run('loudness', { channels: [0, 1].map(c => buf.getChannelData(c).slice()), sr: buf.sampleRate });
        (this.cache ??= new Map()).set(t.id, { key, lufs });
      }
      out.set(t.id, this.cache.get(t.id).lufs);
    }
    return out;
  }

  suggest(balance) {
    const { s } = this;
    if (!s.project.tracks.some(t => t.clips.length && !t.muted)) { toast('Add some clips first, so there is something to mix.'); return; }
    const said = parseInstruction(this.text, s.project.tracks);
    if (!balance && !said.steps.length) { this.said = said; s.renderPanel(); toast('That instruction was not understood. Try "bring the vocals forward".', 'error'); return; }
    return s.busy('Measuring each track…', async (run, { progress }) => {
      const lufs = await this._measure(run, progress), tracks = s.project.tracks;
      const parts = tracks.map(t => ({ id: t.id, name: t.name, role: this.role(t), lufs: lufs.get(t.id) ?? -Infinity, volume: t.volume, pan: t.pan }));
      this.said = said;
      this.draft = propose(parts, this.genre, said, { balance }).map(o => ({ ...o, lufs: lufs.get(o.id), useEffect: !!o.effect, made: o.effect && makeEffect(o.effect[0], o.effect[1]) }));
      this._hear(true);
      s.renderPanel();
    });
  }

  apply() {
    const { s } = this;
    for (const o of this.draft) {
      const t = s.project.tracks.find(x => x.id === o.id);
      if (!t || o.silent) continue;
      t.volume = o.volume; t.pan = o.pan;
      if (o.effect && o.useEffect) { t.fx.chain.push(o.made); t.fx.preset = 'custom'; t.fx.name ||= 'Custom'; }
    }
    this.draft = null;
    this._hear(false);
    s.commit({ restart: false });
    toast('Mix applied. One Undo brings the old mix back.', 'good');
  }

  render() {
    const { s } = this, { tracks } = s.project;
    const text = h('input', {
      type: 'text', value: this.text, maxLength: 160, placeholder: 'For example: bring the vocals forward and give the drums more space', 'aria-label': 'Mix instruction',
      oninput: () => { this.text = text.value; }, onkeydown: e => { if (e.key === 'Enter' && this.text.trim()) this.suggest(false); },
    });
    const bar = h('div', { class: 'panel-bar' }, h('strong', {}, 'AutoMix'),
      h('label', {}, 'Style ', select(Object.entries(GENRES).map(([id, [n]]) => [id, n]), this.genre, v => { this.genre = v; }, 'Style')),
      h('button', { class: 'btn sm primary', onclick: () => this.suggest(true) }, 'Suggest a full mix'),
      h('div', { class: 'ask' }, text, h('button', { class: 'btn sm', onclick: () => this.suggest(false) }, 'Suggest this change')));
    const said = this.said && (this.said.steps.length || this.said.missed.length) ? h('p', { class: 'said' },
      this.said.steps.length > 0 && `Understood: ${this.said.steps.map(x => x.text).join('; ')}. `,
      this.said.missed.length > 0 && h('b', {}, `Not understood: ${this.said.missed.map(x => `"${x}"`).join(', ')}.`)) : null;
    if (!this.draft) {
      return h('div', { class: 'fx' }, bar, said, h('div', { class: 'cards' },
        tracks.map(t => h('section', { class: 'card' }, h('h3', {}, t.name), h('label', { class: 'pick' }, 'Part', select(Object.entries(ROLES), this.role(t), v => { this.roles.set(t.id, v); }, `What ${t.name} is`)))),
        h('section', { class: 'card wide' }, h('h3', {}, 'How it works'), h('p', { class: 'hint' }, 'Each track is measured, then levels and positions are worked out from the style you pick. Written instructions are matched against known words, such as louder, quieter, forward, back, more space, wider, left, right, brighter, warmer and reverb. You see every change before anything is applied.'))));
    }
    const listen = (label, on) => h('button', { class: this.hearing === on ? 'on' : '', 'aria-pressed': String(this.hearing === on), onclick: () => { this._hear(on); s.renderPanel(); } }, label);
    const row = o => {
      const t = tracks.find(x => x.id === o.id);
      if (!t) return null;
      const live = () => { if (this.hearing) this._hear(true); };
      return h('tr', { class: o.silent ? 'quiet' : '' }, h('th', { scope: 'row', style: `color:${t.color}` }, t.name, h('small', {}, ROLES[this.role(t)])),
        h('td', {}, Number.isFinite(o.lufs) ? `${o.lufs.toFixed(1)} LUFS` : 'Silent'),
        h('td', {}, h('small', {}, `Now ${fmtPct(t.volume)}`), !o.silent && slider({ label: 'Level', min: 0, max: 1.25, step: .01, value: o.volume, def: t.volume, fmt: fmtPct, oninput: v => { o.volume = v; live(); } })),
        h('td', {}, h('small', {}, `Now ${fmtPan(t.pan)}`), !o.silent && slider({ label: 'Pan', min: -1, max: 1, step: .01, value: o.pan, def: t.pan, fmt: fmtPan, oninput: v => { o.pan = v; live(); } })),
        h('td', { class: 'why' }, o.effect && h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: o.useEffect, onchange: e => { o.useEffect = e.target.checked; live(); } }), `Add ${o.effect[2]}`), h('small', {}, o.why.join(', ') || 'No change')));
    };
    return h('div', { class: 'fx' }, bar, said,
      h('div', { class: 'panel-bar slim' }, h('div', { class: 'segmented', role: 'group', 'aria-label': 'Compare' }, listen('Current mix', false), listen('Suggested mix', true)),
        h('button', { class: 'btn sm primary', onclick: () => this.apply() }, 'Apply'), h('button', { class: 'btn sm', onclick: () => { this.reset(); s.renderPanel(); } }, 'Discard'),
        h('button', { class: 'btn sm', onclick: () => s.togglePlay() }, icon('play', 14), 'Play / pause'), h('span', { class: 'hint' }, 'A suggestion only. Adjust anything; your mix changes when you press Apply.')),
      h('div', { class: 'table-wrap' }, h('table', { class: 'automix' }, h('thead', {}, h('tr', {}, ['Track', 'Measured', 'Level', 'Position', 'Why'].map(x => h('th', { scope: 'col' }, x)))), h('tbody', {}, this.draft.map(row)))));
  }
}
