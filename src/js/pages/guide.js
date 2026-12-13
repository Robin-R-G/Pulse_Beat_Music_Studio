// The guidebook: everything on one page, so that the browser's search and printing see all of it.

import { h, icon } from '../ui.js';
import { showPage } from './shell.js';
import { GROUPS, GUIDE } from '../content/guide.js';
import { LISTS } from '../content/lists.js';
import { GLOSSARY } from '../content/glossary.js';
import { COURSE, lesson } from '../content/lessons.js';
import { rich } from '../learn/text.js';
import { keyed } from '../learn/names.js';
import { has, entryText, lessonText } from '../learn/search.js';

const part = (title, ...body) => [h('h4', {}, title), ...body];
const list = items => h('ul', {}, items.map(x => h('li', {}, rich(x))));
const steps = items => h('ol', {}, items.map(x => h('li', {}, rich(x))));
const table = rows => h('dl', { class: 'ctls' }, rows.map(([name, text]) => keyed(name, rich(text))));

const page = e => h('article', { class: 'entry', id: `g-${e.id}`, data: { text: entryText(e) } },
  h('h3', { tabIndex: -1 }, e.title),
  h('p', { class: 'lead' }, rich(e.what)), h('p', {}, rich(e.why)),
  e.steps && part('Step by step', steps(e.steps)),
  e.bullets && list(e.bullets),
  e.controls && part('Controls', table(e.controls)),
  e.lists && e.lists.map(id => h('details', {}, h('summary', {}, LISTS[id][0]), table(LISTS[id][1]()))),
  e.off && part('If something is greyed out', h('p', {}, rich(e.off))),
  e.undo && part('Going back', h('p', {}, rich(e.undo))),
  e.notes && part('Good to know', list(e.notes)),
  e.lessons && h('p', { class: 'screen' }, 'Lessons: ', e.lessons.map(lesson).map((l, i) => [i ? ', ' : '', h('a', { href: `#/learn/${l.id}` }, l.title)])));

const coursePage = (l, i) => h('article', { class: 'entry', data: { text: lessonText(l) } },
  h('h3', {}, `${i + 1}. ${l.title}`), h('p', { class: 'lead' }, rich(l.what)), h('p', {}, rich(l.why)),
  steps(l.steps.map(s => s.text)), h('p', {}, h('b', {}, 'Try this: '), rich(l.practice)), h('p', {}, h('b', {}, 'Going back: '), rich(l.undo)));

export function guide(root, { at }) {
  const extra = [['course', 'Beginner course'], ['glossary', 'Glossary']];
  const link = (id, title) => h('a', { href: `#/guide/${id}`, data: { page: id } }, title);
  const contents = h('ul', {}, GROUPS.map(([id, title]) => h('li', {}, h('b', {}, title), h('ul', {}, GUIDE.filter(e => e.group === id).map(e => h('li', {}, link(e.id, e.title)))))),
    h('li', {}, h('b', {}, 'At the back'), h('ul', {}, extra.map(([id, title]) => h('li', {}, link(id, title))))));

  const words = Object.values(GLOSSARY).sort((a, b) => a[0].localeCompare(b[0])).map(([name, text]) => Object.assign(keyed(name, text), { text: `${name} ${text}` }));
  const chapters = [
    ...GROUPS.map(([id, title]) => h('section', { class: 'chapter' }, h('h2', {}, title), GUIDE.filter(e => e.group === id).map(page))),
    h('section', { class: 'chapter' }, h('h2', { id: 'g-course', tabIndex: -1 }, 'Beginner course'),
      h('p', { class: 'lead' }, 'Nine lessons that build on each other. They are printed here so that you can follow them on paper. ', h('a', { class: 'screen', href: '#/learn' }, 'Do them in the studio')), COURSE.map(coursePage)),
    h('section', { class: 'chapter' }, h('h2', { id: 'g-glossary', tabIndex: -1 }, 'Glossary'), h('article', { class: 'entry words' }, h('dl', { class: 'ctls' }, words))),
  ];

  const none = h('p', { class: 'found', role: 'status' });
  const holder = el => el.closest('.entry') ?? el.closest('.chapter');
  const filter = q => {
    let shown = 0;
    for (const el of main.querySelectorAll('.entry:not(.words)')) { const ok = !q || has(el.dataset.text, q); el.hidden = !ok; shown += ok; }
    for (const el of words) { const ok = !q || has(el.text, q); el.hidden = !ok; shown += ok; }
    main.querySelector('.words').hidden = words.every(e => e.hidden);
    for (const c of chapters) c.hidden = [...c.querySelectorAll('.entry')].every(e => e.hidden);
    for (const a of contents.querySelectorAll('a')) a.parentElement.hidden = holder(main.querySelector(`#g-${a.dataset.page}`)).hidden;
    for (const li of contents.children) li.hidden = [...li.querySelectorAll('li')].every(x => x.hidden);
    none.textContent = !q ? '' : shown ? `${shown} ${shown === 1 ? 'match' : 'matches'}.` : 'Nothing matches. Try a shorter word.';
  };
  const search = h('input', { type: 'search', placeholder: 'Search the guide', 'aria-label': 'Search the guide', oninput: () => filter(search.value.trim()) });
  const print = () => { search.value = ''; filter(''); window.print(); };
  const toc = h('details', { class: 'toc', open: innerWidth > 900 }, h('summary', {}, 'Contents'), h('nav', { 'aria-label': 'Guide contents' }, contents));

  const main = showPage(root, { name: 'guide', active: '#/guide', title: 'Guidebook' },
    h('div', { class: 'page-head tall' }, h('h1', {}, 'Pulse Beat guidebook'), h('p', {}, 'Every tool in the studio, what it is for and how to use it.')),
    h('div', { class: 'guide-grid' },
      h('aside', {}, h('div', { class: 'find' }, search, none), h('button', { class: 'btn', onclick: print }, icon('print', 16), 'Print / Save as PDF'), toc),
      h('div', { class: 'guide-body' }, chapters)));

  // A printed page cannot be unfolded, so folded lists are opened for printing.
  const opened = [], ctl = new AbortController();
  window.addEventListener('beforeprint', () => { for (const d of main.querySelectorAll('.guide-body details:not([open])')) { d.open = true; opened.push(d); } }, { signal: ctl.signal });
  window.addEventListener('afterprint', () => { for (const d of opened.splice(0)) d.open = false; }, { signal: ctl.signal });

  const show = id => {
    const el = id && main.querySelector(`#g-${CSS.escape(id)}`);
    if (!el) return;
    if (holder(el).hidden) { search.value = ''; filter(''); }
    if (innerWidth <= 900) toc.open = false;
    (el.closest('.entry') ?? el).scrollIntoView({ block: 'start' });
    (el.querySelector('h3') ?? el).focus({ preventScroll: true });
  };
  show(at);
  return { show, leave: () => ctl.abort() };
}
