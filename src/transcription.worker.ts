import { pipeline } from "@huggingface/transformers";
import type { AutomaticSpeechRecognitionOutput } from "@huggingface/transformers";
import type { SpeechLanguage } from "./subtitles";
import * as ort from "onnxruntime-web/webgpu";
import { detectSpeakers } from "./speakers";
import type { DiarizationSegment } from "diarization-js";

type NavigatorWithGpu = Navigator & {
    gpu?: { requestAdapter(): Promise<unknown | null> };
};

let runtimeReady = false;

async function prepareRuntime() {
    if(import.meta.env.DEV || runtimeReady) return;
    const response = await fetch(new URL("onnx-runtime.wasm.gz", self.location.href));
    if(!response.ok || !response.body) throw new Error("Couldn't load the browser inference runtime.");
    const binary = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    ort.env.wasm.wasmPaths = undefined;
    ort.env.wasm.wasmBinary = binary;
    runtimeReady = true;
}

async function hasWebGpu() {
    try {
        const gpu = (navigator as NavigatorWithGpu).gpu;
        if(!gpu) return false;
        return Boolean(await gpu.requestAdapter());
    } catch {
        return false;
    }
}

export type InferenceDevice = "auto" | "webgpu" | "wasm";
export type ResolvedDevice = "webgpu" | "wasm";

export type TranscriptionRequest = {
    samples: Float32Array;
    model: "tiny" | "base";
    language: SpeechLanguage;
    speakers: boolean;
    device: InferenceDevice;
};

export type WorkerRequest =
    | ({type: "transcribe"} & TranscriptionRequest)
    | {type: "translate"; segments: string[]; language: SpeechLanguage};

export type TranscriptionMessage =
    | {type: "status"; text: string; progress?: number}
    | {type: "error"; text: string}
    | {type: "result"; result: AutomaticSpeechRecognitionOutput; turns?: DiarizationSegment[]; speakerError?: boolean; device: ResolvedDevice; elapsedMs: number}
    | {type: "translation"; segments: string[]};

function sendMessage(message: TranscriptionMessage) {
    self.postMessage(message);
}

function loadTranscribe(modelId: string, name: string, device: ResolvedDevice) {
    return pipeline("automatic-speech-recognition", modelId, {
        device,
        ...(device === "webgpu" ? {dtype: "fp32" as const} : {}),
        progress_callback: (info) => {
            if(info.status === "progress_total") {
                sendMessage({type: "status", text: `Downloading Whisper ${name}... ${info.progress.toFixed(1)}%`, progress: info.progress});
            }
        }
    });
}

type Transcriber = Awaited<ReturnType<typeof loadTranscribe>>;
const transcribers = new Map<string, Transcriber>();

async function disposeTranscribers() {
    for(const [key, instance] of transcribers) {
        transcribers.delete(key);
        await instance.dispose();
    }
}

async function getTranscriber(modelId: string, name: string, device: ResolvedDevice) {
    const key = `${modelId}:${device}`;
    const cached = transcribers.get(key);
    if(cached) return cached;
    await disposeTranscribers();
    sendMessage({type: "status", text: `Loading Whisper ${name}...`});
    const loaded = await loadTranscribe(modelId, name, device);
    transcribers.set(key, loaded);
    return loaded;
}

async function runWhisper(samples: Float32Array, modelId: string, name: string, language: SpeechLanguage, device: ResolvedDevice) {
    const transcriber = await getTranscriber(modelId, name, device);
    sendMessage({type: "status", text: `Transcribing with Whisper ${name}...`});
    const startedAt = performance.now();
    const result = await transcriber(samples, {
        chunk_length_s: 30,
        return_timestamps: true,
        ...(language === "zh" ? {language: "chinese", task: "transcribe"} : {}),
    });
    return {result, elapsedMs: Math.max(1, Math.round(performance.now() - startedAt))};
}

function loadTranslator(language: SpeechLanguage) {
    const model = language === "en" ? "opus-mt-en-zh" : "opus-mt-zh-en";
    return pipeline("translation", `Xenova/${model}`, {
        progress_callback: (info) => {
            if(info.status === "progress_total") {
                sendMessage({type: "status", text: `Downloading translation model... ${info.progress.toFixed(1)}%`, progress: info.progress});
            }
        }
    });
}

let translator: Awaited<ReturnType<typeof loadTranslator>> | undefined;
let translationLanguage: SpeechLanguage | undefined;

self.addEventListener("message", async (event: MessageEvent<WorkerRequest>) => {
    try {
        await prepareRuntime();
        if(event.data.type === "translate") {
            const {language, segments} = event.data;
            await disposeTranscribers();
            if(translator && translationLanguage !== language) {
                const previous = translator;
                translator = undefined;
                await previous.dispose();
            }
            if(!translator) {
                sendMessage({type: "status", text: "Loading translation model..."});
                translator = await loadTranslator(language);
                translationLanguage = language;
            }

            const translated: string[] = [];
            for(const segment of segments) {
                sendMessage({
                    type: "status",
                    text: `Translating subtitle ${translated.length + 1} of ${segments.length}...`,
                    progress: 100 * translated.length / segments.length,
                });
                const [result] = await translator(segment);
                const text = result?.translation_text.trim();
                if(!text) throw new Error("The translation model returned an empty subtitle");
                translated.push(text);
            }
            sendMessage({type: "translation", segments: translated});
            return;
        }

        if(translator) {
            const previous = translator;
            translator = undefined;
            await previous.dispose();
        }
        const {samples, model, language, speakers, device} = event.data;
        const name = model === "base" ? "Base" : "Tiny";
        const modelId = `Xenova/whisper-${model}${language === "en" ? ".en" : ""}`;
        let resolved: ResolvedDevice = "wasm";
        if(device !== "wasm") {
            if(await hasWebGpu()) resolved = "webgpu";
            else if(device === "webgpu") sendMessage({type: "status", text: "WebGPU unavailable, falling back to WebAssembly..."});
        }

        let result: AutomaticSpeechRecognitionOutput;
        let elapsedMs: number;
        try {
            ({result, elapsedMs} = await runWhisper(samples, modelId, name, language, resolved));
        } catch (error) {
            if(resolved !== "webgpu") throw error;
            console.error(error);
            await disposeTranscribers();
            sendMessage({type: "status", text: "WebGPU unavailable, falling back to WebAssembly..."});
            resolved = "wasm";
            ({result, elapsedMs} = await runWhisper(samples, modelId, name, language, resolved));
        }
        if(speakers && result.text.trim()) {
            try {
                const turns = await detectSpeakers(samples, (text, progress) => {
                    sendMessage({type: "status", text, progress});
                });
                sendMessage({type: "result", result, turns, device: resolved, elapsedMs});
            } catch (error) {
                console.error(error);
                sendMessage({type: "result", result, speakerError: true, device: resolved, elapsedMs});
            }
        } else {
            sendMessage({type: "result", result, device: resolved, elapsedMs});
        }
    } catch (error) {
        sendMessage({type: "error", text: error instanceof Error ? error.message : String(error)});
    }
});
