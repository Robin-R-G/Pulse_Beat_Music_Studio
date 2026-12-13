// One search for the Learn page, the guidebook and the help in the studio.

import { GUIDE, FX_SETTINGS } from '../content/guide.js';
import { LESSONS, LESSON_GROUPS } from '../content/lessons.js';
import { GLOSSARY } from '../content/glossary.js';
import { listText } from '../content/lists.js';
import { plain } from './text.js';

const words = q => q.toLowerCase().split(/\s+/).filter(Boolean);
const has = (text, q) => { const t = plain(text).toLowerCase(); return words(q).every(w => t.includes(w)); };

const groupName = Object.fromEntries(LESSON_GROUPS.map(([id, name]) => [id, name]));
export const lessonText = l => [l.title, groupName[l.group], l.what, l.why, ...l.steps.map(s => s.text), l.practice, l.undo].join(' ');
export const entryText = e => [e.title, e.what, e.why, ...(e.steps ?? []), ...(e.bullets ?? []), ...(e.controls ?? []).map(c => `${c[0]} ${c[1]}`), e.off, e.undo, ...(e.notes ?? []), ...(e.lists ?? []).map(listText)].filter(Boolean).join(' ');

/** Best matches first: names before text. */
export function find(q) {
  const rank = (title, text) => has(title, q) ? 2 : has(text, q) ? 1 : 0;
  const sorted = list => list.filter(x => x.score).sort((a, b) => b.score - a.score);
  const guide = [];
  for (const e of GUIDE) {
    const control = e.controls?.find(c => has(c[0], q)), score = has(e.title, q) ? 3 : control ? 2 : has(entryText(e), q) ? 1 : 0;
    guide.push({ entry: e, control: score === 2 ? control : null, score });
  }
  return {
    lessons: sorted(LESSONS.map(l => ({ l, score: rank(l.title, lessonText(l)) }))).map(x => x.l).slice(0, 6),
    guide: sorted(guide).slice(0, 8),
    words: Object.values(GLOSSARY).filter(([name, text]) => has(name, q) || (q.length > 3 && has(text, q))).slice(0, 4),
    settings: Object.entries(FX_SETTINGS).filter(([name]) => has(name, q)),
  };
}
export { has };
