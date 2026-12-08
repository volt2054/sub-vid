import './style.css'
import type { TranscriptionMessage, WorkerRequest } from "./transcription.worker";

const audioInput = document.querySelector<HTMLInputElement>("#audio-file");
const audioStatus = document.querySelector<HTMLParagraphElement>("#audio-status");
const transcriptResult = document.querySelector<HTMLParagraphElement>("#transcript-result");
const copyButton = document.querySelector<HTMLButtonElement>("#copy-button");
const timestampsButton = document.querySelector<HTMLButtonElement>("#timestamps-button");
const modelSelect = document.querySelector<HTMLSelectElement>("#whisper-model");
const downloadSrt = document.querySelector<HTMLAnchorElement>("#download-srt");
const translateButton = document.querySelector<HTMLButtonElement>("#translate-button");
const translationPanel = document.querySelector<HTMLElement>("#translation");
const translationStatus = document.querySelector<HTMLParagraphElement>("#translation-status");
const translationResult = document.querySelector<HTMLParagraphElement>("#translation-result");
const downloadTranslation = document.querySelector<HTMLAnchorElement>("#download-translation");

type Cue = {startMs: number; endMs: number; text: string};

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

function setSrtDownload(link: HTMLAnchorElement, cues: Cue[], filename: string) {
  const srt = cues.map(({startMs, endMs, text}, index) =>
    `${index + 1}\n${formatSrtTime(startMs)} --> ${formatSrtTime(endMs)}\n${text.replace(/\s+/g, " ")}`
  ).join("\n\n");
  link.href = URL.createObjectURL(new Blob([srt, "\n"], {type: "application/x-subrip;charset=utf-8"}));
  link.download = filename;
  link.hidden = false;
}

if(audioInput && audioStatus && transcriptResult && copyButton && timestampsButton && modelSelect && downloadSrt &&
   translateButton && translationPanel && translationStatus && translationResult && downloadTranslation) {
  let worker: Worker | undefined;
  let plainText = "";
  let timestampText = "";
  let cues: Cue[] = [];
  let filename = "";

  const runWorker = (request: WorkerRequest, status: HTMLParagraphElement, transfer: Transferable[] = []) => {
    worker ??= new Worker(
      new URL("./transcription.worker.ts", import.meta.url),
      {type : "module"}
    );
    const transcriptionWorker = worker;

    return new Promise<Extract<TranscriptionMessage, {type: "result" | "translation"}>>((resolve, reject) => {
      transcriptionWorker.onmessage = (event: MessageEvent<TranscriptionMessage>) => {
        const message = event.data;
        if(message.type === "status") {
          status.textContent = message.text;
        } else if(message.type === "error") {
          reject(new Error(message.text));
        } else if(message.type === "result" || message.type === "translation") {
          resolve(message);
        }
      };

      transcriptionWorker.onerror = (event) => {
        transcriptionWorker.terminate();
        worker = undefined;
        reject(new Error(event.message));
      };

      transcriptionWorker.postMessage(request, transfer);
    });
  };

  modelSelect.addEventListener("change", () => {
    audioInput.value = "";
  });

  audioInput.addEventListener("change", async () => {
    let file = audioInput.files?.[0];
    if(!file) return;
    const model = modelSelect.value === "base" ? "base" : "tiny";

    for(const link of [downloadSrt, downloadTranslation]) {
      if(link.hasAttribute("href")) {
        URL.revokeObjectURL(link.href);
        link.removeAttribute("href");
      }
      link.hidden = true;
    }
    cues = [];
    filename = file.name.replace(/\.[^.]+$/, "") || "subtitles";
    translateButton.hidden = true;
    translateButton.disabled = true;
    translationPanel.hidden = true;
    translationStatus.textContent = "";
    translationResult.textContent = "";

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
      const message = await runWorker({type: "transcribe", samples, model}, audioStatus, [samples.buffer]);
      if(message.type !== "result") throw new Error("Expected a transcript");
      const result = message.result;
      plainText = result.text.trim();
      timestampText = (result.chunks ?? []).map(({timestamp: [start, end], text}) => {
        if(start == null) return text.trim();
        const range = end == null ? formatTimestamp(start) : `${formatTimestamp(start)}–${formatTimestamp(end)}`;
        return `[${range}] ${text.trim()}`;
      }).join("\n");

      const chunks = result.chunks ?? [];
      const durationMs = Math.round(audio.duration * 1_000);
      cues = chunks.flatMap(({timestamp: [start, end], text}, index) => {
        text = text.trim().replace(/\s+/g, " ");
        if(start == null || !Number.isFinite(start) || !text) return [];
        const startMs = Math.max(0, Math.round(start * 1_000));
        const endTime = end ?? chunks[index + 1]?.timestamp[0] ?? audio.duration;
        const endMs = Math.min(durationMs, Math.round(endTime * 1_000));
        if(!Number.isFinite(endMs) || endMs <= startMs) return [];
        return [{startMs, endMs, text}];
      }).sort((a, b) => a.startMs - b.startMs);

      if(cues.length) setSrtDownload(downloadSrt, cues, `${filename}.srt`);
      translateButton.hidden = !cues.length;
      translateButton.disabled = !cues.length;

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

  translateButton.addEventListener("click", async () => {
    translateButton.disabled = true;
    audioInput.disabled = true;
    modelSelect.disabled = true;
    translationPanel.hidden = false;
    translationStatus.textContent = "Preparing translation...";

    try {
      const message = await runWorker({type: "translate", segments: cues.map(cue => cue.text)}, translationStatus);
      if(message.type !== "translation" || message.segments.length !== cues.length) {
        throw new Error("Expected one translation per subtitle");
      }
      const translated = cues.map((cue, index) => ({...cue, text: message.segments[index]}));
      translationResult.textContent = message.segments.join("\n");
      setSrtDownload(downloadTranslation, translated, `${filename}.zh.srt`);
      translationStatus.textContent = "Translation complete";
    } catch (error) {
      translationStatus.textContent = "Couldn't translate the subtitles. Try again.";
      translateButton.disabled = false;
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
