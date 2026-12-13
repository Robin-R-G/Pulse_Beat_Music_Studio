// Starting points for effect chains, voice styles and mastering. Presets only fill in settings;
// everything they set can be changed afterwards.

import { makeEffect } from './effects.js';
import { fmtDb, fmtPct } from './format.js';

export const defaultFx = () => ({ preset: 'clean', name: '', chain: [] });

/** id: [group, name, [[effect, settings], ...]] */
export const FX_PRESETS = {
  clean: ['Start', 'No effects', []],

  cleanStudio: ['Vocals', 'Clean Studio Vocal', [
    ['eq', { hp: 90, aF: 320, aG: -2, bF: 3200, bG: 1.5, highF: 9500, highG: 2 }], ['comp', { threshold: -24, ratio: 3, attack: 10, release: 140, makeup: 5 }], ['vocalverb', { mix: .12, decay: 1.3 }]]],
  warmVocal: ['Vocals', 'Warm Vocal', [
    ['eq', { hp: 75, lowF: 190, lowG: 2, bF: 3800, bG: -1.5, highF: 9000, highG: -1 }], ['comp', { threshold: -23, ratio: 2.5, attack: 18, makeup: 4 }], ['tape', { drive: .35, wow: 0 }], ['vocalverb', { mix: .16, bright: .25 }]]],
  brightVocal: ['Vocals', 'Bright Vocal', [
    ['eq', { hp: 110, aF: 400, aG: -2.5, bF: 4200, bG: 3, highF: 11000, highG: 4 }], ['comp', { threshold: -26, ratio: 4, attack: 5, makeup: 6 }], ['vocalverb', { mix: .14, bright: .75 }]]],
  upfrontRap: ['Vocals', 'Close Rap', [
    ['gate', { threshold: -48, range: 18 }], ['eq', { hp: 95, aF: 350, aG: -3, bF: 3000, bG: 3 }], ['comp', { threshold: -28, ratio: 6, attack: 3, release: 90, makeup: 8 }], ['saturation', { drive: .06 }], ['delay', { time: '.5', mix: .06, feedback: .15 }]]],
  vocalEcho: ['Vocals', 'Vocal Echo', [
    ['eq', { hp: 100, bF: 3500, bG: 1.5 }], ['comp', { threshold: -24, ratio: 3.5, makeup: 5 }], ['delay', { mode: 'pingpong', time: '.75', mix: .22, feedback: .4 }], ['reverb', { type: 'plate', mix: .1, decay: 1.5 }]]],
  tunedPop: ['Vocals', 'Tuned Pop Vocal', [
    ['tune', { strength: 1, speed: 8 }], ['eq', { hp: 110, aF: 380, aG: -2, highF: 10000, highG: 3 }], ['comp', { threshold: -27, ratio: 5, attack: 4, makeup: 7 }], ['chorus', { mix: .12, width: 1 }], ['vocalverb', { mix: .18 }]]],
  dreamVocal: ['Vocals', 'Floating Vocal', [
    ['eq', { hp: 130, highF: 9000, highG: 3 }], ['comp', { threshold: -26, ratio: 4, makeup: 6 }], ['chorus', { mix: .25 }], ['delay', { time: '1.5', mix: .18, feedback: .45 }], ['shimmer', { mix: .22, decay: 5 }]]],
  phoneVocal: ['Vocals', 'Phone Call Vocal', [['telephone', { amount: .9 }], ['comp', { threshold: -30, ratio: 8, makeup: 9 }], ['distortion', { drive: .15, tone: 4000 }]]],

  cleanGuitar: ['Guitar', 'Clean Guitar', [
    ['amp', { model: 'clean', cab: 'twin', gain: .3, treble: 1.5 }], ['comp', { threshold: -22, ratio: 3, attack: 14, makeup: 4 }], ['chorus', { mix: .18, rate: .6 }], ['reverb', { type: 'room', mix: .16, decay: .9 }]]],
  wideChorus: ['Guitar', 'Wide Chorus', [['amp', { model: 'clean', cab: 'small', gain: .2, level: -6 }], ['chorus', { mix: .5, rate: .45, depth: .65, width: 1 }], ['widener', { width: 1.5, spread: .35 }], ['reverb', { type: 'plate', mix: .15 }]]],
  crunchGuitar: ['Guitar', 'Edge of Breakup', [['amp', { model: 'crunch', cab: 'twin', gain: .45, mid: 2 }], ['reverb', { type: 'room', mix: .1, decay: .7 }]]],
  leadGuitar: ['Guitar', 'Singing Lead', [['gate', { threshold: -52 }], ['amp', { model: 'lead', cab: 'stack', gain: .65, mid: 3 }], ['delay', { time: '.75', mix: .16 }], ['reverb', { type: 'hall', mix: .12 }]]],

  solidBass: ['Bass', 'Solid Bass', [['eq', { hp: 32, lowF: 90, lowG: 2, aF: 300, aG: -2, bF: 900, bG: 1.5 }], ['comp', { threshold: -26, ratio: 4, attack: 20, release: 180, makeup: 5 }]]],
  distortedBass: ['Bass', 'Distorted Bass', [['comp', { threshold: -26, ratio: 5, attack: 12, makeup: 5 }], ['distortion', { drive: .45, tone: 3200, mix: .55 }], ['eq', { hp: 30, lowF: 100, lowG: 3, highF: 5000, highG: -3 }]]],

  punchyDrums: ['Drums', 'Punchy Drums', [['eq', { hp: 28, lowF: 80, lowG: 2, aF: 420, aG: -3, bF: 4500, bG: 2 }], ['comp', { threshold: -18, ratio: 4, attack: 30, release: 80, makeup: 4 }], ['saturation', { drive: .08 }]]],
  roomDrums: ['Drums', 'Drums in a Room', [['comp', { threshold: -24, ratio: 5, attack: 15, makeup: 5, mix: .6 }], ['reverb', { type: 'room', mix: .22, decay: .6, pre: 2 }]]],
  crushedDrums: ['Drums', 'Dusty Sampler Drums', [['crush', { bits: 10, down: 3, mix: .8 }], ['tape', { drive: .5, tone: 8000 }]]],

  tapeWarmth: ['Instruments', 'Tape Warmth', [['tape', { drive: .5, tone: 11000, wow: .3 }]]],
  widePad: ['Instruments', 'Wide Pad', [['eq', { hp: 140 }], ['chorus', { mix: .3, rate: .3 }], ['widener', { width: 1.6 }], ['reverb', { type: 'hall', mix: .28, decay: 3.5 }]]],
  lofiKeys: ['Instruments', 'Lo-Fi Keys', [['crush', { bits: 9, down: 2, mix: .4 }], ['vibrato', { rate: 1.2, depth: .25 }], ['eq', { hp: 120, lp: 6500 }], ['tape', { drive: .4, wow: .5 }]]],
  shimmerSpace: ['Instruments', 'Shimmer Space', [['eq', { hp: 180 }], ['delay', { mode: 'pingpong', time: '.75', mix: .2 }], ['shimmer', { mix: .45, amount: .6, decay: 6 }]]],
};

