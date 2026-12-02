import './style.css'
import { pipeline } from "@huggingface/transformers";

const audioInput = document.querySelector<HTMLInputElement>("#audio-file");
const audioStatus = document.querySelector<HTMLParagraphElement>("#audio-status");
const transcriptResult = document.querySelector<HTMLParagraphElement>("#transcript-result");

function loadTranscribe() {
  return pipeline("automatic-speech-recognition", "Xenova/whisper-tiny.en");
}

let transcriberPromise: ReturnType<typeof loadTranscribe> | undefined;

if(audioInput && audioStatus && transcriptResult) {
  audioInput.addEventListener("change", async () => {
    let audioFile = audioInput.files?.[0];
    if(!audioFile) return;

    const bytes = await audioFile.arrayBuffer();
    if(!bytes) return;

    let audioContext = new AudioContext();
    let audio;

    try {
      audio = await audioContext.decodeAudioData(bytes)
      console.log(audio.duration);

      audioStatus.textContent = `Processing file ${audioFile.name}`;

      let offlineContext = new OfflineAudioContext(1, Math.ceil(audio.duration * 16_000), 16_000);

      let source = offlineContext.createBufferSource();
      source.buffer = audio;
      source.connect(offlineContext.destination);
      source.start();

      let rendered = await offlineContext.startRendering();

      console.log(rendered.sampleRate);
      console.log(rendered.numberOfChannels);

      let samples = rendered.getChannelData(0);
      console.log(samples.length);

      if(!transcriberPromise) {
        console.log("loading")
        audioStatus.textContent = `Loading Whisper Model...`;
        transcriberPromise = loadTranscribe();
      }
      const transcribe = await transcriberPromise;

      audioStatus.textContent = "Transcribing...";
      let result = await transcribe(samples)

      console.log(result);
      audioStatus.textContent = "Transcription Complete";

      transcriptResult.textContent = result.text;
      

      
 
    } catch (error) {
      audioStatus.textContent = "Couldn't read this file";
      transcriptResult.textContent = "";
      console.error(error);
      return;
    } finally {
      await audioContext.close();
    }


    
  });
}