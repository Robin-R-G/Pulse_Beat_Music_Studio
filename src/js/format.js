// How numbers are written everywhere in the app.

export const fmtDb = v => `${v >= .05 ? '+' : ''}${(Math.abs(v) < .05 ? 0 : +v).toFixed(1)} dB`;
export const fmtPct = v => `${Math.round(v * 100)}%`;
export const fmtPan = v => Math.abs(v) < .01 ? 'Centre' : `${Math.round(Math.abs(v) * 100)} ${v < 0 ? 'left' : 'right'}`;
