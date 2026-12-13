# Connecting a melody performance service

The **Perform** tab shapes melodies with built-in musical rules. No trained model is included. If you
run one, wrap it in a small web service and enter its address under **Perform → Method → Connect a service**.

## `GET /capabilities`

```json
{ "name": "My performer", "perform": ["faithful", "variation"] }
```

## `POST /perform`

JSON in:

```json
{
  "source": [{ "p": 60, "t": 0, "d": 1, "v": 0.8 }],
  "mode": "faithful",
  "controls": { "phrasing": 0.7, "dynamics": 0.5, "timing": 0.3, "articulation": 0.6, "vibrato": 0.5, "slides": 0.3 },
  "variation": 0.5, "seed": 1, "instrument": "strings",
  "song": { "bpm": 100, "beatsPerBar": 4, "key": { "root": 0, "scale": "major" } }
}
```

`p` is the MIDI pitch, `t` the start and `d` the length in beats, `v` the strength from 0 to 1.

JSON out: `{ "notes": [...] }` in the same form. A note may also have `x` with any of `vib` (cents),
`delay` (seconds), `rate` (Hz), `from` (semitones to slide in from), `glide` (seconds), `soft` (0 to 1)
and `swell` (-1 to 1).

Pulse Beat checks the answer. Every source note must still be there, with the same pitch and within a
quarter beat of its place, and `faithful` may not add notes. Otherwise the result is refused.

The service must allow requests from `http://localhost:3000` (`Access-Control-Allow-Origin` and
`Access-Control-Allow-Headers: Content-Type`, also for `OPTIONS`). With an address on another computer,
your notes are sent there.
