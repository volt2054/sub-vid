import { pipeline } from "@huggingface/transformers";
import type { AutomaticSpeechRecognitionOutput } from "@huggingface/transformers";

export type TranscriptionRequest = {
    samples: Float32Array;
    model: "tiny" | "base";
};

export type WorkerRequest =
    | ({type: "transcribe"} & TranscriptionRequest)
    | {type: "translate"; segments: string[]};

export type TranscriptionMessage =
    | {type: "status"; text: string; progress?: number}
    | {type: "error"; text: string}
    | {type: "result"; result: AutomaticSpeechRecognitionOutput}
    | {type: "translation"; segments: string[]};

function sendMessage(message: TranscriptionMessage) {
    self.postMessage(message);
}

function loadTranscribe(model: TranscriptionRequest["model"], name: string) {
    return pipeline("automatic-speech-recognition", `Xenova/whisper-${model}.en`, {
        progress_callback: (info) => {
            if(info.status === "progress_total") {
                sendMessage({type: "status", text: `Downloading Whisper ${name}... ${info.progress.toFixed(1)}%`, progress: info.progress});
            }
        }
    });
}

let transcriber: Awaited<ReturnType<typeof loadTranscribe>> | undefined;
let loadedModel: TranscriptionRequest["model"] | undefined;

function loadTranslator() {
    return pipeline("translation", "Xenova/opus-mt-en-zh", {
        progress_callback: (info) => {
            if(info.status === "progress_total") {
                sendMessage({type: "status", text: `Downloading translation model... ${info.progress.toFixed(1)}%`, progress: info.progress});
            }
        }
    });
}

let translator: Awaited<ReturnType<typeof loadTranslator>> | undefined;

self.addEventListener("message", async (event: MessageEvent<WorkerRequest>) => {
    try {
        if(event.data.type === "translate") {
            if(transcriber) {
                const previous = transcriber;
                transcriber = undefined;
                await previous.dispose();
            }
            if(!translator) {
                sendMessage({type: "status", text: "Loading translation model..."});
                translator = await loadTranslator();
            }

            const segments = event.data.segments;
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
        const {samples, model} = event.data;
        const name = model === "base" ? "Base" : "Tiny";
        if(!transcriber || loadedModel !== model) {
            sendMessage({type: "status", text: `Loading Whisper ${name}...`});
            if(transcriber) {
                const previous = transcriber;
                transcriber = undefined;
                await previous.dispose();
            }
            transcriber = await loadTranscribe(model, name);
            loadedModel = model;
        }

        sendMessage({type: "status", text: `Transcribing with Whisper ${name}...`});
        let result = await transcriber(samples, {chunk_length_s: 30, return_timestamps: true});
        sendMessage({type: "result", result});
    } catch (error) {
        sendMessage({type: "error", text: error instanceof Error ? error.message : String(error)});
    }
});
