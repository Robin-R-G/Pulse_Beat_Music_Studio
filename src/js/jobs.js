// Runs one job in a background worker. Cancelling ends the worker, so it stops at once.

export class Cancelled extends Error { name = 'Cancelled'; }

export function startJob(type, payload, onProgress) {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  let cancel;
  const promise = new Promise((resolve, reject) => {
    cancel = () => { worker.terminate(); reject(new Cancelled('Cancelled')); };
    worker.onmessage = ({ data }) => {
      if ('progress' in data) { onProgress?.(data.progress); return; }
      worker.terminate();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.result);
    };
    // A worker that runs out of memory or cannot load reports no useful message of its own.
    worker.onerror = e => { e.preventDefault(); worker.terminate(); reject(new Error(e.message || 'the processing stopped. The clip may be too long for this computer')); };
    worker.postMessage({ type, payload });
  });
  return { promise, cancel };
}
