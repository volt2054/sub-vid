import { pipeline } from "@huggingface/transformers";
import type { AutomaticSpeechRecognitionOutput } from "@huggingface/transformers";

export type TranscriptionRequest = {
    samples: Float32Array;
    model: "tiny" | "base";
};

export type TranscriptionMessage =
    | {type: "status" | "error"; text: string}
    | {type: "result"; result: AutomaticSpeechRecognitionOutput};

function sendMessage(message: TranscriptionMessage) {
    self.postMessage(message);
}

function loadTranscribe(model: TranscriptionRequest["model"], name: string) {
    return pipeline("automatic-speech-recognition", `Xenova/whisper-${model}.en`, {
        progress_callback: (info) => {
            if(info.status === "progress_total") {
                sendMessage({type: "status", text: `Downloading Whisper ${name}... ${info.progress.toFixed(1)}%`});
            }
        }
    });
}

let transcriber: Awaited<ReturnType<typeof loadTranscribe>> | undefined;
let loadedModel: TranscriptionRequest["model"] | undefined;

self.addEventListener("message", async (event: MessageEvent<TranscriptionRequest>) => {
    const {samples, model} = event.data;
    const name = model === "base" ? "Base" : "Tiny";
    try {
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
