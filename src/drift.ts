import { validCue } from "./subtitles";
import type { Cue } from "./subtitles";

type Edge = {time: number; direction: number};

function matchEdges(edges: Edge[], energy: Float64Array, durationMs: number) {
  const bins = energy.length - 1;
  const step = Math.max(20, Math.ceil(durationMs / bins));
  const radius = Math.max(1, Math.round(200 * bins / durationMs));
  const limit = Math.floor(10_000 / step);
  if(!limit) return;
  const scores: number[] = [];
  let best = 0;
  for(let shift = -limit; shift <= limit; shift++) {
    let score = 0;
    for(const edge of edges) {
      const index = Math.round((edge.time + shift * step) * bins / durationMs);
      if(index < radius || index + radius > bins) continue;
      const before = energy[index] - energy[index - radius];
      const after = energy[index + radius] - energy[index];
      score += edge.direction * (after - before);
    }
    scores.push(score / (edges.length * radius));
    if(scores[scores.length - 1] > scores[best]) best = scores.length - 1;
  }

  // A repeating pattern can give several equally plausible offsets.
  if(scores[best] < .25 || best === 0 || best === scores.length - 1) return;
  if(scores.some((score, i) => Math.abs(i - best) * step > 400 && score > scores[best] - .08)) return;
  return {
    time: edges.reduce((sum, edge) => sum + edge.time, 0) / edges.length,
    offset: (best - limit) * step,
  };
}

export function estimateDrift(cues: Cue[], peaks: Float32Array, durationMs: number) {
  if(!peaks.length || durationMs <= 0 || !cues.every(validCue)) return;
  const ordered = cues.slice().sort((a, b) => a.startMs - b.startMs);
  const edges: Edge[] = [];
  let previousEnd = 0;
  for(const cue of ordered) {
    if(cue.startMs - previousEnd >= 200) {
      if(previousEnd) edges.push({time: previousEnd, direction: -1});
      edges.push({time: cue.startMs, direction: 1});
    }
    previousEnd = Math.max(previousEnd, cue.endMs);
  }
  if(previousEnd) edges.push({time: previousEnd, direction: -1});
  const count = Math.min(20, Math.floor(edges.length / 2));
  if(count < 4) return;
  const energy = new Float64Array(peaks.length + 1);
  const sorted = peaks.slice().sort();
  const level = sorted[Math.floor(sorted.length * .95)];
  if(level < .001) return;
  for(let i = 0; i < peaks.length; i++) {
    energy[i + 1] = energy[i] + Math.min(1, peaks[i] / (level * .25));
  }

  const early = matchEdges(edges.slice(0, count), energy, durationMs);
  const late = matchEdges(edges.slice(-count), energy, durationMs);
  if(!early || !late || late.time - early.time < 5000) return;
  const drift = (late.offset - early.offset) / (late.time - early.time);
  if(Math.abs(drift) > .1) return;
  const adjust = (time: number) => Math.round(time + early.offset + drift * (time - early.time));
  const corrected = cues.map(cue => ({...cue, startMs: adjust(cue.startMs), endMs: adjust(cue.endMs)}));
  if(!corrected.every(cue => validCue(cue) && cue.endMs <= durationMs)) return;
  return corrected;
}
