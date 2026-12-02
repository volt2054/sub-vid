import './style.css'
import { pipeline } from "@huggingface/transformers";

const audioInput = document.querySelector<HTMLInputElement>("#audio-file");
const audioStatus = document.querySelector<HTMLParagraphElement>("#audio-status");

if(audioInput && audioStatus) {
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

      audioStatus.textContent = `${audioFile.name} - ${audio.duration.toFixed(1)}`;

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
      

    } catch (error) {
      audioStatus.textContent = "Couldn't read this file";
      console.error(error);
      return;
    } finally {
      await audioContext.close();
    }


    
  });
}