# sub-vid
A website for locally transcribing audio files and the audio tracks of videos in your browser using Whisper through Transformers.js.

Choose an audio or video file to start. Videos need an audio track your browser can decode, such as AAC in MP4 or Opus in WebM.

Open Settings to choose an English Whisper model for the next file. Tiny is the default. Base can improve accuracy, takes longer to run, and has a larger download.

Choose **Download SRT** after transcription to save timed subtitles.

Choose **Translate to Chinese** to translate the English subtitle cues and download a separate Chinese SRT with the original timings. The browser downloads model files on first use. Whisper and OPUS-MT run in the browser worker, so media and transcript text stay on your device.
