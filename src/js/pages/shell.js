// The frame around every page outside the studio: navigation, main area and footer.

import { h, icon, mark } from '../ui.js';

const NAV = [['#/tools', 'Tools'], ['#/learn', 'Learn'], ['#/guide', 'Guide'], ['#/songs', 'My songs']];

export const logo = () => h('a', { class: 'logo', href: '#/', 'aria-label': 'Pulse Beat Music Studio, home page' }, mark(), 'Pulse Beat', h('small', {}, 'Music Studio'));

function nav(active) {
  const links = h('div', { class: 'nav-links', id: 'nav-links' }, NAV.map(([href, text]) => h('a', { href, 'aria-current': href === active ? 'page' : null }, text)));
  const menu = h('button', { class: 'icon-btn nav-menu', 'aria-label': 'Menu', 'aria-expanded': 'false', 'aria-controls': 'nav-links', onclick: () => menu.setAttribute('aria-expanded', String(links.classList.toggle('open'))) }, icon('menu', 22));
  return h('header', { class: 'site-nav' }, h('nav', { 'aria-label': 'Main' }, logo(), links, h('a', { class: 'btn primary', href: '#/start' }, 'Get started'), menu));
}

function footer() {
  const col = (title, links) => h('div', {}, h('h2', {}, title), h('ul', {}, links.map(([href, text]) => h('li', {}, h('a', { href }, text)))));
  return h('footer', { class: 'site-foot' },
    h('div', {}, logo(), h('p', {}, 'A music studio that runs in your browser and keeps your songs on your computer.')),
    col('Studio', [['#/start', 'Get started'], ['#/songs', 'My songs'], ['#/tools', 'All tools']]),
    col('Learn', [['#/learn', 'Beginner course'], ['#/learn/add', 'Lessons by task'], ['#/guide/glossary', 'Glossary']]),
    col('Guide', [['#/guide', 'Guidebook'], ['#/guide/saving', 'Where songs are saved'], ['#/guide/shortcuts', 'Keyboard shortcuts'], ['#/guide/missing', 'What is not included']]));
}

/** Replaces the page. Returns the main element. */
export function showPage(root, { active, title, name }, ...content) {
  document.title = title ? `${title} · Pulse Beat Music Studio` : 'Pulse Beat Music Studio: make music in your browser';
  const main = h('main', { id: 'main', tabIndex: -1 }, content);
  root.className = `page page-${name}`;
  root.removeAttribute('style');
  root.replaceChildren(h('a', { class: 'skip', href: '#main', onclick: e => { e.preventDefault(); main.focus(); } }, 'Skip to content'), nav(active), main, footer());
  root.scrollTop = 0;
  return main;
}

export const jump = el => el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
