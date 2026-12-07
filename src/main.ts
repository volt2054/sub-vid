import './style.css'
import type { TranscriptionMessage } from "./transcription.worker";

const audioInput = document.querySelector<HTMLInputElement>("#audio-file");
const audioStatus = document.querySelector<HTMLParagraphElement>("#audio-status");
const transcriptResult = document.querySelector<HTMLParagraphElement>("#transcript-result");
const copyButton = document.querySelector<HTMLButtonElement>("#copy-button");

if(audioInput && audioStatus && transcriptResult && copyButton) {
  let worker: Worker | undefined;

  const transcribe = (samples: Float32Array) => {
    worker ??= new Worker(
      new URL("./transcription.worker.ts", import.meta.url),
      {type : "module"}
    );
    const transcriptionWorker = worker;

    return new Promise<string>((resolve, reject) => {
      transcriptionWorker.onmessage = (event: MessageEvent<TranscriptionMessage>) => {
        const message = event.data;
        if(message.type === "status") {
          audioStatus.textContent = message.text;
        } else if(message.type === "result") {
          resolve(message.text);
        } else {
          reject(new Error(message.text));
        }
      };

      transcriptionWorker.onerror = (event) => {
        transcriptionWorker.terminate();
        worker = undefined;
        reject(new Error(event.message));
      };

      transcriptionWorker.postMessage(samples, [samples.buffer]);
    });
  };

  audioInput.addEventListener("change", async () => {
    let file = audioInput.files?.[0];
    if(!file) return;

    audioStatus.textContent = `Reading audio from ${file.name}`;
    transcriptResult.textContent = "";
    copyButton.disabled = true;
    audioInput.disabled = true;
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
      let text = (await transcribe(samples)).trim();

      transcriptResult.textContent = text;
      copyButton.disabled = !text;
      audioStatus.textContent = text ? "Transcription complete" : "No speech detected";
    } catch (error) {
      audioStatus.textContent = errorMessage;
      audioInput.value = "";
      console.error(error);
    } finally {
      audioInput.disabled = false;
    }
  });

  copyButton.addEventListener("click", async () => {
    let text = transcriptResult.textContent;
    if (text) {
      await navigator.clipboard.writeText(text);
      audioStatus.textContent = "Transcript copied"
    }

  });
}
