import './style.css'
import type { AutomaticSpeechRecognitionOutput } from "@huggingface/transformers";
import type { TranscriptionMessage, TranscriptionRequest } from "./transcription.worker";

const audioInput = document.querySelector<HTMLInputElement>("#audio-file");
const audioStatus = document.querySelector<HTMLParagraphElement>("#audio-status");
const transcriptResult = document.querySelector<HTMLParagraphElement>("#transcript-result");
const copyButton = document.querySelector<HTMLButtonElement>("#copy-button");
const timestampsButton = document.querySelector<HTMLButtonElement>("#timestamps-button");
const modelSelect = document.querySelector<HTMLSelectElement>("#whisper-model");
const downloadSrt = document.querySelector<HTMLAnchorElement>("#download-srt");

function formatTimestamp(seconds: number) {
  const tenths = Math.round(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  const remainder = ((tenths % 600) / 10).toFixed(1);
  return `${String(minutes).padStart(2, "0")}:${remainder.padStart(4, "0")}`;
}

function formatSrtTime(milliseconds: number) {
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor(milliseconds / 60_000) % 60;
  const seconds = Math.floor(milliseconds / 1_000) % 60;
  const time = [hours, minutes, seconds].map(value => String(value).padStart(2, "0")).join(":");
  return `${time},${String(milliseconds % 1_000).padStart(3, "0")}`;
}

if(audioInput && audioStatus && transcriptResult && copyButton && timestampsButton && modelSelect && downloadSrt) {
  let worker: Worker | undefined;
  let plainText = "";
  let timestampText = "";

  const transcribe = (request: TranscriptionRequest) => {
    worker ??= new Worker(
      new URL("./transcription.worker.ts", import.meta.url),
      {type : "module"}
    );
    const transcriptionWorker = worker;

    return new Promise<AutomaticSpeechRecognitionOutput>((resolve, reject) => {
      transcriptionWorker.onmessage = (event: MessageEvent<TranscriptionMessage>) => {
        const message = event.data;
        if(message.type === "status") {
          audioStatus.textContent = message.text;
        } else if(message.type === "result") {
          resolve(message.result);
        } else {
          reject(new Error(message.text));
        }
      };

      transcriptionWorker.onerror = (event) => {
        transcriptionWorker.terminate();
        worker = undefined;
        reject(new Error(event.message));
      };

      transcriptionWorker.postMessage(request, [request.samples.buffer]);
    });
  };

  modelSelect.addEventListener("change", () => {
    audioInput.value = "";
  });

  audioInput.addEventListener("change", async () => {
    let file = audioInput.files?.[0];
    if(!file) return;
    const model = modelSelect.value === "base" ? "base" : "tiny";

    if(downloadSrt.hasAttribute("href")) {
      URL.revokeObjectURL(downloadSrt.href);
      downloadSrt.removeAttribute("href");
    }
    downloadSrt.hidden = true;

    audioStatus.textContent = `Reading audio from ${file.name}`;
    transcriptResult.textContent = "";
    timestampsButton.disabled = true;
    timestampsButton.setAttribute("aria-pressed", "false");
    copyButton.disabled = true;
    audioInput.disabled = true;
    modelSelect.disabled = true;
    let errorMessage = "Couldn't read the audio in this file. Check that it has a supported audio track.";

    try {
      const bytes = await file.arrayBuffer();
      let audioContext = new AudioContext();
      let audio = await audioContext.decodeAudioData(bytes).finally(() => audioContext.close());
      let offlineContext = new OfflineAudioContext(1, Math.ceil(audio.duration * 16_000), 16_000);

      let source = offlineContext.createBufferSource();
      source.buffer = audio;
      source.connect(offlineContext.destination);
      source.start();

      let rendered = await offlineContext.startRendering();
      let samples = rendered.getChannelData(0);

      errorMessage = "Couldn't transcribe this file. Try again.";
      let result = await transcribe({samples, model});
      plainText = result.text.trim();
      timestampText = (result.chunks ?? []).map(({timestamp: [start, end], text}) => {
        if(start == null) return text.trim();
        const range = end == null ? formatTimestamp(start) : `${formatTimestamp(start)}–${formatTimestamp(end)}`;
        return `[${range}] ${text.trim()}`;
      }).join("\n");

      const chunks = result.chunks ?? [];
      const durationMs = Math.round(audio.duration * 1_000);
      const cues = chunks.flatMap(({timestamp: [start, end], text}, index) => {
        text = text.trim().replace(/\s+/g, " ");
        if(start == null || !Number.isFinite(start) || !text) return [];
        const startMs = Math.max(0, Math.round(start * 1_000));
        const endTime = end ?? chunks[index + 1]?.timestamp[0] ?? audio.duration;
        const endMs = Math.min(durationMs, Math.round(endTime * 1_000));
        if(!Number.isFinite(endMs) || endMs <= startMs) return [];
        return [{startMs, endMs, text}];
      }).sort((a, b) => a.startMs - b.startMs);

      if(cues.length) {
        const srt = cues.map(({startMs, endMs, text}, index) =>
          `${index + 1}\n${formatSrtTime(startMs)} --> ${formatSrtTime(endMs)}\n${text}`
        ).join("\n\n");
        downloadSrt.href = URL.createObjectURL(new Blob([srt, "\n"], {type: "application/x-subrip;charset=utf-8"}));
        downloadSrt.download = `${file.name.replace(/\.[^.]+$/, "") || "subtitles"}.srt`;
        downloadSrt.hidden = false;
      }

      transcriptResult.textContent = plainText;
      timestampsButton.disabled = !plainText || !timestampText;
      copyButton.disabled = !plainText;
      audioStatus.textContent = plainText ? "Transcription complete" : "No speech detected";
    } catch (error) {
      audioStatus.textContent = errorMessage;
      audioInput.value = "";
      console.error(error);
    } finally {
      audioInput.disabled = false;
      modelSelect.disabled = false;
    }
  });

  timestampsButton.addEventListener("click", () => {
    const showTimestamps = timestampsButton.getAttribute("aria-pressed") !== "true";
    timestampsButton.setAttribute("aria-pressed", String(showTimestamps));
    transcriptResult.textContent = showTimestamps ? timestampText : plainText;
  });

  copyButton.addEventListener("click", async () => {
    let text = transcriptResult.textContent;
    if (text) {
      await navigator.clipboard.writeText(text);
      audioStatus.textContent = "Transcript copied"
    }

  });
}
