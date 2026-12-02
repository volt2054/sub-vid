import './style.css'

const audioInput = document.querySelector<HTMLInputElement>("#audio-file");

console.log(audioInput);

if(audioInput) {
  audioInput.addEventListener("change", async () => {
    let audioFile = audioInput.files?.[0];
    if(!audioFile) return;

    const bytes = await audioFile.arrayBuffer();
    if(!bytes) return;

    let audioContext = new AudioContext();

    let audio = await audioContext.decodeAudioData(bytes)
    console.log(audio.duration);

    await audioContext.close();
  });
}