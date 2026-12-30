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

type Drag = {
  index: number;
  cue: Cue;
  edge: "start" | "end" | "move";
  x: number;
  preview: Cue;
};

export function dragCue(cue: Cue, edge: Drag["edge"], delta: number, duration: number) {
  const length = cue.endMs - cue.startMs;
  const minimum = Math.min(100, length);
  let {startMs, endMs} = cue;
  if(edge === "start") startMs = Math.max(0, Math.min(endMs - minimum, startMs + delta));
  if(edge === "end") endMs = Math.min(duration, Math.max(startMs + minimum, endMs + delta));
  if(edge === "move") {
    startMs = Math.max(0, Math.min(duration - length, startMs + delta));
    endMs = startMs + length;
  }
  return {...cue, startMs, endMs};
}

export function setupTimeline(onMove: (index: number, cue: Cue) => void) {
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
  let selected = -1;
  let drag: Drag | undefined;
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
    const mediaDuration = Number.isFinite(player?.duration) ? Math.round(player!.duration * 1000) : 0;
    const waveformDuration = audioDuration || mediaDuration;
    if(peaks?.length && waveformDuration) {
      for(let x = 0; x < width; x++) {
        const start = Math.floor((offset() + x * span() / width) * peaks.length / waveformDuration);
        const end = Math.min(peaks.length, Math.ceil((offset() + (x + 1) * span() / width) * peaks.length / waveformDuration));
        let peak = 0;
        for(let index = start; index < end; index++) peak = Math.max(peak, peaks[index]);
        const height = Math.max(1, peak * 54);
        context.fillRect(x, 29 - height / 2, 1, height);
      }
    }
    context.font = "12px system-ui";
    context.textBaseline = "middle";
    cues.forEach((original, index) => {
      const cue = drag?.index === index ? drag.preview : original;
      if(!validCue(cue) || cue.endMs < offset() || cue.startMs > offset() + span()) return;
      const left = position(cue.startMs);
      const right = position(cue.endMs);
      context.fillStyle = selected === index ? "#4930ad" : "#ded8f6";
      context.fillRect(left, 60, Math.max(2, right - left - 1), 30);
      context.fillStyle = selected === index ? "#fff" : "#33265e";
      if(right - left > 18) {
        context.save();
        context.beginPath();
        context.rect(left + 6, 60, right - left - 12, 30);
        context.clip();
        context.fillText(cue.text, left + 6, 75);
        context.restore();
      }
      if(selected === index) {
        context.fillRect(left, 65, 2, 20);
        context.fillRect(right - 3, 65, 2, 20);
      }
    });
    if(player) {
      context.fillStyle = "#c02542";
      context.fillRect(position(playhead()), 0, 2, 94);
    }
    const preview = drag?.preview;
    time.value = preview
      ? `${formatCueTime(preview.startMs)} – ${formatCueTime(preview.endMs)}`
      : `${formatCueTime(Math.round(offset()))} – ${formatCueTime(Math.round(offset() + span()))}`;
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

  zoom.addEventListener("change", () => refresh(player ? playhead() : undefined));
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
    const x = event.offsetX;
    const index = event.offsetY >= 58 ? cues.findLastIndex(cue =>
      validCue(cue) && x >= position(cue.startMs) - 2 && x <= position(cue.endMs) + 2
    ) : -1;
    if(index < 0) {
      seek(x);
      return;
    }
    selected = index;
    const cue = cues[index];
    const left = Math.abs(x - position(cue.startMs));
    const right = Math.abs(x - position(cue.endMs));
    const hitWidth = Math.min(7, (position(cue.endMs) - position(cue.startMs)) / 3);
    const edge = left <= hitWidth ? "start" : right <= hitWidth ? "end" : "move";
    drag = {index, cue, edge, x, preview: cue};
    draw();
  });

  canvas.addEventListener("pointermove", event => {
    if(!canvas.hasPointerCapture(event.pointerId)) return;
    if(!drag) {
      seek(event.offsetX);
      return;
    }
    const {cue, edge, x} = drag;
    const delta = Math.round((event.offsetX - x) * span() / canvas.clientWidth);
    drag.preview = dragCue(cue, edge, delta, duration);
    draw();
  });

  canvas.addEventListener("pointerup", event => {
    if(!drag || !event.isPrimary) return;
    const {index, cue, preview} = drag;
    drag = undefined;
    if(preview.startMs !== cue.startMs || preview.endMs !== cue.endMs) {
      onMove(index, preview);
    } else {
      seek(event.offsetX);
    }
    draw();
  });
  canvas.addEventListener("lostpointercapture", () => {
    drag = undefined;
    draw();
  });

  return {
    waveform() {
      const durationMs = Math.round((player?.duration ?? 0) * 1000);
      return {peaks, durationMs: Number.isFinite(durationMs) && durationMs > 0 ? durationMs : audioDuration};
    },
    setCues(next: Cue[]) {
      cues = next;
      drag = undefined;
      if(selected >= cues.length) selected = -1;
      refresh();
    },
    setMedia(media?: HTMLMediaElement, file?: File, existingPeaks?: Float32Array) {
      const request = ++generation;
      player = media;
      peaks = existingPeaks;
      audioDuration = 0;
      selected = -1;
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
      if(!drag && (playhead() < offset() || playhead() > offset() + span())) refresh(playhead());
      else draw();
    },
  };
}
