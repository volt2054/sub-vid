import './style.css'
import { strToU8, zipSync } from "fflate";
import { waveformPeaks } from "./timeline";
import { setupEditor } from "./editor";
import { speakerForCue, writeSubtitles } from "./subtitles";
import type { Cue, SpeechLanguage, SubtitleFormat } from "./subtitles";
import type { InferenceDevice, TranscriptionMessage, WorkerRequest } from "./transcription.worker";

const audioInput = document.querySelector<HTMLInputElement>("#audio-file");
const audioStatus = document.querySelector<HTMLParagraphElement>("#audio-status");
const transcriptResult = document.querySelector<HTMLParagraphElement>("#transcript-result");
const transcriptPanel = document.querySelector<HTMLElement>(".transcript");
const copyButton = document.querySelector<HTMLButtonElement>("#copy-button");
const timestampsButton = document.querySelector<HTMLButtonElement>("#timestamps-button");
const modelSelect = document.querySelector<HTMLSelectElement>("#whisper-model");
const computeDevice = document.querySelector<HTMLSelectElement>("#compute-device");
const downloadSrt = document.querySelector<HTMLAnchorElement>("#download-srt");
const translateButton = document.querySelector<HTMLButtonElement>("#translate-button");
const translationPanel = document.querySelector<HTMLElement>("#translation");
const translationStatus = document.querySelector<HTMLParagraphElement>("#translation-status");
const translationResult = document.querySelector<HTMLParagraphElement>("#translation-result");
const downloadBilingual = document.querySelector<HTMLAnchorElement>("#download-bilingual")!;
const downloadTranslation = document.querySelector<HTMLAnchorElement>("#download-translation");
const exportFormat = document.querySelector<HTMLSelectElement>("#export-format");
const workProgress = document.querySelector<HTMLProgressElement>("#work-progress");
const cancelWork = document.querySelector<HTMLButtonElement>("#cancel-work");
const batchStatus = document.querySelector<HTMLParagraphElement>("#batch-status");
const downloadBatch = document.querySelector<HTMLAnchorElement>("#download-batch");
const languageSelect = document.querySelector<HTMLSelectElement>("#speech-language");
const translationTitle = document.querySelector<HTMLHeadingElement>("#translation-title");
const speakersCheckbox = document.querySelector<HTMLInputElement>("#detect-speakers");
const vadCheckbox = document.querySelector<HTMLInputElement>("#use-vad");
const sampleButton = document.querySelector<HTMLButtonElement>("#try-sample");

