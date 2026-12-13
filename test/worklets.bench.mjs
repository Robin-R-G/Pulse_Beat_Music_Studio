// Cost of each live processor, as a share of real time on one core. Run: node test/worklets.bench.mjs
globalThis.sampleRate = 48000;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
globalThis.currentFrame = 0;
const reg = {};
globalThis.registerProcessor = (n, c) => { reg[n] = c; };
await import('../src/js/worklets.js');
const blocks = 48000 * 8 / 128, inp = Array.from({ length: 64 }, (_, b) => [0, 1].map(c => Float32Array.from({ length: 128 }, (_, i) => .3 * Math.sin((b * 128 + i) * .05) * Math.sin((b * 128 + i) * .003 + c))));
const cases = {
  dynamics: { threshold: -24, ratio: 4, attack: 8, release: 160, makeup: 4, mix: 1 },
  multiband: { xlow: 160, xhigh: 4000, ratio: 2, tlow: -24, tmid: -24, thigh: -30, glow: 0, gmid: 0, ghigh: 0, attack: 10, release: 150 },
  'colour sat': { mode: 'sat', drive: .2, mix: 1, tone: 20000 }, 'colour tape': { mode: 'tape', drive: .4, mix: 1, tone: 12000, wow: .2 }, 'colour idle': { mode: 'tape', drive: 0, mix: 0, tone: 20000 }, 'colour crush': { mode: 'crush', bits: 8, down: 4, mix: 1 },
  room: { type: 'hall', decay: 2 }, voice: { mode: 'tune', strength: 1, speed: 20, notes: Array(12).fill(true) }, dereverb: { amount: .5 }, octave: { ratio: 2 }, master: {}, meter: {},
};
for (const [name, p] of Object.entries(cases)) {
  const P = reg[`pulsar-${name.split(' ')[0]}`], n = new P({ processorOptions: { p } }), out = [[new Float32Array(128), new Float32Array(128)]];
  const params = Object.fromEntries((P.parameterDescriptors ?? []).map(d => [d.name, Float32Array.of(d.defaultValue)]));
  let t;
  for (let pass = 0; pass < 2; pass++) { t = performance.now(); for (let b = 0; b < blocks; b++) n.process([inp[b % 64]], out, params); }
  console.log(name.padEnd(14), `${((performance.now() - t) / 80).toFixed(2)}%`);
}
