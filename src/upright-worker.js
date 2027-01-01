import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';
import * as ort from 'onnxruntime-web/wasm';
import sharp from 'sharp';

// What the model was trained with.
const SIZE = 384;
const MARGIN = 16;
const MEAN = [0.485, 0.456, 0.406];
const DEVIATION = [0.229, 0.224, 0.225];

const binary = readFileSync(createRequire(import.meta.url).resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm'));
ort.env.wasm.wasmBinary = binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength);
// More threads fail to start in Node, and one leaves the Raspberry Pi room for everything else.
ort.env.wasm.numThreads = 1;
const session = await ort.InferenceSession.create(readFileSync(workerData));

// The clockwise quarter turns this picture needs, in the model's opinion.
async function judge(picture) {
  const pixels = await sharp(picture).toColourspace('srgb').removeAlpha().raw().toBuffer();
  const input = new Float32Array(3 * SIZE * SIZE);
  for (let index = 0; index < SIZE * SIZE; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      input[channel * SIZE * SIZE + index] = (pixels[index * 3 + channel] / 255 - MEAN[channel]) / DEVIATION[channel];
    }
  }
  const output = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) });
  const scores = Array.from(output[session.outputNames[0]].data);
  return scores.indexOf(Math.max(...scores));
}

parentPort.on('message', async (file) => {
  try {
    const picture = await sharp(file)
      .resize(SIZE + 2 * MARGIN, SIZE + 2 * MARGIN, { fit: 'fill' })
      .extract({ left: MARGIN, top: MARGIN, width: SIZE, height: SIZE })
      .png().toBuffer();
    const turns = await judge(picture);
    // Turned only if the result then also looks upright, because a wrong turn is worse than a missed one.
    const sure = turns === 0 || await judge(await sharp(picture).rotate(turns * 90).png().toBuffer()) === 0;
    parentPort.postMessage({ turns: sure ? turns : 0 });
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
});