/** Name to show for a track's effects. */
export const fxLabel = fx => FX_PRESETS[fx.preset]?.[1] ?? (fx.name || 'Custom');
export const buildChain = list => list.map(([type, p, on]) => makeEffect(type, p, on));
export const fxPreset = id => ({ preset: id, name: '', chain: buildChain(FX_PRESETS[id][2]) });

/** id: [name, description, Voice Changer settings] */
export const VOICE_STYLES = {
  cavern: ['Cavern', 'Low and huge', { pitch: -5, formant: -4 }],
  gravel: ['Gravel King', 'An octave down', { pitch: -12, formant: -5, ring: .12, ringHz: 45 }],
  sprite: ['Sprite', 'Small and quick', { pitch: 7, formant: 5 }],
  cloud: ['Helium Cloud', 'Light, pitch kept low', { pitch: 4, formant: 7 }],
  circuit: ['Circuit', 'One-note robot', { mono: 'on', note: 48, ring: .1, ringHz: 100 }],
  visitor: ['Visitor', 'Metallic and strange', { pitch: 2, formant: -2, ring: .7, ringHz: 85 }],
  twins: ['Twins', 'Three close copies', { double: .7 }],
  bigger: ['Bigger Self', 'Same notes, larger voice', { formant: -2.5, double: .2 }],
};

