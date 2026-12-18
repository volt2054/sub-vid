import * as ort from "onnxruntime-web/webgpu";

export type SpeechSegment = {
  startSample: number;
  endSample: number;
  startSec: number;
  endSec: number;
};

const MODEL_URL = "https://huggingface.co/onnx-community/silero-vad/resolve/main/onnx/model.onnx";
const SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 512;
const CONTEXT_SAMPLES = 64;
const INPUT_SAMPLES = CONTEXT_SAMPLES + FRAME_SAMPLES;
const STATE_SAMPLES = 2 * 1 * 128;
const SPEECH_THRESHOLD = 0.5;
const SILENCE_THRESHOLD = 0.35;
const MIN_SPEECH_SAMPLES = 4_000;
const MIN_SILENCE_SAMPLES = 4_800;
const PAD_SAMPLES = 3_200;
const MAX_WINDOW_SAMPLES = 28 * SAMPLE_RATE;

async function modelBytes() {
  const cache = await caches.open("subvid-vad-models").catch(() => undefined);
  const stored = await cache?.match(MODEL_URL);
  if(stored) return new Uint8Array(await stored.arrayBuffer());
  const response = await fetch(MODEL_URL);
  if(!response.ok) throw new Error("Couldn't load the voice detection model.");
  await cache?.put(MODEL_URL, response.clone()).catch(() => {});
  return new Uint8Array(await response.arrayBuffer());
}

export function buildFixedWindows(totalSamples: number, windowSec = 28, sampleRate = SAMPLE_RATE) {
  if(totalSamples <= 0) return [];
  const size = Math.max(1, Math.round(windowSec * sampleRate));
  const windows: SpeechSegment[] = [];
  for(let start = 0; start < totalSamples; start += size) {
    const end = Math.min(totalSamples, start + size);
    windows.push({startSample: start, endSample: end, startSec: start / sampleRate, endSec: end / sampleRate});
  }
  return windows;
}

export function packWindows(spans: [number, number][], totalSamples: number) {
  const padded: [number, number][] = spans.map(([start, end]) => [
    Math.max(0, start - PAD_SAMPLES),
    Math.min(totalSamples, end + PAD_SAMPLES),
  ]);
  const merged: [number, number][] = [];
  for(const [rawStart, rawEnd] of padded) {
    const last = merged[merged.length - 1];
    if(last && rawStart <= last[1] && rawEnd - last[0] <= MAX_WINDOW_SAMPLES) {
      last[1] = Math.max(last[1], rawEnd);
      continue;
    }
    const start = last ? Math.max(rawStart, last[1]) : rawStart;
    if(rawEnd > start) merged.push([start, rawEnd]);
  }

  const windows: SpeechSegment[] = [];
  for(const [start, end] of merged) {
    for(let offset = start; offset < end; offset += MAX_WINDOW_SAMPLES) {
      const windowEnd = Math.min(end, offset + MAX_WINDOW_SAMPLES);
      windows.push({
        startSample: offset,
        endSample: windowEnd,
        startSec: offset / SAMPLE_RATE,
        endSec: windowEnd / SAMPLE_RATE,
      });
    }
  }
  return windows.sort((a, b) => a.startSample - b.startSample);
}

export async function detectSpeechSegments(
  samples: Float32Array,
  update?: (text: string, progress?: number) => void,
): Promise<SpeechSegment[]> {
  if(samples.length < FRAME_SAMPLES) return [];
  update?.("Loading voice detection model...");
  const session = await ort.InferenceSession.create(await modelBytes(), {executionProviders: ["wasm"]});
  try {
    const inputName = session.inputNames.find(name => name.includes("input")) ?? "input";
    const stateName = session.inputNames.find(name => name.includes("state")) ?? "state";
    const srName = session.inputNames.find(name => name === "sr") ?? "sr";
    const probName = session.outputNames[0] ?? "output";
    const nextStateName = session.outputNames[1] ?? "stateN";

    const sr = new ort.Tensor("int64", BigInt64Array.from([BigInt(SAMPLE_RATE)]), [1]);
    const frameInput = new Float32Array(INPUT_SAMPLES);
    const context = new Float32Array(CONTEXT_SAMPLES);
    let state: ort.Tensor = new ort.Tensor("float32", new Float32Array(STATE_SAMPLES), [2, 1, 128]);

    const totalFrames = Math.ceil(samples.length / FRAME_SAMPLES);
    const probabilities: number[] = [];
    for(let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      const offset = frameIndex * FRAME_SAMPLES;
      const frameEnd = Math.min(offset + FRAME_SAMPLES, samples.length);
      frameInput.fill(0);
      frameInput.set(context, 0);
      frameInput.set(samples.subarray(offset, frameEnd), CONTEXT_SAMPLES);

      const outputs = await session.run({
        [inputName]: new ort.Tensor("float32", frameInput, [1, INPUT_SAMPLES]),
        [stateName]: state,
        [srName]: sr,
      });
      probabilities.push(Number((outputs[probName].data as Float32Array)[0] ?? 0));
      state = outputs[nextStateName];
      context.set(frameInput.subarray(FRAME_SAMPLES, INPUT_SAMPLES));

      if(frameIndex % 32 === 0 || frameIndex === totalFrames - 1) {
        update?.("Detecting speech...", Math.min(100, ((frameIndex + 1) / totalFrames) * 100));
      }
    }

    const spans: [number, number][] = [];
    let speechStart: number | undefined;
    let lastSpeechSample = 0;
    let silenceSamples = 0;
    for(const [frameIndex, probability] of probabilities.entries()) {
      const frameStart = frameIndex * FRAME_SAMPLES;
      const frameEnd = Math.min(frameStart + FRAME_SAMPLES, samples.length);
      if(speechStart === undefined) {
        if(probability >= SPEECH_THRESHOLD) {
          speechStart = frameStart;
          lastSpeechSample = frameEnd;
          silenceSamples = 0;
        }
        continue;
      }
      if(probability >= SILENCE_THRESHOLD) {
        lastSpeechSample = frameEnd;
        silenceSamples = 0;
        continue;
      }
      silenceSamples += frameEnd - frameStart;
      if(silenceSamples >= MIN_SILENCE_SAMPLES) {
        if(lastSpeechSample - speechStart >= MIN_SPEECH_SAMPLES) spans.push([speechStart, lastSpeechSample]);
        speechStart = undefined;
        silenceSamples = 0;
      }
    }
    if(speechStart !== undefined && lastSpeechSample - speechStart >= MIN_SPEECH_SAMPLES) {
      spans.push([speechStart, lastSpeechSample]);
    }

    return packWindows(spans, samples.length);
  } finally {
    await session.release();
  }
}
