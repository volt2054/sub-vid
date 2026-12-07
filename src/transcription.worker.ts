import { pipeline } from "@huggingface/transformers";
import type { AutomaticSpeechRecognitionOutput } from "@huggingface/transformers";

export type TranscriptionMessage =
    | {type: "status" | "error"; text: string}
    | {type: "result"; result: AutomaticSpeechRecognitionOutput};

function sendMessage(message: TranscriptionMessage) {
    self.postMessage(message);
}

function loadTranscribe() {
    return pipeline("automatic-speech-recognition", "Xenova/whisper-tiny.en", {
        progress_callback: (info) => {
            if(info.status === "progress_total") {
                sendMessage({type: "status", text: `Downloading Whisper... ${info.progress.toFixed(1)}%`});
            }
        }
    });
}

let transcriberPromise: ReturnType<typeof loadTranscribe> | undefined;

self.addEventListener("message", async (event: MessageEvent<Float32Array>) => {
    if (!transcriberPromise) {
        sendMessage({type: "status", text: "Loading Whisper..."});
        transcriberPromise = loadTranscribe().catch((error) => {
            transcriberPromise = undefined;
            throw error;
        });
    }

    try {
        const transcribe = await transcriberPromise;
        sendMessage({type: "status", text: "Transcribing..."});
        let result = await transcribe(event.data, {chunk_length_s: 30, return_timestamps: true});
        sendMessage({type: "result", result});
    } catch (error) {
        sendMessage({type: "error", text: error instanceof Error ? error.message : String(error)});
    }
});