// ── Mastering ────────────────────────────────────────────────────────

export const defaultMaster = () => ({
  volume: 1, preset: 'none', amount: 1, inGain: 0,
  low: 0, mid: 0, high: 0, tape: 0,
  tlow: -20, tmid: -20, thigh: -20, ratio: 1, attack: 15, release: 200,
  gain: 0, width: 1, limiter: true, ceiling: -1,
});

/** id: [name, goal, settings] */
export const MASTER_PRESETS = {
  universal: ['Even Keel', 'Balanced', { low: .5, high: 1, tape: .08, tlow: -20, tmid: -20, thigh: -23, ratio: 1.8, gain: 4, width: 1.05 }],
  fire: ['Kickstart', 'Punchy', { low: 4, mid: 1, high: 2.5, tape: .2, tlow: -20, tmid: -23, thigh: -25, ratio: 2.6, attack: 25, release: 120, gain: 7.5 }],
  clarity: ['Daylight', 'Bright', { low: -.5, mid: -.5, high: 3.5, tlow: -18, tmid: -20, thigh: -22, ratio: 1.6, gain: 5, width: 1.1 }],
  tape: ['Ember', 'Warm', { low: 1.5, high: -1.5, tape: .6, tlow: -22, tmid: -22, thigh: -26, ratio: 2, attack: 30, release: 300, gain: 3 }],
  natural: ['True Grain', 'Natural', { low: .5, high: .5, tlow: -18, tmid: -18, thigh: -20, ratio: 1.3, attack: 25, release: 250, gain: 2.5 }],
  spatial: ['Wide Sky', 'Spacious', { mid: -.5, high: 1.5, tlow: -19, tmid: -20, thigh: -23, ratio: 1.5, gain: 4.5, width: 1.45 }],
  cinematic: ['Big Picture', 'Cinematic', { low: 3, mid: -1, high: 1, tape: .1, tlow: -15, tmid: -16, thigh: -19, ratio: 1.4, attack: 40, release: 350, gain: 1.5, width: 1.25 }],
  punch: ['Front Row', 'Loud and defined', { low: 2, mid: .5, high: 2, tlow: -22, tmid: -24, thigh: -27, ratio: 2.4, attack: 38, release: 90, gain: 8.5, width: 1.05 }],
};

const NEUTRAL = { low: 0, mid: 0, high: 0, tape: 0, ratio: 1, gain: 0, width: 1 };

/** Settings for a preset at a given intensity. Levels, limiter and input gain stay as they are. */
export function masterPreset(id, amount, current) {
  const goal = { ...defaultMaster(), ...MASTER_PRESETS[id]?.[2] }, next = { ...current, preset: id, amount };
  for (const k in NEUTRAL) next[k] = Math.round((NEUTRAL[k] + (goal[k] - NEUTRAL[k]) * (id === 'none' ? 0 : amount)) * 100) / 100;
  for (const k of ['tlow', 'tmid', 'thigh', 'attack', 'release']) next[k] = goal[k];
  return next;
}

/** Scales settings the user made by hand, from the intensity they were made at to a new one. */
export function scaleMaster(m, amount) {
  const next = { ...m, amount }, span = { low: [-9, 9], mid: [-9, 9], high: [-9, 9], tape: [0, 1], ratio: [1, 6], gain: [-6, 18], width: [0, 2] };
  for (const k in NEUTRAL) next[k] = Math.round(Math.max(span[k][0], Math.min(span[k][1], NEUTRAL[k] + (m[k] - NEUTRAL[k]) * amount / m.amount)) * 100) / 100;
  return next;
}

