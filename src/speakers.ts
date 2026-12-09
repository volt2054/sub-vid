import { DiarizationPipeline } from "diarization-js";
import type { OrtRuntime } from "diarization-js";
import * as ort from "onnxruntime-web/webgpu";

const modelRoot = "https://huggingface.co/briox/diarization-js-community-1/resolve/main";

async function modelFile(name: string) {
  const url = `${modelRoot}/${name}`;
  const cache = await caches.open("subvid-speaker-models").catch(() => undefined);
  const stored = await cache?.match(url);
  if(stored) return stored;
  const response = await fetch(url);
  if(!response.ok) throw new Error(`Couldn't load ${name}.`);
  await cache?.put(url, response.clone()).catch(() => {});
  return response;
}

export async function detectSpeakers(samples: Float32Array, update: (text: string, progress?: number) => void) {
  update("Loading speaker detection models...");
  const sessions: ort.InferenceSession[] = [];
  const runtime = {
    Tensor: ort.Tensor,
    InferenceSession: {
      async create(model: Uint8Array, options: ort.InferenceSession.SessionOptions) {
        const session = await ort.InferenceSession.create(model, options);
        sessions.push(session);
        return session;
      },
    },
  } as unknown as OrtRuntime;
  const [segmentation, embedding, plda] = await Promise.all([
    modelFile("segmentation-3.0.onnx").then(response => response.arrayBuffer()),
    modelFile("embedding-resnet34.onnx").then(response => response.arrayBuffer()),
    modelFile("plda-params-vbx.json").then(response => response.json()),
  ]);

  try {
    const pipeline = await DiarizationPipeline.create({
      ort: runtime,
      executionProviders: ["wasm"],
      segmentationModel: new Uint8Array(segmentation),
      embeddingModel: new Uint8Array(embedding),
      pldaParamsJson: plda,
    });
    const {result} = await pipeline.run(samples, 16_000, {
      onProgress: ({step, fraction}) => update(`Detecting speakers (${step})...`, fraction * 100),
    });
    return result.segments;
  } finally {
    await Promise.allSettled(sessions.map(session => session.release()));
  }
}
