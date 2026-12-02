import './style.css'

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


    } catch (error) {
      audioStatus.textContent = "Couldn't read this file";
      console.error(error);
      return;
    } finally {
      await audioContext.close();
    }


    
  });
}