// Mix suggestions. Loudness is measured; the rest is a set of written rules, not a trained model.
// Nothing here changes a project: propose() only returns numbers for the user to look at.

export const ROLES = {
  vocal: 'Lead vocal', backing: 'Backing vocal', drums: 'Drums', bass: 'Bass', chords: 'Chords / keys',
  melody: 'Melody / lead', guitar: 'Guitar', other: 'Other',
};

// Loudness of each part relative to the lead vocal, in dB, and how far parts are spread.
export const GENRES = {
  pop: ['Pop', { drums: -1, bass: -3, chords: -7, melody: -5, guitar: -6, backing: -7, other: -7 }, .9],
  hiphop: ['Hip-hop / trap', { drums: 0, bass: -1, chords: -9, melody: -7, guitar: -8, backing: -7, other: -9 }, .8],
  rock: ['Rock', { drums: 0, bass: -3, chords: -6, melody: -4, guitar: -3, backing: -6, other: -7 }, 1.15],
  acoustic: ['Acoustic / singer-songwriter', { drums: -6, bass: -5, chords: -5, melody: -5, guitar: -4, backing: -7, other: -8 }, .7],
  electronic: ['Electronic / dance', { drums: 1, bass: -1, chords: -5, melody: -3, guitar: -6, backing: -6, other: -6 }, 1.2],
  rnb: ['R&B / soul', { drums: -2, bass: -2, chords: -7, melody: -6, guitar: -7, backing: -5, other: -8 }, 1],
  lofi: ['Lo-fi', { drums: -2, bass: -3, chords: -3, melody: -3, guitar: -4, backing: -5, other: -6 }, .8],
};

const ROLE_WORDS = [
  ['backing', /\b(backing|background|harmon(y|ies)|choir|bgv|adlibs?|ad-libs?|doubles?)\b/],
  ['bass', /\b(bass(line)?|808s?|sub|low end)\b/],
  ['drums', /\b(drums?|beats?|kicks?|snares?|hats?|hi-?hats?|percussion|perc|rhythm section)\b/],
  ['guitar', /\b(guitars?|gtrs?|strat|acoustic)\b/],
  ['vocal', /\b(vocals?|vox|voices?|sing(er|ing)?|rap(per|ping)?|lead vocals?|verse|hook)\b/],
  ['chords', /\b(chords?|keys|pianos?|rhodes|pads?|organs?|strings|epiano)\b/],
  ['melody', /\b(melod(y|ies)|leads?|arps?|plucks?|bells?|flutes?|synths?|top ?line)\b/],
];

export function guessRole(track) {
  const name = track.name.toLowerCase();
  for (const [role, re] of ROLE_WORDS) if (re.test(name)) return role;
  if (track.type === 'drums' || track.type === 'sampler') return 'drums';
  if (track.type === 'audio') return 'vocal';
  return { bass: 'bass', sub: 'bass', lead: 'melody', pluck: 'melody', bell: 'melody' }[track.instrument] ?? (/bass/i.test(track.instrument) ? 'bass' : 'chords');
}

// ── Instructions ─────────────────────────────────────────────────────

const ACTIONS = [
  ['space', /\b(space|room to breathe|breathe|breathing room|separation)\b/],
  ['reverbUp', /\b(more|add( some)?|extra) (reverb|echo|ambience)\b|\b(wetter|spacious)\b/],
  ['reverbDown', /\b(less|no|remove( the)?|reduce( the)?) (reverb|echo|ambience)\b|\b(drier|dryer|dry)\b/],
  ['bright', /\b(brighter|crisper|clearer|sparkle|more (treble|highs|presence|air))\b/],
  ['warm', /\b(warmer|darker|mellower|less (harsh|treble|highs))\b/],
  ['wide', /\b(wider|wide|spread|stereo)\b/], ['narrow', /\b(narrower|narrow|mono)\b/],
  ['left', /\bleft\b/], ['right', /\bright\b/], ['centre', /\b(cent(er|re)d?|middle)\b/],
  ['down', /\b(quieter|softer|lower|down|back|behind|less|reduce|turn down|pull back|tuck|bury|too loud|too much|smaller)\b/],
  ['up', /\b(louder|up|forward|front|boost|raise|more|higher|bigger|stronger|bring out|stand out|too quiet|hear|emphasi[sz]e|focus on|upfront)\b/],
];
const amountOf = s => /\b(a (little|bit|touch)|slightly|subtly|gently|just)\b/.test(s) ? .5 : /\b(a lot|much|way|very|really|far)\b/.test(s) ? 1.7 : 1;

/**
 * Reads a short instruction by looking for known words. Returns what it understood and, honestly,
 * the pieces it did not.
 */
