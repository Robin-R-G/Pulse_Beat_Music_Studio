// The landing page. Its words live in content/site.js.

import { h, icon } from '../ui.js';
import { Harp } from './harp.js';
import { beatFigure, effectFigure, masterFigure, stepPicture, runSteps } from './figures.js';
import { showPage, jump } from './shell.js';
import { Demo } from './demo.js';
import { rich } from '../learn/text.js';
import { isDone } from '../learn/progress.js';
import { PATH, TOOLS, FACTS } from '../content/site.js';
import { COURSE } from '../content/lessons.js';

/** Returns what has to be called when the page is left. */
export function landing(root, { at, last, openSong, openCopy }) {
  const demo = new Demo(openCopy), harp = new Harp(demo);
  const figures = [beatFigure(openCopy), effectFigure(), masterFigure(demo)];
  demo.listen(() => harp.wake());
  const main = showPage(root, { name: 'landing' },
    h('section', { class: 'hero-top' },
      h('div', { class: 'hero-side' },
        h('h1', {}, 'Make a whole song in this browser tab.'),
        h('p', {}, 'Pulse Beat Music Studio is free and runs in your browser. Record your voice, build a beat, play instruments, then mix and finish the song. No account to make and no plug-ins to set up.'),
        h('div', { class: 'cta' }, h('a', { class: 'btn big primary', href: '#/start' }, 'Make your first song'), h('a', { class: 'btn big', href: '#/learn' }, 'Learn the tools')),
        last && h('button', { class: 'link', onclick: () => openSong(last.id) }, `Continue "${last.name}"`)),
      harp.el),
    demo.el,

    h('section', { class: 'path', 'aria-labelledby': 'path-h' },
      h('h2', { id: 'path-h' }, 'From nothing to a finished file'),
      h('ol', {}, PATH.map(([name, text, id], i) => h('li', {}, stepPicture(i), h('h3', {}, name), h('p', {}, text), h('a', { href: `#/learn/${id}`, 'aria-label': `See the lesson: ${name}` }, 'See the lesson'))))),

    h('section', { class: 'tools', id: 'tools', 'aria-labelledby': 'tools-h' },
      h('h2', { id: 'tools-h' }, 'What is in the studio'),
      TOOLS.map(([title, text, list], i) => h('section', { class: 'tool-group' },
        h('div', { class: 'tool-lead' }, h('h3', {}, title), h('p', {}, text), figures[i].el),
        h('ul', {}, list.map(([ic, name, benefit, id]) => h('li', {}, icon(ic, 22), h('div', {}, h('h4', {}, h('a', { href: `#/guide/${id}` }, name)), h('p', {}, rich(benefit))))))))),

    h('section', { class: 'facts', 'aria-labelledby': 'facts-h' },
      h('h2', { id: 'facts-h' }, 'Good to know before you start'),
      h('div', {}, FACTS.map(([title, text, id]) => h('div', {}, h('h3', {}, title), h('p', {}, text), h('a', { href: `#/guide/${id}`, 'aria-label': `Read more: ${title}` }, 'Read more'))))),

    h('section', { class: 'manual', 'aria-labelledby': 'manual-h' },
      h('div', {}, h('h2', { id: 'manual-h' }, 'Never used a studio before?'),
        h('p', {}, 'Nine short lessons walk you through a first song. They run inside the studio and point at the real buttons, so you learn by doing.'),
        h('p', {}, 'When you want to look something up, the guidebook covers every tool. Search it, or print it and keep it beside you.'),
        h('div', { class: 'cta' }, h('a', { class: 'btn big', href: '#/learn' }, 'See the course'), h('a', { class: 'btn big line', href: '#/guide' }, 'Open the guidebook'))),
      h('ol', {}, COURSE.map(l => h('li', { class: isDone(l.id) ? 'done' : '' }, h('a', { href: `#/learn/${l.id}` }, l.title, isDone(l.id) && h('small', {}, 'Done')))))));

  if (at) jump(main.querySelector(`#${at}`));
  main.append(demo.mini);
  const stopSteps = runSteps(main.querySelector('.path ol'));
  // The dot in the logo beats with the drums of the song.
  const dot = root.querySelector('.site-nav .mark .dot');
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) demo.kick = v => { dot.style.scale = (1 + Math.min(.6, v * .9)).toFixed(3); };
  return () => { stopSteps(); harp.close(); figures.forEach(f => f.close()); demo.close(); };
}

