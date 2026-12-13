// Keeps the guide and the lessons true to the app: every control they name has to exist in the code
// of the studio, every link has to lead somewhere, and every effect setting has to be explained.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const SRC = new URL('../src/js/', import.meta.url);
const { GUIDE, GROUPS, FX_SETTINGS, SHORTCUTS } = await import(new URL('content/guide.js', SRC));
const { LESSONS, LESSON_GROUPS, TOUR, COURSE } = await import(new URL('content/lessons.js', SRC));
const { GLOSSARY } = await import(new URL('content/glossary.js', SRC));
const { TOOLS, PATH, FACTS, STARTS } = await import(new URL('content/site.js', SRC));
const { EFFECTS } = await import(new URL('effects.js', SRC));

// The studio's own code, without the pages and content that are being checked.
const files = ['', 'panels/', 'learn/', 'services/', 'pages/'].flatMap(d => readdirSync(new URL(d || '.', SRC)).filter(f => f.endsWith('.js')).map(f => d + f)).filter(f => !/^pages\/(landing|learn|guide|start|demo|shell)/.test(f));
const ui = files.map(f => readFileSync(new URL(f, SRC), 'utf8')).join('\n').replaceAll("\\'", "'");
const strings = new Set([...ui.matchAll(/(['"`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)].map(m => m[2].trim()));
const bare = s => s.replace(/ \([^)]*\)$/, '');
const shown = label => [...strings].some(s => s === label || bare(s) === label);

const texts = [];
const walk = (where, v) => { if (typeof v === 'string') texts.push([where, v]); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'at') walk(where, x); };
for (const e of GUIDE) walk(`guide ${e.id}`, { ...e, controls: e.controls?.map(c => c.slice(0, 2)) });
for (const l of [...LESSONS, TOUR]) walk(`lesson ${l.id}`, l);
walk('site', [TOOLS, PATH, FACTS, STARTS]);

test('every control that is named exists in the studio', () => {
  const missing = texts.flatMap(([where, t]) => [...t.matchAll(/\[\[(.+?)\]\]/g)].filter(m => !shown(m[1]) && !(m[1] === 'BPM' || /^\d\/\d$/.test(m[1]) && ui.includes('`${n}/4`'))).map(m => `${where}: ${m[1]}`));
  assert.deepEqual(missing, []);
});

test('every control a lesson points at by name exists', () => {
  const missing = [...LESSONS, TOUR].flatMap(l => l.steps.flatMap(s => (s.at ?? '').split(' | ').filter(a => /^[@#]/.test(a) && !shown(a.slice(1)) && a !== '#Part 1').map(a => `${l.id}: ${a}`)));
  assert.deepEqual(missing, []);
});

test('every glossary word exists', () => {
  const missing = texts.flatMap(([where, t]) => [...t.matchAll(/\{\{(.+?)\}\}/g)].map(m => m[1].split('|')[0]).filter(id => !GLOSSARY[id]).map(id => `${where}: ${id}`));
  assert.deepEqual(missing, []);
});

test('links between pages lead somewhere', () => {
  const guide = new Set(GUIDE.map(e => e.id)), lessons = new Set([...LESSONS, TOUR].map(l => l.id));
  for (const e of GUIDE) { assert.ok(GROUPS.some(g => g[0] === e.group), e.id); for (const id of e.lessons ?? []) assert.ok(lessons.has(id), `${e.id} -> ${id}`); }
  for (const l of LESSONS) { assert.ok(guide.has(l.guide), l.id); assert.ok(LESSON_GROUPS.some(g => g[0] === l.group), l.id); }
  for (const [, , list] of TOOLS) for (const t of list) assert.ok(guide.has(t[3]), t[1]);
  for (const f of FACTS) assert.ok(guide.has(f[2]), f[0]);
  for (const p of PATH) assert.ok(lessons.has(p[2]), p[0]);
  for (const s of STARTS) assert.ok(s.lesson === null || lessons.has(s.lesson), s.id);
});

test('each studio panel has one guide page and at least one lesson', () => {
  const tabs = [...readFileSync(new URL('studio.js', SRC), 'utf8').match(/const tabs = \{(.+)\};/)[1].matchAll(/(\w+): \[/g)].map(m => m[1]);
  assert.equal(tabs.length, 10);
  for (const t of tabs) {
    assert.equal(GUIDE.filter(e => e.tab === t).length, 1, t);
    assert.ok(GUIDE.find(e => e.tab === t).lessons?.length, t);
  }
});

test('lessons are complete', () => {
  assert.equal(COURSE.length, 9);
  for (const l of LESSONS) for (const k of ['title', 'what', 'why', 'practice', 'undo']) assert.ok(l[k]?.length > 10, `${l.id} has no ${k}`);
});

test('every effect setting is explained, and nothing else is', () => {
  const real = new Set(Object.values(EFFECTS).flatMap(e => Object.values(e.params).map(p => p.label)));
  assert.deepEqual([...real].filter(l => !FX_SETTINGS[l]), []);
  assert.deepEqual(Object.keys(FX_SETTINGS).filter(l => !real.has(l)), []);
});

test('the patterns that recognise controls are valid', () => {
  for (const e of GUIDE) for (const c of e.controls ?? []) for (const p of c.slice(2)) new RegExp(p);
  assert.ok(SHORTCUTS.length > 10);
});
