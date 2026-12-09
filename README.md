# Sub Vid

Sub Vid turns audio and video into editable subtitles in your browser. The app downloads model files when needed. Your recordings and transcript text stay on your device.

[Open the live app](https://sub-vid.pages.dev/)

## What you can do

- Transcribe English or Mandarin with Whisper Tiny or Base. Choose **Try an English sample** to use an included recording with two synthetic voices.
- Upload a batch of files. Sub Vid processes them one at a time, shows the current stage, and lets you cancel. Successful files can be downloaded together as a ZIP of SRTs.
- Import SRT or VTT, edit cue times and text, and play from any cue. Drafts save in your browser. Attach the original media again if you reopen a draft and want playback.
- Add speaker labels manually or enable experimental speaker detection before uploading. The editor uses consistent colours for each speaker label. Exports include speaker names in the subtitle text.
- Download SRT, WebVTT, or plain text. Translate between English and Chinese and export a separate SRT with the original cue timings.

## Run locally

```sh
npm ci --ignore-scripts
npm run dev
```

The browser needs to be able to decode the input audio track. MP4 with AAC and WebM with Opus are common examples. Model downloads require an internet connection the first time and may need to be repeated if the browser clears its cache. Drafts store subtitle text and timing in local storage. Media used for playback stays in memory for the session.

## How it works

```mermaid
flowchart LR
  A[Audio or video file] --> B[Web Audio decodes and resamples]
  B --> C[Browser worker]
  C --> D[Whisper transcription]
  C --> E[Optional speaker detection]
  D --> F[Local subtitle editor]
  E --> F
  F --> G[Local drafts and subtitle downloads]
  F --> H[OPUS-MT in the browser worker]
  H --> I[Translated SRT]
```

The worker runs inference off the UI thread. Cancelling during inference stops the worker. The progress bar shows measured model-download and translation progress, and shows an indeterminate state during Whisper inference. The batch queue preserves completed drafts when a file fails or the user cancels.

Speaker detection assigns the strongest matching speaker to each timed cue and leaves ambiguous cues unlabeled. Results are editable because a cue can span several people, and overlapping speech is difficult to separate.

## Sample benchmark

The benchmark uses the included 16-second clip in headless Chrome on macOS ARM64. Each cached English model ran once to warm up, then three times for timing from the start of Whisper inference to transcript display. Speaker detection was off. The reference contains 48 words, ignoring case and punctuation.

| Model | Median time | Word errors |
|---|---:|---:|
| Tiny | 1.71 s | 0 / 48 |
| Base | 3.89 s | 0 / 48 |

This short synthetic clip measures the demo workflow. Accuracy on conversational speech, background noise, and different accents needs separate testing.

## Models and dependencies

- [Whisper](https://github.com/openai/whisper) via [Transformers.js](https://huggingface.co/docs/transformers.js) for English and Mandarin speech recognition.
- [OPUS-MT English to Chinese](https://huggingface.co/Xenova/opus-mt-en-zh) and [Chinese to English](https://huggingface.co/Xenova/opus-mt-zh-en) for subtitle translation.
- [diarization-js](https://github.com/briox/diarization-js) for optional speaker detection using [pyannote and WeSpeaker model artifacts](https://huggingface.co/briox/diarization-js-community-1). The dependency's notices are in [public/third-party](public/third-party).
