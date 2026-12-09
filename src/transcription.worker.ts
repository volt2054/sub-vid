import { pipeline } from "@huggingface/transformers";
import type { AutomaticSpeechRecognitionOutput } from "@huggingface/transformers";
import type { SpeechLanguage } from "./subtitles";
import * as ort from "onnxruntime-web/webgpu";
import { detectSpeakers } from "./speakers";
import type { DiarizationSegment } from "diarization-js";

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

export type TranscriptionRequest = {
    samples: Float32Array;
    model: "tiny" | "base";
    language: SpeechLanguage;
    speakers: boolean;
};

export type WorkerRequest =
    | ({type: "transcribe"} & TranscriptionRequest)
    | {type: "translate"; segments: string[]; language: SpeechLanguage};

export type TranscriptionMessage =
    | {type: "status"; text: string; progress?: number}
    | {type: "error"; text: string}
    | {type: "result"; result: AutomaticSpeechRecognitionOutput; turns?: DiarizationSegment[]; speakerError?: boolean}
    | {type: "translation"; segments: string[]};

function sendMessage(message: TranscriptionMessage) {
    self.postMessage(message);
}

function loadTranscribe(modelId: string, name: string) {
    return pipeline("automatic-speech-recognition", modelId, {
        progress_callback: (info) => {
            if(info.status === "progress_total") {
                sendMessage({type: "status", text: `Downloading Whisper ${name}... ${info.progress.toFixed(1)}%`, progress: info.progress});
            }
        }
    });
}

let transcriber: Awaited<ReturnType<typeof loadTranscribe>> | undefined;
let loadedModel: string | undefined;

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
            if(transcriber) {
                const previous = transcriber;
                transcriber = undefined;
                await previous.dispose();
            }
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
        const {samples, model, language, speakers} = event.data;
        const name = model === "base" ? "Base" : "Tiny";
        const modelId = `Xenova/whisper-${model}${language === "en" ? ".en" : ""}`;
        if(!transcriber || loadedModel !== modelId) {
            sendMessage({type: "status", text: `Loading Whisper ${name}...`});
            if(transcriber) {
                const previous = transcriber;
                transcriber = undefined;
                await previous.dispose();
            }
            transcriber = await loadTranscribe(modelId, name);
            loadedModel = modelId;
        }

        sendMessage({type: "status", text: `Transcribing with Whisper ${name}...`});
        let result = await transcriber(samples, {
            chunk_length_s: 30,
            return_timestamps: true,
            ...(language === "zh" ? {language: "chinese", task: "transcribe"} : {}),
        });
        if(speakers && result.text.trim()) {
            try {
                const turns = await detectSpeakers(samples, (text, progress) => {
                    sendMessage({type: "status", text, progress});
                });
                sendMessage({type: "result", result, turns});
            } catch (error) {
                console.error(error);
                sendMessage({type: "result", result, speakerError: true});
            }
        } else {
            sendMessage({type: "result", result});
        }
    } catch (error) {
        sendMessage({type: "error", text: error instanceof Error ? error.message : String(error)});
    }
});
