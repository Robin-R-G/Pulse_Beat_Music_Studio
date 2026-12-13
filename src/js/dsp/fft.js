// In-place complex FFT and a streaming short-time Fourier transform.
// These files use no browser APIs, so worklets, workers and tests can all import them.

export class FFT {
  constructor(n) {
    this.n = n;
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos(2 * Math.PI * i / n);
      this.sin[i] = Math.sin(2 * Math.PI * i / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & 1 << b) r |= 1 << bits - 1 - b;
      this.rev[i] = r;
    }
  }

  forward(re, im) {
    const { n, cos, sin, rev } = this;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tr = re[b] * cos[k] + im[b] * sin[k];
          const ti = im[b] * cos[k] - re[b] * sin[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  }

  inverse(re, im) {
    this.forward(im, re);
    for (let i = 0; i < this.n; i++) { re[i] /= this.n; im[i] /= this.n; }
  }
}

export const hann = n => Float64Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / n));

/**
 * Streaming STFT with 75% overlap. `onFrame(spectra, index)` may change bins 0..size/2 of each
 * channel's { re, im }; the negative frequencies are rebuilt. Output is delayed by `size` samples.
 */
export class Stft {
  constructor(size, channels, onFrame) {
    this.size = size;
    this.hop = size / 4;
    this.fft = new FFT(size);
    this.win = hann(size).map(Math.sqrt);
    this.onFrame = onFrame;
    this.ch = Array.from({ length: channels }, () => ({
      inp: new Float64Array(size), out: new Float64Array(size), re: new Float64Array(size), im: new Float64Array(size),
    }));
    this.fill = 0;
    this.index = 0;
  }

  process(inputs, outputs, length) {
    const { size, hop } = this;
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < this.ch.length; c++) {
        this.ch[c].inp[size - hop + this.fill] = inputs[c][i];
        outputs[c][i] = this.ch[c].out[this.fill];
      }
      if (++this.fill === hop) { this.fill = 0; this._frame(); }
    }
  }

  _frame() {
    const { size, hop, win, fft } = this, half = size / 2;
    for (const c of this.ch) {
      for (let i = 0; i < size; i++) { c.re[i] = c.inp[i] * win[i]; c.im[i] = 0; }
      c.inp.copyWithin(0, hop);
      fft.forward(c.re, c.im);
    }
    this.onFrame(this.ch, this.index++);
    for (const c of this.ch) {
      c.im[0] = c.im[half] = 0;
      for (let i = 1; i < half; i++) { c.re[size - i] = c.re[i]; c.im[size - i] = -c.im[i]; }
      fft.inverse(c.re, c.im);
      c.out.copyWithin(0, hop);
      c.out.fill(0, size - hop);
      for (let i = 0; i < size; i++) c.out[i] += c.re[i] * win[i] * .5;
    }
  }
}

/** Runs a whole recording through an Stft and removes the delay. */
export function runStft(channels, size, onFrame, progress) {
  const n = channels[0].length, out = channels.map(() => new Float32Array(n));
  const stft = new Stft(size, channels.length, onFrame);
  const block = size, inp = channels.map(() => new Float32Array(block)), tmp = channels.map(() => new Float32Array(block));
  for (let at = 0; at < n + size; at += block) {
    channels.forEach((d, c) => { inp[c].fill(0); if (at < n) inp[c].set(d.subarray(at, Math.min(n, at + block))); });
    stft.process(inp, tmp, block);
    const to = at - size;
    if (to >= 0) out.forEach((o, c) => o.set(tmp[c].subarray(0, Math.min(block, n - to)), to));
    if (progress && at % (block * 32) === 0) progress(Math.min(1, at / n));
  }
  return out;
}
