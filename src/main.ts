import './style.css'
import { pipeline } from "@huggingface/transformers";

const audioInput = document.querySelector<HTMLInputElement>("#audio-file");
const audioStatus = document.querySelector<HTMLParagraphElement>("#audio-status");
const transcriptResult = document.querySelector<HTMLParagraphElement>("#transcript-result");
const copyButton = document.querySelector<HTMLButtonElement>("#copy-button");

function loadTranscribe(statusElement: HTMLParagraphElement) {


  return pipeline("automatic-speech-recognition", "Xenova/whisper-tiny.en", {
    progress_callback: (info) => {
      console.log(info);
      if(info.status == "progress_total") {
        console.log(info.progress);
        statusElement.textContent = `Downloading Whisper... ${info.progress.toFixed(1).toString()}%;`
      }
    }
  });


}

let transcriberPromise: ReturnType<typeof loadTranscribe> | undefined;

if(audioInput && audioStatus && transcriptResult && copyButton) {
  audioInput.addEventListener("change", async () => {
    let audioFile = audioInput.files?.[0];
    if(!audioFile) return;

    const bytes = await audioFile.arrayBuffer();
    if(!bytes) return;

    let audioContext = new AudioContext();
    let audio;

    try {
      audio = await audioContext.decodeAudioData(bytes)

      audioStatus.textContent = `Processing file ${audioFile.name}`;

      copyButton.disabled = true;
      audioInput.disabled = true;

      let offlineContext = new OfflineAudioContext(1, Math.ceil(audio.duration * 16_000), 16_000);

      let source = offlineContext.createBufferSource();
      source.buffer = audio;
      source.connect(offlineContext.destination);
      source.start();

      let rendered = await offlineContext.startRendering();

      let samples = rendered.getChannelData(0);

      if(!transcriberPromise) {
        console.log("Loading Whisper")
        audioStatus.textContent = `Loading Whisper Model...`;
        transcriberPromise = loadTranscribe(audioStatus);
      }
      const transcribe = await transcriberPromise;

      audioStatus.textContent = "Transcribing...";
      let result = await transcribe(samples)

      audioStatus.textContent = "Transcription Complete";

      transcriptResult.textContent = result.text;
      copyButton.disabled = false;

    } catch (error) {
      audioStatus.textContent = "Couldn't read this file";
      transcriptResult.textContent = "";
      console.error(error);
      return;
    } finally {
      audioInput.disabled = false;
      await audioContext.close();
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