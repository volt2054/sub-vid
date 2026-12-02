import './style.css'

const audioInput = document.querySelector<HTMLInputElement>("#audio-file");

console.log(audioInput);

if(audioInput) {
  audioInput.addEventListener("change", async () => {
    let audioFile = audioInput.files?.[0];

    console.log(audioFile)

    console.log("changes");

    const bytes = await audioFile?.arrayBuffer();
    console.log(bytes?.byteLength);

    if (bytes?.byteLength == audioFile?.size) {
      console.log("match")
    }
  });
}