export function parseInstruction(text, tracks) {
  const steps = [], missed = [];
  let lastTargets = null, lastAction = null, lastAmount = 1;
  for (const raw of text.toLowerCase().replace(/r&b/g, 'rnb').split(/[,.;\n]+|\band then\b|\bthen\b|\bbut\b|\band\b|&/)) {
    const part = raw.trim();
    if (!part) continue;
    const named = tracks.filter(t => t.name.trim().length > 2 && part.includes(t.name.trim().toLowerCase())).map(t => t.id);
    let rest = part;
    const roles = [];
    for (const [role, re] of ROLE_WORDS) if (re.test(rest)) { roles.push(role); rest = rest.replace(re, ' '); }
    let targets = named.length ? { ids: named } : roles.length ? { roles } : /\b(everything|all|whole mix|the mix|instruments|rest)\b/.test(part) ? { all: true, instruments: /\b(instruments|rest)\b/.test(part) } : null;
    let action = ACTIONS.find(([, re]) => re.test(rest))?.[0] ?? null;
    if (!targets && !action) { missed.push(raw.trim()); continue; }
    const amount = action ? amountOf(part) : lastAmount;
    if (targets && !action) action = lastAction;      // "bring up the vocals and drums"
    else if (action && !targets) targets = lastTargets; // "make the vocals louder and wider"
    if (!targets || !action) { missed.push(raw.trim()); lastTargets = targets ?? lastTargets; continue; }
    steps.push({ action, targets, amount, text: raw.trim() });
    lastTargets = targets; lastAction = action; lastAmount = amount;
  }
  return { steps, missed };
}

// ── Proposal ─────────────────────────────────────────────────────────

const db = v => 10 ** (v / 20), clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const SPREAD = [-.35, .35, -.6, .6, -.2, .2, -.75, .75];

/**
 * parts: [{ id, name, role, lufs, volume, pan }], lufs measured with the fader at 100% and pan centred.
 * Returns a suggestion per track: { id, volume, pan, effect, why }.
 */
export function propose(parts, genre, instruction = { steps: [] }, { balance = true } = {}) {
  const [, levels, width] = GENRES[genre];
  const heard = parts.filter(p => Number.isFinite(p.lufs)), count = {};
  for (const p of heard) count[p.role] = (count[p.role] ?? 0) + 1;
  let side = 0;
  const out = parts.map(p => {
    const o = { id: p.id, gain: 20 * Math.log10(Math.max(p.volume, .001)), pan: p.pan, effect: null, why: [] };
    if (!Number.isFinite(p.lufs)) { o.silent = true; o.why.push('No sound to measure'); return o; }
    if (!balance) return o;
    // Several tracks in one role share that role's loudness. The vocal sits at -20 LUFS, leaving headroom.
    o.gain = -20 + (levels[p.role] ?? 0) - 10 * Math.log10(count[p.role]) * .8 - p.lufs;
    const centred = ['vocal', 'bass', 'drums'].includes(p.role) && (p.role !== 'vocal' || count.vocal === 1);
    o.pan = centred ? 0 : SPREAD[side++ % SPREAD.length] * width;
    o.why.push(`${ROLES[p.role]} level for this style`, centred ? 'kept in the centre' : 'moved aside to leave the centre free');
    return o;
  });

  const at = (o, i) => parts[i];
  for (const { action, targets, amount } of instruction.steps) {
    const hit = o => {
      const p = at(o, out.indexOf(o));
      if (targets.ids) return targets.ids.includes(p.id);
      if (targets.roles) return targets.roles.includes(p.role);
      return !targets.instruments || !['vocal', 'backing'].includes(p.role);
    };
    let next = 0; // centred tracks move out to alternate sides
    for (const o of out) {
      if (o.silent) continue;
      const on = hit(o);
      if (action === 'space') {
        if (on || targets.all) continue;
        o.gain -= 1.5 * amount;
        const p = at(o, out.indexOf(o));
        if (!['vocal', 'bass', 'drums'].includes(p.role)) o.pan = clamp((Math.abs(o.pan) > .05 ? o.pan : next++ % 2 ? .3 : -.3) * (1 + .5 * amount), -.9, .9);
        o.why.push('eased back to make space');
        continue;
      }
      if (!on) continue;
      const say = { up: 'raised as asked', down: 'lowered as asked', wide: 'spread wider', narrow: 'brought inwards', left: 'moved left', right: 'moved right', centre: 'centred' }[action];
      if (action === 'up') o.gain += 3 * amount;
      if (action === 'down') o.gain -= 3 * amount;
      if (action === 'wide') { if (Math.abs(o.pan) < .05) o.effect = ['widener', { width: 1 + .4 * amount, spread: .3 * amount }, 'Stereo Widener']; else o.pan = clamp(o.pan * (1 + .6 * amount), -1, 1); }
      if (action === 'narrow') o.pan *= 1 - Math.min(.9, .6 * amount);
      if (action === 'left') o.pan = -Math.min(1, .45 * amount);
      if (action === 'right') o.pan = Math.min(1, .45 * amount);
      if (action === 'centre') o.pan = 0;
      if (action === 'reverbUp') o.effect = ['reverb', { type: 'plate', mix: Math.min(.5, .18 * amount), decay: 1.8 }, 'Reverb'];
      if (action === 'reverbDown') o.effect = ['dereverb', { amount: Math.min(.9, .5 * amount) }, 'De-Reverb'];
      if (action === 'bright') o.effect = ['presence', { amount: Math.min(1, .45 * amount) }, 'Presence'];
      if (action === 'warm') o.effect = ['warmth', { amount: Math.min(1, .5 * amount) }, 'Warmth'];
      if (say) o.why.push(say);
    }
  }
  // Faders stop at 125%. When one would need more, everything comes down together, keeping the balance.
  const top = Math.max(-Infinity, ...out.filter(o => !o.silent).map(o => o.gain)), over = Math.max(0, top - 20 * Math.log10(1.2));
  return out.map(({ gain, ...o }) => ({ ...o, volume: o.silent ? parts.find(p => p.id === o.id).volume : clamp(Math.round(db(gain - over) * 100) / 100, .02, 1.25), pan: Math.round(o.pan * 100) / 100 }));
}
