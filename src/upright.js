import { Worker } from 'node:worker_threads';

const WORKER = new URL('./upright-worker.js', import.meta.url);

// Recognises scans and other photos that lie on their side. `model` is the path of
// https://github.com/duartebarbosadev/deep-image-orientation-detection as ONNX.
export function createUprightJudge(model, script = WORKER) {
  let worker = null;
  // The photo being judged: { resolve, reject }.
  let waiting = null;

  function settle(how, value) {
    const { [how]: finish } = waiting ?? {};
    waiting = null;
    finish?.(value);
  }

  function start() {
    const started = new Worker(script, { workerData: model });
    const stopped = (error) => {
      // Put to rest on purpose, or already reported.
      if (worker !== started) return;
      worker = null;
      settle('reject', Object.assign(error, { stopped: true }));
    };
    started.on('message', ({ turns, error }) => (error ? settle('reject', new Error(error)) : settle('resolve', turns)));
    started.on('error', stopped);
    started.on('exit', () => stopped(new Error('the orientation model stopped')));
    return started;
  }

  return {
    // Resolves to the clockwise quarter turns (0-3) a photo needs. Takes seconds on a Raspberry Pi. One at a time.
    // An error with `stopped` is about the model, not about this photo.
    judge(file) {
      return new Promise((resolve, reject) => {
        waiting = { resolve, reject };
        worker ??= start();
        worker.postMessage(file);
      });
    },
    // Frees about 300 MB. The next photo loads the model again.
    async rest() {
      const stopping = worker;
      worker = null;
      await stopping?.terminate();
    },
  };
}
