# Editing the landing page, lessons and guide

All text lives in `src/js/content/`. Pages, in-studio help and the printed guide read the same data, so you change a description once.

| File | Holds |
| --- | --- |
| `site.js` | Landing page: steps, feature list, facts, and the choices on Get started |
| `guide.js` | Guidebook pages, what each control does, effect settings, shortcuts, what is not included |
| `lessons.js` | The tour, the nine course lessons and the task lessons |
| `glossary.js` | Plain definitions of music words |
| `lists.js` | Effects, presets, instruments, loops and formats, built from the app's own data |

## Two kinds of markup

- `[[Mixer]]` is a label exactly as it appears in the studio.
- `{{reverb}}` or `{{reverb|a room sound}}` is a glossary word. It opens a short definition.

## When you change the studio

1. **Renamed a button:** run `npm test`. It lists every guide page and lesson that still uses the old name.
2. **New control:** add a row to `controls` in its guide page: `['Label', 'What it does']`. A third value is a pattern for controls whose name changes, such as `'^Stop$'`. "What is this?" then explains it too.
3. **New effect setting:** add it to `FX_SETTINGS`. The tests fail until you do.
4. **New tool tab:** add a guide page with `tab: '<id>'` and at least one lesson.
5. **Removed a feature:** delete its text, and add it to the `missing` page if people may look for it.

## Writing a lesson step

```js
{ text: 'Open [[Mixer]].', at: 'tab:mixer', when: s => s.tab === 'mixer' }
```

- `at` is what to mark: `@Name` for a control by its label, `#Title` for a card by its heading, `tab:<id>`, or a CSS selector. `a | b` falls back to `b`.
- `when` becomes true once the step is done. `watch` returns a value, and the step is done when that value changes. Leave both out for a step that is only read.
- `needs` on the lesson (`sound`, `notes` or `audio`) offers practice material when the song has none.

The tests check names, links and completeness. They cannot tell whether an explanation is right, so try a changed lesson in the studio once.
