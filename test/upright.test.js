import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUprightJudge } from '../src/upright.js';

// Stands in for the real worker, whose model is too large for the repository.
const script = new URL(`data:text/javascript,${encodeURIComponent(`
  import { parentPort, workerData } from 'node:worker_threads';
  if (workerData === 'broken') throw new Error('no model');
  parentPort.on('message', (file) => {
    if (file === 'crash') process.exit(1);
    parentPort.postMessage(file === 'unreadable' ? { error: 'unreadable' } : { turns: Number(file) });
  });
`)}`);

test('judges one photo after another, also after an unreadable one, a crash and a rest', { timeout: 10_000 }, async () => {
  const judge = createUprightJudge('model', script);
  assert.equal(await judge.judge('3'), 3);
  assert.equal(await judge.judge('0'), 0);
  await assert.rejects(judge.judge('unreadable'), (error) => !error.stopped);
  assert.equal(await judge.judge('1'), 1);
  await assert.rejects(judge.judge('crash'), { stopped: true });
  assert.equal(await judge.judge('2'), 2);
  await judge.rest();
  assert.equal(await judge.judge('1'), 1);
  await judge.rest();
});

test('says when the model itself does not work', { timeout: 10_000 }, async () => {
  await assert.rejects(createUprightJudge('broken', script).judge('1'), { stopped: true, message: 'no model' });
});
