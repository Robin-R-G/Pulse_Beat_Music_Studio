// My songs: the list of projects on this computer.

import { h, icon, iconBtn, askText, dialog } from '../ui.js';
import { listProjects, saveProject, deleteProject, getProject, storeKind } from '../storage.js';
import { projectEnd } from '../engine.js';
import { showPage } from './shell.js';

export async function songs(root, { openSong, newSong, masterTrack, again }) {
  const projects = await listProjects();
  const card = p => {
    const bpm = p.bpm ?? 120, n = p.tracks.length, secs = p.version >= 2 ? Math.round(projectEnd(p) * 60 / bpm) : null;
    return h('article', { class: 'song' },
      h('button', { class: 'song-open', onclick: () => openSong(p.id) },
        h('div', { class: 'song-art' }, p.tracks.slice(0, 7).map(t => h('i', { style: `background:${t.color}` }))),
        h('b', {}, p.name),
        h('small', {}, [`${n} track${n === 1 ? '' : 's'}`, `${bpm} BPM`, secs && `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`].filter(Boolean).join(' · ')),
        h('small', {}, new Date(p.updatedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))),
      h('div', { class: 'song-tools' },
        iconBtn('edit', `Rename ${p.name}`, () => askText('Rename song', p.name, 'Rename', async name => {
          const full = await getProject(p.id);
          full.name = name;
          await saveProject(full);
          again();
        })),
        iconBtn('trash', `Delete ${p.name}`, () => dialog({
          title: 'Delete song?', confirm: 'Delete for good', cancel: 'Keep it', danger: true,
          body: h('div', { class: 'stack' }, h('p', {}, `"${p.name}" and its recordings will be removed from this browser.`),
            h('p', { class: 'hint' }, 'There is no trash folder, so this cannot be undone. To keep the sound, choose Keep it, open the song and export it first.')),
          onConfirm: async () => { await deleteProject(p.id); again(); },
        }))));
  };
  return showPage(root, { name: 'songs', active: '#/songs', title: 'My songs' },
    h('div', { class: 'page-head' }, h('h1', {}, 'My songs'), h('button', { class: 'btn primary', onclick: newSong }, icon('plus', 16), 'New song')),
    storeKind() === 'local' && h('p', { class: 'where' }, 'Kept in this browser on this computer. Export songs you want to keep safe elsewhere. ', h('a', { href: '#/guide/saving' }, 'How saving works')),
    projects.length ? h('div', { class: 'songs' }, projects.map(card))
      : h('div', { class: 'blank' }, h('p', {}, 'Nothing here yet.'), h('a', { class: 'btn big primary', href: '#/start' }, 'Make your first song')),
    h('h2', {}, 'Other ways to begin'),
    h('div', { class: 'ways' },
      h('a', { class: 'way', href: '#/start' }, icon('mic', 24), h('b', {}, 'Choose a first step'), h('span', {}, 'Record, make a beat, play an instrument or take a tour.')),
      h('button', { class: 'way', onclick: masterTrack }, icon('master', 24), h('b', {}, 'Master a track'), h('span', {}, 'Choose a finished mix and compare it before and after mastering.'))));
}
