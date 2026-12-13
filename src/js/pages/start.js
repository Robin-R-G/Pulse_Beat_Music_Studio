// Get started: choose a first step, read what will happen, then open the studio there.

import { h, icon } from '../ui.js';
import { showPage } from './shell.js';
import { STARTS } from '../content/site.js';

export function start(root, { begin }) {
  let pick = null;
  const name = h('input', { type: 'text', id: 'song-name', maxLength: 60, value: 'My first song', autocomplete: 'off' });
  const about = h('div', { class: 'start-about', 'aria-live': 'polite' }, h('p', {}, 'Choose one to see what happens next. You can add everything else later, so there is no wrong answer.'));
  const show = s => {
    pick = s;
    about.replaceChildren(h('h2', {}, s.title), h('ol', {}, s.next.map(x => h('li', {}, x))), s.note ? h('p', { class: 'start-note' }, s.note) : '',
      h('label', { for: 'song-name' }, 'Name of your song'), name,
      h('button', { type: 'submit', class: 'btn big primary' }, s.go));
    if (innerWidth <= 900) about.scrollIntoView({ block: 'nearest' });
  };
  return showPage(root, { name: 'start', active: '#/start', title: 'Get started' },
    h('h1', {}, 'How do you want to begin?'),
    h('form', { class: 'start-grid', onsubmit: e => { e.preventDefault(); if (pick) begin(pick, name.value.trim() || 'My first song'); } },
      h('fieldset', {}, h('legend', { class: 'sr' }, 'First step'), STARTS.map(s => h('label', { class: 'start-pick' },
        h('input', { type: 'radio', name: 'start', value: s.id, onchange: () => show(s) }), icon(s.icon, 26), h('span', {}, h('b', {}, s.title), h('small', {}, s.line))))),
      about),
    h('p', {}, 'Already have songs? ', h('a', { href: '#/songs' }, 'Open My songs')));
}
