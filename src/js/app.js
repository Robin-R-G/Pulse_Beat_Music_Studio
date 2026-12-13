// Entry point: decides which page is shown. The address after # says where you are, so links,
// reload and the back button work: #/ #/start #/songs #/learn #/guide #/song/<id>

import { h, askText, toast, pickFiles, dialog, MUSIC_FILES } from './ui.js';
import { listProjects, saveProject, deleteProject, createProject } from './storage.js';
import { Studio } from './studio.js';
import { landing } from './pages/landing.js';
import { start } from './pages/start.js';
import { songs } from './pages/songs.js';
import { learn } from './pages/learn.js';
import { guide } from './pages/guide.js';
import { loadProgress, progress, setProgress } from './learn/progress.js';
import { closeBubble } from './learn/text.js';

const root = document.getElementById('app');
let studio = null;
let leave = null;      // cleans up the page that is shown
let book = null;       // the open guidebook, so that moving inside it does not rebuild it
let after = null;      // what to do once the next song is open
let empty = null;      // a song made for a file that turned out to be unreadable
let queue = Promise.resolve();

const go = hash => { if (location.hash === hash) route(); else location.hash = hash; };

/** One change of page at a time: a song has to be saved and closed before the next thing opens. */
function route() {
  queue = queue.then(show).catch(err => {
    console.error(err);
    root.className = 'loading';
    root.replaceChildren(h('p', {}, `Pulse Beat could not show this page: ${err.message}`), h('a', { class: 'btn', href: '#/' }, 'Home page'));
  });
}

async function show() {
  const [page = '', at] = location.hash.replace(/^#\/?/, '').split('/');
  closeBubble();
  if (page === 'guide' && book) { book.show(at); return; }
  if (page === 'song' && studio?.project.id === at) { await ready(); return; }
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  leave?.();
  leave = book = null;
  if (studio) { const s = studio; studio = null; await s.close(); }
  if (empty) { await deleteProject(empty); empty = null; }
  await loadProgress();
  if (page === 'song') { await openStudio(at); return; }
  after = null;
  const shared = { at, openSong, newSong, masterTrack, startLesson, begin, again: route };
  if (page === 'start') start(root, shared);
  else if (page === 'songs') await songs(root, shared);
  else if (page === 'learn') learn(root, shared);
  else if (page === 'guide') { book = guide(root, shared); leave = book.leave; }
  else {
    const [last] = await listProjects();
    leave = landing(root, { ...shared, at: page === 'tools' ? 'tools' : null, last, openCopy: async p => { await saveProject(p); openSong(p.id); } });
  }
}

async function openStudio(id) {
  root.className = 'loading';
  root.replaceChildren(h('div', { class: 'spinner' }), h('p', {}, 'Opening…'));
  const next = new Studio(root, () => go('#/songs'));
  try {
    await next.open(id);
    studio = next;
    document.title = `${next.project.name} · Pulse Beat Music Studio`;
  } catch (err) {
    console.error(err);
    after = null;
    toast(`Could not open the song: ${err.message}`, 'error');
    location.replace('#/songs');
    return;
  }
  await ready();
}

/** Runs what was planned for this song, or greets someone who is here for the first time. */
async function ready() {
  const plan = after;
  after = null;
  if (plan) await plan(studio); else studio.coach.welcome();
}

function openSong(id, plan = null) { after = plan; go(`#/song/${id}`); }

function newSong() {
  askText('New song', 'Untitled song', 'Create', async name => {
    const p = createProject(name);
    await saveProject(p);
    openSong(p.id);
  });
}

/** A choice on the Get started page. */
async function begin({ id, lesson }, name) {
  const create = async plan => {
    const p = createProject(name);
    await saveProject(p);
    setProgress({ welcomed: true });
    openSong(p.id, plan);
  };
  if (id === 'import') { pickFiles(true, files => create(s => s.importFiles(files, null, 0)), MUSIC_FILES); return; }
  await create(s => {
    if (id !== 'tour') s.startWith(id);
    s.coach.start(lesson);
  });
}

/** Lessons started outside the studio need a song, and the learner decides which one. */
async function startLesson(id) {
  const all = await listProjects(), used = all.find(p => p.id === progress().song);
  const open = song => { setProgress({ song, welcomed: true }); openSong(song, s => s.coach.start(id, { resume: true })); };
  const fresh = async () => { const p = createProject('Practice song'); await saveProject(p); open(p.id); };
  if (used) { open(used.id); return; }
  if (!all.length) { await fresh(); return; }
  const pick = h('select', { 'aria-label': 'Song to practise in' }, h('option', { value: '' }, 'A new practice song'), all.map(p => h('option', { value: p.id }, p.name)));
  dialog({
    title: 'Where do you want to practise?', confirm: 'Open the studio',
    body: h('div', { class: 'stack' }, h('p', {}, 'Lessons change the song that is open. A new practice song keeps your other songs as they are.'), h('label', {}, 'Song', pick)),
    onConfirm: () => { if (pick.value) open(pick.value); else fresh(); },
  });
}

function masterTrack() {
  pickFiles(false, async files => {
    const p = createProject(files[0].name.replace(/\.[^.]+$/, '').slice(0, 60));
    await saveProject(p);
    openSong(p.id, async s => {
      await s.importFiles(files, null, 0);
      const [track] = s.project.tracks;
      if (!track) { empty = p.id; go('#/songs'); return; } // the file could not be read
      track.volume = 1; // a finished mix should reach the master at its own level
      s.commit();
      s.openTab('master');
    });
  });
}

const missing = [['AudioWorkletNode', 'audio processing'], ['OfflineAudioContext', 'exporting'], ['indexedDB', 'saving songs'], ['Worker', 'background processing']].filter(([k]) => !(k in window)).map(([, name]) => name);

// Asks the browser not to evict recordings when disk space runs low.
navigator.storage?.persist?.();
if (missing.length) {
  root.className = 'loading';
  root.replaceChildren(h('p', {}, `This browser does not support ${missing.join(', ')}. Please use a current version of Chrome, Edge or Firefox.`));
} else {
  window.addEventListener('hashchange', route);
  route();
}