const ms = v => `${Math.round(v)} ms`, comp = (a, b) => a.ratio > 1 || b.ratio > 1;
const SHOWN = [
  ['preset', 'Starting point', v => MASTER_PRESETS[v]?.[0] ?? (v === 'none' ? 'None' : 'Your own')], ['amount', 'Intensity', fmtPct], ['inGain', 'Input gain', fmtDb],
  ['low', 'EQ low', fmtDb], ['mid', 'EQ mid', fmtDb], ['high', 'EQ high', fmtDb], ['ratio', 'Compressor ratio', v => v <= 1 ? 'Off' : `${v.toFixed(1)}:1`],
  ['tlow', 'Low threshold', fmtDb, comp], ['tmid', 'Mid threshold', fmtDb, comp], ['thigh', 'High threshold', fmtDb, comp], ['attack', 'Attack', ms, comp], ['release', 'Release', ms, comp],
  ['tape', 'Tape', fmtPct], ['width', 'Width', fmtPct], ['limiter', 'Limiter', v => v ? 'On' : 'Off'], ['gain', 'Loudness gain', fmtDb], ['ceiling', 'Ceiling', fmtDb],
];

/** Every difference between two sets of mastering settings that matters: [label, from, to]. */
export const masterChanges = (a, b) => SHOWN.filter(([k, , fmt, when]) => k in b && fmt(a[k]) !== fmt(b[k]) && (!when || when(a, b))).map(([k, label, fmt]) => [label, fmt(a[k]), fmt(b[k])]);

// ── Songs saved by version 2 ─────────────────────────────────────────

// Version 2 used the browser's compressor. It adds this much gain by itself, and its curve starts
// to bend about 3.5 dB later than this one (matched by rendering the same song in both versions).
const autoGain = (threshold, ratio) => Math.round(-.6 * threshold * (1 - 1 / ratio) * 2) / 2;

export function upgradeFx(fx) {
  const list = [], { eq, comp, drive, chorus, delay, reverb } = fx;
  if (fx.gain || eq.low || eq.mid || eq.high || eq.hpf > 20) {
    list.push(['eq', { hp: eq.hpf, lowF: 200, lowG: eq.low, aF: Math.min(4000, eq.midFreq), aG: eq.mid, aQ: .8, highF: 6500, highG: eq.high, out: fx.gain }]);
  }
  if (comp.on) list.push(['comp', { threshold: Math.min(0, comp.threshold + 3.5), ratio: comp.ratio, attack: 6, release: 160, makeup: comp.makeup + autoGain(comp.threshold, comp.ratio) }]);
  if (drive) list.push(['saturation', { drive }]);
  if (chorus) list.push(['chorus', { mix: chorus / 2, rate: .9, width: 0 }]);
  if (delay.mix) list.push(['delay', { mix: delay.mix / 2, time: { [1 / 3]: '0.3333', .25: '.25', .5: '.5', .75: '.75' }[delay.time] ?? String(delay.time), feedback: delay.feedback, low: 20, high: 16000 }]);
  if (reverb) list.push(['reverb', { type: 'hall', mix: reverb / 2, decay: 2.5 }]);
  return { preset: list.length ? 'custom' : 'clean', name: list.length ? 'From earlier version' : '', chain: buildChain(list) };
}

export function upgradeMaster(m) {
  const squeezed = m.ratio > 1;
  return {
    ...defaultMaster(), volume: m.volume, limiter: m.limiter, ceiling: m.ceiling, low: m.low, mid: m.mid, high: m.high, width: m.width,
    preset: m.preset === 'flat' ? 'none' : 'custom', ratio: m.ratio, ...(squeezed && { tlow: m.threshold, tmid: m.threshold, thigh: m.threshold }),
    gain: Math.min(18, m.gain + (squeezed ? autoGain(m.threshold, m.ratio) : 0)),
  };
}
