import { pipeline } from "@huggingface/transformers";

export type TranscriptionMessage = {
    type: "status" | "result" | "error";
    text: string;
};

function sendMessage(type: TranscriptionMessage["type"], text: string) {
    self.postMessage({type, text});
}

function loadTranscribe() {
    return pipeline("automatic-speech-recognition", "Xenova/whisper-tiny.en", {
        progress_callback: (info) => {
            if(info.status === "progress_total") {
                sendMessage("status", `Downloading Whisper... ${info.progress.toFixed(1)}%`);
            }
        }
    });
}

let transcriberPromise: ReturnType<typeof loadTranscribe> | undefined;

self.addEventListener("message", async (event: MessageEvent<Float32Array>) => {
    if (!transcriberPromise) {
        sendMessage("status", "Loading Whisper...");
        transcriberPromise = loadTranscribe().catch((error) => {
            transcriberPromise = undefined;
            throw error;
        });
    }

    try {
        const transcribe = await transcriberPromise;
        sendMessage("status", "Transcribing...");
        let result = await transcribe(event.data, {chunk_length_s: 30});
        sendMessage("result", result.text);
    } catch (error) {
        sendMessage("error", error instanceof Error ? error.message : String(error));
    }
});
