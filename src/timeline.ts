import { formatCueTime, validCue } from "./subtitles";
import type { Cue } from "./subtitles";

export function waveformPeaks(samples: Float32Array) {
  const peaks = new Float32Array(Math.min(samples.length, 48_000));
  for(let index = 0; index < peaks.length; index++) {
    const start = Math.floor(index * samples.length / peaks.length);
    const end = Math.floor((index + 1) * samples.length / peaks.length);
    let peak = 0;
    for(let sample = start; sample < end; sample++) {
      peak = Math.max(peak, Math.abs(samples[sample]));
    }
    peaks[index] = Math.min(peak, 1);
  }
  return peaks;
}

export function setupTimeline() {
  const canvas = document.querySelector<HTMLCanvasElement>("#timeline")!;
  const context = canvas.getContext("2d")!;
  const zoom = document.querySelector<HTMLSelectElement>("#timeline-zoom")!;
  const pan = document.querySelector<HTMLInputElement>("#timeline-pan")!;
  const time = document.querySelector<HTMLOutputElement>("#timeline-time")!;
  const status = document.querySelector<HTMLSpanElement>("#timeline-status")!;
  let player: HTMLMediaElement | undefined;
  let peaks: Float32Array | undefined;
  let audioDuration = 0;
  let cues: Cue[] = [];
  let duration = 0;
  let generation = 0;

  const span = () => duration / Number(zoom.value);
  const offset = () => Number(pan.value);
  const position = (ms: number) => (ms - offset()) * canvas.clientWidth / span();
  const playhead = () => Math.round((player?.currentTime ?? 0) * 1000);

  function draw() {
    const width = canvas.clientWidth;
    if(!width || !duration) return;
    const scale = window.devicePixelRatio;
    if(canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(canvas.clientHeight * scale)) {
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(canvas.clientHeight * scale);
    }
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, canvas.clientHeight);
    context.fillStyle = "#a89ad9";
    if(peaks?.length && audioDuration) {
      for(let x = 0; x < width; x++) {
        const start = Math.floor((offset() + x * span() / width) * peaks.length / audioDuration);
        const end = Math.min(peaks.length, Math.ceil((offset() + (x + 1) * span() / width) * peaks.length / audioDuration));
        let peak = 0;
        for(let index = start; index < end; index++) peak = Math.max(peak, peaks[index]);
        const height = Math.max(1, peak * 54);
        context.fillRect(x, 29 - height / 2, 1, height);
      }
    }
    if(player) {
      context.fillStyle = "#c02542";
      context.fillRect(position(playhead()), 0, 2, 94);
    }
    time.value = `${formatCueTime(Math.round(offset()))} – ${formatCueTime(Math.round(offset() + span()))}`;
  }

  function refresh(center = offset() + span() / 2) {
    const mediaMs = Math.round((player?.duration ?? 0) * 1000);
    duration = Number.isFinite(mediaMs) && mediaMs > 0 ? mediaMs : audioDuration;
    for(const cue of cues) if(validCue(cue)) duration = Math.max(duration, cue.endMs);
    canvas.parentElement!.hidden = !duration;
    pan.max = String(Math.max(0, Math.round(duration - span())));
    pan.disabled = zoom.value === "1";
    pan.value = String(Math.round(center - span() / 2));
    draw();
  }

  zoom.addEventListener("change", () => refresh(player ? playhead() : offset()));
  pan.addEventListener("input", draw);
  new ResizeObserver(draw).observe(canvas);

  function seek(x: number) {
    if(!player) return;
    const seconds = Math.max(0, (offset() + x * span() / canvas.clientWidth) / 1000);
    player.currentTime = Number.isFinite(player.duration) ? Math.min(seconds, player.duration) : seconds;
  }

  canvas.addEventListener("pointerdown", event => {
    if(event.button !== 0 || !event.isPrimary) return;
    canvas.setPointerCapture(event.pointerId);
    seek(event.offsetX);
  });

  canvas.addEventListener("pointermove", event => {
    if(canvas.hasPointerCapture(event.pointerId)) seek(event.offsetX);
  });

  return {
    setCues(next: Cue[]) {
      cues = next;
      refresh();
    },
    setMedia(media?: HTMLMediaElement, file?: File, existingPeaks?: Float32Array) {
      const request = ++generation;
      player = media;
      peaks = existingPeaks;
      audioDuration = 0;
      zoom.value = "1";
      status.textContent = "";
      refresh();
      if(!file || existingPeaks) return;
      status.textContent = "Reading waveform…";
      void file.arrayBuffer().then(async bytes => {
        if(request !== generation) return;
        const audio = new AudioContext();
        const buffer = await audio.decodeAudioData(bytes).finally(() => audio.close());
        if(request !== generation) return;
        peaks = waveformPeaks(buffer.getChannelData(0));
        audioDuration = Math.round(buffer.duration * 1000);
        status.textContent = "";
        refresh();
      }).catch(() => {
        if(request === generation) status.textContent = "Waveform unavailable";
      });
    },
    sync() {
      if(!player) return;
      if(Number.isFinite(player.duration) && Math.round(player.duration * 1000) > duration) refresh();
      if((playhead() < offset() || playhead() > offset() + span())) refresh(playhead());
      else draw();
    },
  };
}
