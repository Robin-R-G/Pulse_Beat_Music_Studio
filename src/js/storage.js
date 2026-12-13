// The project data model, and one place every save and load goes through. Where things are
// actually kept is decided by the store; see services/local-store.js for the contract.

import { defaultFx, defaultMaster, upgradeFx, upgradeMaster } from './presets.js';
import { DRUM_LANES } from './instruments.js';
import { localStore } from './services/local-store.js';

let store = localStore;
export const useStore = next => { store = next; };
export const storeKind = () => store.kind;

export const MAX_TRACKS = 32;

/** Tries again after short pauses, for passing failures. A full disk will not fix itself, so that fails at once. */
async function steady(fn) {
  for (let wait = 250; ; wait *= 3) {
    try { return await fn(); } catch (err) {
      if (err?.name === 'QuotaExceededError' || wait > 2500) throw err;
      await new Promise(res => setTimeout(res, wait));
    }
  }
}

export async function listProjects() { return (await store.listProjects()).sort((a, b) => b.updatedAt - a.updatedAt); }
export async function getProject(id) {
  const p = await store.getProject(id);
  return p && migrate(p);
}
export function saveProject(project) {
  project.updatedAt = Date.now();
  return steady(() => store.putProject(project));
}
export const saveAudio = entry => steady(() => store.putAudio(entry));
export const getAudio = id => store.getAudio(id);
export const getSetting = key => store.getSetting(key);
export const putSetting = (key, value) => steady(() => store.putSetting(key, value));
export const savePart = part => store.putPart(part);
export const listParts = () => store.listParts();
export const deleteParts = take => store.deleteParts(take);

export async function deleteProject(id) {
  const p = await store.getProject(id);
  await store.deleteProject(id);
  for (const a of p ? projectAudioIds(p) : []) await store.deleteAudio(a);
}

// ── Data model ───────────────────────────────────────────────────────
// Clip positions are in beats, so they follow the tempo. Audio clip offset, length
// and fades are in seconds; note clip offset, length and notes are in beats.

export const uid = () => crypto.randomUUID();

const COLORS = ['#19d3ae', '#8b7bff', '#ff7a6b', '#ffc24b', '#4fb8ff', '#f26fb0', '#9fd65c', '#ff9d52'];

export function createProject(name, bpm = 120) {
  return {
    id: uid(), version: 3, name, bpm, beatsPerBar: 4,
    createdAt: Date.now(), updatedAt: Date.now(),
    loop: { on: false, start: 0, end: 16 },
    key: { root: 0, scale: 'minor' }, lyrics: '',
    tracks: [], master: defaultMaster(), reference: null, audioIds: [],
  };
}

export function createTrack(type, name, index) {
  return {
    ...(type === 'sampler' && { pads: defaultPads() }),
    id: uid(), type, name, color: COLORS[index % COLORS.length],
    instrument: { synth: 'epiano', drums: 'studio' }[type] ?? null,
    muted: false, soloed: false, volume: .8, pan: 0, clips: [], fx: defaultFx(),
  };
}

const defaultPads = () => Array.from({ length: 16 }, (_, i) => {
  const lanes = [0, 1, 2, 3, 4, 7, 8, 9];
  const drum = [i < 8 ? 'deep' : 'dusty', lanes[i % 8]];
  return { drum, name: DRUM_LANES[drum[1]], gain: 0, tune: 0 };
});

export const projectAudioIds = p => [...new Set([
  ...(p.audioIds ?? []),
  ...p.tracks.flatMap(t => [...t.clips, ...(t.pads ?? [])].flatMap(x => [x?.audioId, x?.raw?.audioId, x?.pitch?.base.audioId])),
  p.reference?.audioId,
].filter(Boolean))];

export const audioClip = (audioId, start, dur, name, offset = 0) =>
  ({ id: uid(), type: 'audio', audioId, start, offset, dur, name, gain: 0, fadeIn: 0, fadeOut: 0 });

export const noteClip = (start, len, name, notes = []) =>
  ({ id: uid(), type: 'notes', start, offset: 0, len, name, notes });

function migrate(p) {
  if (p.version === 3) return p;
  if (p.version === 2) {
    return { ...p, version: 3, reference: null, master: upgradeMaster(p.master), tracks: p.tracks.map(t => ({ ...t, fx: upgradeFx(t.fx) })) };
  }
  const next = { ...createProject(p.name, p.bpm), id: p.id, createdAt: p.createdAt, updatedAt: p.updatedAt };
  next.tracks = p.tracks.map((t, i) => {
    const n = { ...createTrack('audio', t.name, i), id: t.id, muted: t.muted, soloed: t.soloed, volume: t.volume, pan: t.pan };
    const { eq = {}, reverb = 0, compression } = t.effects ?? {};
    n.fx = upgradeFx({
      gain: 0, drive: 0, chorus: 0, reverb, delay: { mix: 0 }, eq: { hpf: 20, low: 0, mid: 0, midFreq: 1000, high: 0, ...eq },
      comp: { on: !!compression?.enabled, threshold: -24, ratio: 4, makeup: 0 },
    });
    // Version 1 did not store clip lengths; the studio fills `dur` in once the audio is decoded.
    n.clips = t.clips.map(c => ({ ...audioClip(c.audioId, c.startTime * p.bpm / 60, null, c.name, c.trimStart), trimEnd: c.trimEnd }));
    return n;
  });
  next.audioIds = [...new Set(next.tracks.flatMap(t => t.clips.map(c => c.audioId)))];
  return next;
}
