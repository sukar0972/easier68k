import { Worker } from 'node:worker_threads';

// Each worker may use up to 1 GB, so only a few run at once.
const MAX_WORKERS = 4;
let active = 0;

// Assembly is synchronous, so it runs off the HTTP event loop and can be stopped.
export function assembleInWorker(body, timeout = 15_000) {
  if (active >= MAX_WORKERS) {
    return Promise.reject(Object.assign(new Error('The assembler is busy. Try again shortly.'), { status: 503 }));
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./assembly-worker.js', import.meta.url), {
      workerData: body, resourceLimits: { maxOldGenerationSizeMb: 1024 },
    });
    active++;
    worker.once('exit', () => { active--; });
    const finish = (settle, value) => { clearTimeout(timer); worker.terminate(); settle(value); };
    const timer = setTimeout(() => finish(resolve, { ok: false, error: 'Assembly took too long and was stopped.' }), timeout);
    worker.once('message', result => finish(resolve, result));
    worker.once('error', error => finish(reject, error));
    worker.once('exit', code => finish(reject, new Error(`Assembler stopped with code ${code}.`)));
  });
}
