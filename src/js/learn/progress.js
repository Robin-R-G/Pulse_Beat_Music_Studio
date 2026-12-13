// What the learner has done, kept with the app's other settings in this browser.

import { getSetting, putSetting } from '../storage.js';

const EMPTY = { done: [], at: {}, hidden: [], tips: true, welcomed: false, song: null };
let state = null;

export async function loadProgress() {
  state ??= { ...structuredClone(EMPTY), ...await getSetting('learning').catch(() => null) };
  return state;
}
/** Changes the progress and saves it. Learning goes on even when saving fails. */
export function setProgress(changes) {
  Object.assign(state, changes);
  putSetting('learning', state).catch(err => console.error('Learning progress was not saved', err));
}
export const progress = () => state ?? EMPTY;
export const isDone = id => progress().done.includes(id);
export const resetProgress = () => setProgress(structuredClone(EMPTY));