function formatTimestamp(seconds: number) {
  const tenths = Math.round(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  const remainder = ((tenths % 600) / 10).toFixed(1);
  return `${String(minutes).padStart(2, "0")}:${remainder.padStart(4, "0")}`;
}

function clearDownload(link: HTMLAnchorElement) {
  if(link.hasAttribute("href")) URL.revokeObjectURL(link.href);
  link.removeAttribute("href");
  link.hidden = true;
}

function setDownload(link: HTMLAnchorElement, cues: Cue[], filename: string, format: SubtitleFormat = "srt", bilingual = false) {
  clearDownload(link);
  const mime = {srt: "application/x-subrip", vtt: "text/vtt", txt: "text/plain"};
  link.href = URL.createObjectURL(new Blob([writeSubtitles(cues, format, bilingual)], {type: `${mime[format]};charset=utf-8`}));
  link.download = `${filename}.${format}`;
  link.hidden = false;
}

if(audioInput && audioStatus && transcriptResult && transcriptPanel && copyButton && timestampsButton && modelSelect && computeDevice && downloadSrt &&
   translateButton && translationPanel && translationStatus && translationResult && downloadTranslation && exportFormat &&
   workProgress && cancelWork && batchStatus && downloadBatch && languageSelect && translationTitle && speakersCheckbox &&
   vadCheckbox && sampleButton) {
  let worker: Worker | undefined;
  let activeJob: AbortController | undefined;
  let plainText = "";
  let timestampText = "";
  let cues: Cue[] = [];
  let filename = "";
  let cueLanguage: SpeechLanguage = "en";
  const selectedLanguage = (): SpeechLanguage => languageSelect.value === "zh" ? "zh" : "en";
  const selectedDevice = (): InferenceDevice =>
    computeDevice.value === "webgpu" || computeDevice.value === "wasm" ? computeDevice.value : "auto";

  const updateLanguage = (language: SpeechLanguage) => {
    cueLanguage = language;
    const target = language === "en" ? "Chinese" : "English";
    translateButton.textContent = `Translate to ${target}`;
    translationTitle.textContent = `${target} translation`;
    translationResult.lang = language === "en" ? "zh-Hans" : "en";
    downloadTranslation.textContent = `Download ${target} SRT`;
  };

  const clearTranslation = () => {
    clearDownload(downloadTranslation);
    clearDownload(downloadBilingual);
    translationPanel.hidden = true;
    translationStatus.textContent = "";
    translationResult.textContent = "";
    translateButton.disabled = false;
  };

  const updateExport = () => {
    const format = exportFormat.value as SubtitleFormat;
    downloadSrt.textContent = `Download ${format.toUpperCase()}`;
    setDownload(downloadSrt, cues, filename, format);
  };

  const editor = setupEditor((editedCues, name, valid, language) => {
    clearDownload(downloadSrt);
    clearTranslation();
    exportFormat.hidden = !valid || !editedCues.length;
    translateButton.hidden = exportFormat.hidden;
    if(!valid) {
      copyButton.disabled = true;
      return;
    }

    cues = editedCues;
    updateLanguage(language);
    filename = name;
    plainText = cues.map(cue => cue.speaker ? `${cue.speaker}: ${cue.text}` : cue.text).join("\n");
    timestampText = cues.map(cue =>
      `[${formatTimestamp(cue.startMs / 1000)}–${formatTimestamp(cue.endMs / 1000)}] ${cue.speaker ? `${cue.speaker}: ` : ""}${cue.text}`
    ).join("\n");
    const showTimestamps = timestampsButton.getAttribute("aria-pressed") === "true";
    transcriptResult.textContent = showTimestamps ? timestampText : plainText;
    copyButton.disabled = !plainText;
    timestampsButton.disabled = !plainText;
    if(cues.length) updateExport();
    if(cues.some(cue => cue.translation?.trim())) {
      translationPanel.hidden = false;
      const translated = cues.map(cue => ({...cue, text: cue.translation?.trim() || cue.text}));
      translationResult.textContent = translated.map(cue => cue.text).join("\n");
      setDownload(downloadTranslation, translated, `${filename}.${cueLanguage === "en" ? "zh" : "en"}`);
      setDownload(downloadBilingual, cues, `${filename}.bilingual`, "srt", true);
      if(cues.some(cue => !cue.translation?.trim())) {
        translationStatus.textContent = "Missing translations use the original text.";
      }
    }
  }, selectedLanguage);

  exportFormat.addEventListener("change", updateExport);

  const updateProgress = (value?: number) => {
    if(value == null || !Number.isFinite(value)) workProgress.removeAttribute("value");
    else workProgress.value = value;
  };

  const setBusy = (busy: boolean) => {
    audioInput.disabled = busy;
    modelSelect.disabled = busy;
    computeDevice.disabled = busy;
    languageSelect.disabled = busy;
    speakersCheckbox.disabled = busy;
    vadCheckbox.disabled = busy;
    sampleButton.disabled = busy;
    editor.setBusy(busy);
    workProgress.hidden = !busy;
    cancelWork.hidden = !busy;
    cancelWork.disabled = false;
    updateProgress();
  };

  cancelWork.addEventListener("click", () => {
    cancelWork.disabled = true;
    activeJob?.abort();
  });

  const runWorker = (
    request: WorkerRequest,
    status: HTMLParagraphElement,
    signal: AbortSignal,
    transfer: Transferable[] = [],
    onPartial?: (message: Extract<TranscriptionMessage, {type: "partial"}>) => void,
  ) => {
    signal.throwIfAborted();
    worker ??= new Worker(
      new URL("./transcription.worker.ts", import.meta.url),
      {type : "module"}
    );
    const transcriptionWorker = worker;
    let abort: () => void;

    return new Promise<Extract<TranscriptionMessage, {type: "result" | "translation"}>>((resolve, reject) => {
      abort = () => {
        transcriptionWorker.terminate();
        worker = undefined;
        reject(signal.reason);
      };
      signal.addEventListener("abort", abort, {once: true});

      transcriptionWorker.onmessage = (event: MessageEvent<TranscriptionMessage>) => {
        const message = event.data;
        if(message.type === "status") {
          status.textContent = message.text;
          updateProgress(message.progress);
        } else if(message.type === "partial") {
          onPartial?.(message);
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
    }).finally(() => signal.removeEventListener("abort", abort));
  };

  modelSelect.addEventListener("change", () => {
    audioInput.value = "";
  });

  const processFile = async (file: File, model: "base" | "tiny", language: SpeechLanguage, signal: AbortSignal) => {
    clearDownload(downloadSrt);
    clearTranslation();
    editor.clear();
    cues = [];
    filename = file.name.replace(/\.[^.]+$/, "") || "subtitles";
    translateButton.hidden = true;
    translateButton.disabled = true;
    exportFormat.hidden = true;
    exportFormat.value = "srt";

    audioStatus.textContent = `Reading audio from ${file.name}`;
    transcriptResult.textContent = "";
    timestampsButton.disabled = true;
    timestampsButton.setAttribute("aria-pressed", "false");
    copyButton.disabled = true;
    updateProgress();
    let errorMessage = "Couldn't read the audio in this file. Check that it has a supported audio track.";

    try {
      const bytes = await file.arrayBuffer();
      signal.throwIfAborted();
      let audioContext = new AudioContext();
      let audio = await audioContext.decodeAudioData(bytes).finally(() => audioContext.close());
      signal.throwIfAborted();
      let offlineContext = new OfflineAudioContext(1, Math.ceil(audio.duration * 16_000), 16_000);

      let source = offlineContext.createBufferSource();
      source.buffer = audio;
      source.connect(offlineContext.destination);
      source.start();

      let rendered = await offlineContext.startRendering();
      let samples = rendered.getChannelData(0);
      const peaks = waveformPeaks(samples);

      errorMessage = "Couldn't transcribe this file. Try again.";
      const durationMs = Math.round(audio.duration * 1_000);
      let streamedCues: Cue[] = [];
      const renderStreamed = () => {
        plainText = streamedCues.map(cue => cue.text).join("\n");
        timestampText = streamedCues.map(cue =>
          `[${formatTimestamp(cue.startMs / 1000)}–${formatTimestamp(cue.endMs / 1000)}] ${cue.text}`
        ).join("\n");
        const showTimestamps = timestampsButton.getAttribute("aria-pressed") === "true";
        transcriptResult.textContent = showTimestamps ? timestampText : plainText;
        copyButton.disabled = !plainText;
        timestampsButton.disabled = !plainText;
      };

      transcriptPanel.dataset.streaming = "true";
      const message = await runWorker({
        type: "transcribe", samples, model, language, speakers: speakersCheckbox.checked, device: selectedDevice(),
        vad: vadCheckbox.checked,
      }, audioStatus, signal, [samples.buffer], (partial) => {
        if(!partial.chunks.length && partial.progress === 0) {
          streamedCues = [];
          renderStreamed();
          updateProgress(0);
          return;
        }
        for(const {timestamp: [start, end], text} of partial.chunks) {
          const trimmed = text.trim().replace(/\s+/g, " ");
          if(start == null || !Number.isFinite(start) || !trimmed) continue;
          const startMs = Math.max(0, Math.round(start * 1_000));
          const endMs = Math.min(durationMs, Math.round((end ?? start) * 1_000));
          if(!Number.isFinite(endMs) || endMs <= startMs) continue;
          streamedCues.push({startMs, endMs, text: trimmed});
        }
        streamedCues.sort((a, b) => a.startMs - b.startMs);
        renderStreamed();
        updateProgress(partial.progress);
      });
      if(message.type !== "result") throw new Error("Expected a transcript");
      const result = message.result;
      plainText = result.text.trim();
      timestampText = (result.chunks ?? []).map(({timestamp: [start, end], text}) => {
        if(start == null) return text.trim();
        const range = end == null ? formatTimestamp(start) : `${formatTimestamp(start)}–${formatTimestamp(end)}`;
        return `[${range}] ${text.trim()}`;
      }).join("\n");

      const chunks = result.chunks ?? [];
      const speakerNames = new Map<string, string>();
      cues = chunks.flatMap(({timestamp: [start, end], text}, index) => {
        text = text.trim().replace(/\s+/g, " ");
        if(start == null || !Number.isFinite(start) || !text) return [];
        const startMs = Math.max(0, Math.round(start * 1_000));
        const endTime = end ?? chunks[index + 1]?.timestamp[0] ?? audio.duration;
        const endMs = Math.min(durationMs, Math.round(endTime * 1_000));
        if(!Number.isFinite(endMs) || endMs <= startMs) return [];
        return [{startMs, endMs, text}];
      }).sort((a, b) => a.startMs - b.startMs);

      const turns = message.turns;
      if(turns?.length) {
        cues = cues.map(cue => ({...cue, speaker: speakerForCue(cue.startMs, cue.endMs, turns, speakerNames)}));
        timestampText = cues.map(cue =>
          `[${formatTimestamp(cue.startMs / 1000)}–${formatTimestamp(cue.endMs / 1000)}] ${cue.speaker ? `${cue.speaker}: ` : ""}${cue.text}`
        ).join("\n");
      }

      if(cues.length) {
        editor.createDraft(cues, filename, language, file, peaks);
        exportFormat.hidden = false;
        updateExport();
      }
      translateButton.hidden = !cues.length;
      updateLanguage(language);
      translateButton.disabled = !cues.length;

      const showTimestamps = timestampsButton.getAttribute("aria-pressed") === "true";
      transcriptResult.textContent = showTimestamps && timestampText ? timestampText : plainText;
      timestampsButton.disabled = !plainText || !timestampText;
      copyButton.disabled = !plainText;
      const backend = message.device === "webgpu" ? "WebGPU" : "WASM";
      const elapsed = `${(message.elapsedMs / 1000).toFixed(1)} s`;
      const notes = [
        message.speakerError ? "Speaker detection failed." : "",
        message.vadError ? "Voice detection failed; transcribed full audio." : "",
      ].filter(Boolean).join(" ");
      if(plainText) audioStatus.textContent = notes ? `Transcription complete (${backend}, ${elapsed}). ${notes}` : `Transcription complete (${backend}, ${elapsed})`;
      else audioStatus.textContent = notes ? `No speech detected. ${notes}` : "No speech detected";
      return cues;
    } catch (error) {
      audioStatus.textContent = signal.aborted ? "Transcription cancelled" : errorMessage;
      if(!signal.aborted) console.error(error);
      return [];
    } finally {
      delete transcriptPanel.dataset.streaming;
    }
  };

  const processBatch = async (files: File[], language: SpeechLanguage) => {
    if(!files.length || activeJob) return;
    const model = modelSelect.value === "base" ? "base" : "tiny";
    const job = new AbortController();
    const entries: Record<string, Uint8Array> = Object.create(null);
    activeJob = job;
    clearDownload(downloadBatch);
    batchStatus.hidden = files.length === 1;
    setBusy(true);

    try {
      for(const [index, file] of files.entries()) {
        if(job.signal.aborted) break;
        batchStatus.textContent = `File ${index + 1} of ${files.length}: ${file.name}`;
        const completed = await processFile(file, model, language, job.signal);
        if(files.length < 2 || !completed.length) continue;
        const base = filename.replace(/[\\/]/g, "_");
        let name = `${base}.srt`;
        for(let number = 2; entries[name]; number++) name = `${base}-${number}.srt`;
        entries[name] = strToU8(writeSubtitles(completed, "srt"));
      }

      const count = Object.keys(entries).length;
      if(count) {
        const archive = Uint8Array.from(zipSync(entries));
        downloadBatch.href = URL.createObjectURL(new Blob([archive], {type: "application/zip"}));
        downloadBatch.hidden = false;
      }
      batchStatus.textContent = `${job.signal.aborted ? "Batch cancelled. " : ""}${count} of ${files.length} files produced subtitles.`;
    } catch (error) {
      batchStatus.textContent = "Couldn't create a ZIP. Completed drafts are available individually.";
      console.error(error);
    } finally {
      activeJob = undefined;
      setBusy(false);
    }
  };

  audioInput.addEventListener("change", () => {
    const files = Array.from(audioInput.files ?? []);
    audioInput.value = "";
    void processBatch(files, selectedLanguage());
  });

  sampleButton.addEventListener("click", async () => {
    sampleButton.disabled = true;
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}demo.mp3`);
      if(!response.ok) throw new Error("Sample unavailable");
      const audio = await response.blob();
      await processBatch([new File([audio], "subvid-demo.mp3", {type: "audio/mpeg"})], "en");
    } catch (error) {
      audioStatus.textContent = "Couldn't load the sample. Try again.";
      console.error(error);
    } finally {
      sampleButton.disabled = Boolean(activeJob);
    }
  });

  translateButton.addEventListener("click", async () => {
    if(cues.some(cue => cue.translation?.trim()) && !window.confirm("Replace the current translations?")) return;
    translateButton.disabled = true;
    const job = new AbortController();
    activeJob = job;
    setBusy(true);
    translationPanel.hidden = false;
    translationStatus.textContent = "Preparing translation...";

    try {
      const message = await runWorker({type: "translate", segments: cues.map(cue => cue.text), language: cueLanguage}, translationStatus, job.signal);
      if(message.type !== "translation" || message.segments.length !== cues.length) {
        throw new Error("Expected one translation per subtitle");
      }
      editor.setTranslation(message.segments);
      if(!translationStatus.textContent) translationStatus.textContent = "Translation complete";
    } catch (error) {
      translationStatus.textContent = job.signal.aborted ? "Translation cancelled" : "Couldn't translate the subtitles. Try again.";
      translateButton.disabled = false;
      if(!job.signal.aborted) console.error(error);
    } finally {
      activeJob = undefined;
      setBusy(false);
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
