// Learn: the beginner course and lessons by task, with progress and search.

import { h, icon, dialog } from '../ui.js';
import { showPage, jump } from './shell.js';
import { LESSONS, LESSON_GROUPS, COURSE, TOUR } from '../content/lessons.js';
import { entry } from '../content/guide.js';
import { rich } from '../learn/text.js';
import { progress, isDone, resetProgress, setProgress } from '../learn/progress.js';
import { has, lessonText } from '../learn/search.js';

export function learn(root, { at, startLesson, again }) {
  const doneCount = COURSE.filter(l => isDone(l.id)).length, next = COURSE.find(l => !isDone(l.id));
  const status = l => isDone(l.id) ? 'Done' : progress().at[l.id] > 0 ? `Step ${progress().at[l.id] + 1} of ${l.steps.length}` : `${l.steps.length} steps`;
  const row = l => h('details', { class: `lesson${isDone(l.id) ? ' done' : ''}`, id: `lesson-${l.id}`, data: { lesson: l.id } },
    h('summary', {}, h('span', { class: 'lesson-mark', 'aria-hidden': 'true' }, isDone(l.id) ? icon('check', 16) : l.group === 'course' ? String(COURSE.indexOf(l) + 1) : icon('play', 13)), h('h3', {}, l.title), h('small', {}, status(l))),
    h('div', { class: 'lesson-body' },
      h('p', {}, rich(l.what)), h('p', {}, h('b', {}, 'Why: '), rich(l.why)),
      h('ol', {}, l.steps.map(s => h('li', {}, rich(s.text)))),
      h('p', {}, h('b', {}, 'Try this: '), rich(l.practice)), h('p', {}, h('b', {}, 'Going back: '), rich(l.undo)),
      h('div', { class: 'cta' }, h('button', { class: 'btn primary', onclick: () => startLesson(l.id) }, progress().at[l.id] > 0 ? 'Continue in the studio' : 'Do it in the studio'), h('a', { class: 'btn', href: `#/guide/${l.guide}` }, `Guide: ${entry(l.guide).title}`))));

  const sections = LESSON_GROUPS.map(([id, title, text]) => h('section', { class: 'lesson-group', id: `group-${id}` },
    h('div', {}, h('h2', {}, title), h('p', {}, text)), h('div', {}, LESSONS.filter(l => l.group === id).map(row))));
  const none = h('p', { class: 'found', role: 'status' });
  const search = h('input', { type: 'search', placeholder: 'Search lessons, such as "echo"', 'aria-label': 'Search lessons', oninput: () => {
    const q = search.value.trim();
    let shown = 0;
    for (const el of main.querySelectorAll('.lesson')) { const ok = !q || has(lessonText(LESSONS.find(l => l.id === el.dataset.lesson)), q); el.hidden = !ok; shown += ok; }
    for (const s of sections) s.hidden = ![...s.querySelectorAll('.lesson')].some(e => !e.hidden);
    none.replaceChildren(...(!q ? [] : shown ? [`${shown} ${shown === 1 ? 'lesson' : 'lessons'} found.`] : ['No lesson matches. ', h('a', { href: '#/guide' }, 'Search the guidebook instead')]));
  } });

  const main = showPage(root, { name: 'learn', active: '#/learn', title: 'Learn' },
    h('div', { class: 'page-head tall' }, h('h1', {}, 'Learn by making something'),
      h('p', {}, 'Lessons run inside the studio. A small card tells you what to do, and the real button is marked. Leave whenever you like; your place is kept in this browser.')),
    h('div', { class: 'learn-next' },
      h('div', {}, h('b', {}, next ? (doneCount ? `Next: ${next.title}` : 'New here? Begin with lesson 1') : 'You finished the course'),
        h('div', { class: 'bar', role: 'img', 'aria-label': `${doneCount} of ${COURSE.length} course lessons done` }, COURSE.map(l => h('i', { class: isDone(l.id) ? 'on' : '' }))),
        h('small', {}, `${doneCount} of ${COURSE.length} course lessons done`)),
      h('div', { class: 'cta' }, next && h('button', { class: 'btn big primary', onclick: () => startLesson(next.id) }, doneCount ? 'Continue the course' : 'Start the course'), h('button', { class: 'btn big', onclick: () => startLesson(TOUR.id) }, 'Look around the studio'))),
    h('div', { class: 'find' }, search, none),
    sections,
    h('div', { class: 'learn-foot' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: progress().tips, onchange: e => setProgress({ tips: e.target.checked, hidden: e.target.checked ? [] : progress().hidden }) }), 'Suggest lessons as I open tools'),
      h('button', { class: 'btn', onclick: () => dialog({ title: 'Start over?', body: h('p', {}, 'Your lesson progress will be cleared. Your songs are not touched.'), confirm: 'Clear progress', onConfirm: () => { resetProgress(); again(); } }) }, 'Clear my progress')));

  if (at) {
    const target = main.querySelector(`#lesson-${CSS.escape(at)}`) ?? main.querySelector(`#group-${CSS.escape(at)}`);
    if (target) { if (target.matches('details')) target.open = true; jump(target); }
  }
}
