// Lists in the guidebook that come straight from the app's own data, so they can never be out of date.

import { EFFECTS, GROUPS } from '../effects.js';
import { FX_PRESETS, MASTER_PRESETS, VOICE_STYLES } from '../presets.js';
import { SYNTHS, KITS, BEATS } from '../instruments.js';
import { LOOPS } from '../music.js';
import { WAV_FORMATS } from '../encode.js';
import { FX_SETTINGS, SHORTCUTS } from './guide.js';

const perGroup = (items, groups) => groups.map(g => [g, items.filter(i => i[0] === g).map(i => i[1]).join(', ')]);

/** id: [heading, () => [[name, text], ...]] */
export const LISTS = {
  effects: ['Every effect', () => GROUPS.flatMap(g => Object.values(EFFECTS).filter(e => e.group === g).map(e => [e.name, `${e.about}.`]))],
  settings: ['What the settings mean', () => Object.entries(FX_SETTINGS)],
  fxPresets: ['Effect presets', () => perGroup(Object.values(FX_PRESETS), [...new Set(Object.values(FX_PRESETS).map(p => p[0]))].filter(g => g !== 'Start'))],
  masters: ['Mastering starting points', () => Object.values(MASTER_PRESETS).map(([name, goal]) => [name, `${goal}.`])],
  voices: ['Voice styles', () => Object.values(VOICE_STYLES).map(([name, about]) => [name, `${about}.`])],
  synths: ['Instrument sounds', () => [['Instruments', Object.values(SYNTHS).map(s => s.name).join(', ')]]],
  kits: ['Drum kits', () => [['Kits', Object.values(KITS).map(k => k.name).join(', ')]]],
  beats: ['Beat presets', () => [['Beats', Object.values(BEATS).map(b => b.name).join(', ')]]],
  loops: ['Loops in the library', () => perGroup(LOOPS.map(l => [l.kind, l.name]), [...new Set(LOOPS.map(l => l.kind))])],
  formats: ['File formats', () => [...Object.values(WAV_FORMATS).map(f => [f.label, 'Available in every supported browser.']), ['Opus and AAC, 192 kbps', 'Small files. Offered only when your browser can write them.']]],
  shortcuts: ['All shortcuts', () => SHORTCUTS],
};

export const listText = id => `${LISTS[id][0]} ${LISTS[id][1]().flat().join(' ')}`;
