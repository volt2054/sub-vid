# Sub Vid

Sub Vid turns audio and video into editable subtitles in your browser. The app downloads model files when needed. Your recordings and transcript text stay on your device.

[Open the live app](https://sub-vid.pages.dev/) · [macOS companion app](https://github.com/volt2054/sub-vid-mac)

## What you can do

- Transcribe English or Mandarin with Whisper Tiny or Base. Choose **Try an English sample** to use an included recording with two synthetic voices.
- Pick an acceleration mode. Sub Vid uses WebGPU when the browser supports it and falls back to WebAssembly automatically, reporting the backend and elapsed time when a file finishes.
- Turn on **Skip silence (Silero VAD)** to transcribe only detected speech. Long recordings are split into windows of speech, and cues appear in the transcript as each window finishes.
- Upload a batch of files. Sub Vid processes them one at a time, shows the current stage, and lets you cancel. Successful files can be downloaded together as a ZIP of SRTs.
- Import SRT or VTT, edit cue times and text, and play from any cue. Drafts save in your browser. Attach the original media again if you reopen a draft and want playback.
- Preview audio or video with captions that follow playback. The current cue is highlighted in the list, and translated lines appear as a second caption line under the video or player.
- Edit cues in bulk: rename a speaker across the transcript, find and replace text, shift all timings by a number of milliseconds, split a cue at the playhead, merge a cue with the next one, and undo the last change.
- Add speaker labels manually or enable experimental speaker detection before uploading. The editor uses consistent colours for each speaker label. Exports include speaker names in the subtitle text.
- Scrub the audio waveform, zoom in and scroll through the timeline, and drag subtitle blocks or their edges to adjust timing. The timeline also works with imported subtitles before attaching media.
- Edit translations next to the original text. Drafts keep both lines and you can download a bilingual SRT.
- With media attached, choose **Cue tools** → **Check drift** to compare subtitle gaps with the audio waveform. Review the proposed shifts before applying them to the whole track. Continuous sound or too few gaps can prevent a reliable match.
- Open **Cue tools** to undo or redo edits, check timing and reading speed, or shift checked subtitles together. Leave all boxes unchecked to shift the whole transcript.
- Download SRT, WebVTT, or plain text. Translate between English and Chinese and export a separate SRT with the original cue timings.

## Run locally

```sh
npm ci --ignore-scripts
npm test
npm run dev
```

`npm test` runs the Vitest unit tests for subtitle parsing, cue editing helpers, and voice detection window packing. `npm run build` type-checks the app and bundles it.

The browser needs to be able to decode the input audio track. MP4 with AAC and WebM with Opus are common examples. Model downloads require an internet connection the first time and may need to be repeated if the browser clears its cache. Drafts store subtitle text and timing in local storage. Media used for playback stays in memory for the session.

## How it works

```mermaid
flowchart LR
  A[Audio or video file] --> B[Web Audio decodes and resamples]
  B --> C[Browser worker]
  C --> D[Silero VAD speech windows]
  D --> E[Whisper on WebGPU or WebAssembly]
  C --> F[Optional speaker detection]
  E --> G[Local subtitle editor]
  F --> G
  G --> H[Local drafts and subtitle downloads]
  G --> I[OPUS-MT in the browser worker]
  I --> J[Translated SRT]
```

The worker runs inference off the UI thread. Cancelling during inference stops the worker. The progress bar shows measured model-download, voice-detection, per-segment transcription, and translation progress. The batch queue preserves completed drafts when a file fails or the user cancels.

Whisper runs on each speech window and timestamps are offset back to the original recording. Cues stream into the transcript as windows complete, then the final pass replaces them with the full result. If WebGPU fails to load or run, the worker reloads the model on WebAssembly and restarts the transcript.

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
- [Silero VAD](https://github.com/snakers4/silero-vad) via the [onnx-community export](https://huggingface.co/onnx-community/silero-vad) for on-device speech detection (license in [public/third-party](public/third-party)).
- [OPUS-MT English to Chinese](https://huggingface.co/Xenova/opus-mt-en-zh) and [Chinese to English](https://huggingface.co/Xenova/opus-mt-zh-en) for subtitle translation.
- [diarization-js](https://github.com/briox/diarization-js) for optional speaker detection using [pyannote and WeSpeaker model artifacts](https://huggingface.co/briox/diarization-js-community-1). The dependency's notices are in [public/third-party](public/third-party).
