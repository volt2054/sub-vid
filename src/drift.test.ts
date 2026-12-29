import { expect, it } from "vitest";
import { estimateDrift } from "./drift";

const starts = [1000, 2500, 4700, 7100, 9900, 11700, 14900, 16900, 20200, 22100];
const cues = starts.map(startMs => ({startMs, endMs: startMs + 800, text: "Hi", translation: "你好"}));
const duration = 26000;

function recording(offset: number, rate: number, bins = duration / 10) {
  const peaks = new Float32Array(bins);
  for(const cue of cues) {
    peaks.fill(1, Math.round((cue.startMs * rate + offset) * bins / duration), Math.round((cue.endMs * rate + offset) * bins / duration));
  }
  return peaks;
}

it("corrects an offset and a growing delay across the track", () => {
  const result = estimateDrift(cues, recording(300, 1.01, 48000), duration)!;
  for(const [index, cue] of result.entries()) {
    expect(Math.abs(cue.startMs - (starts[index] * 1.01 + 300))).toBeLessThan(50);
    expect(cue.translation).toBe("你好");
  }
});

it("leaves aligned cues alone and detects a constant offset", () => {
  expect(estimateDrift(cues, recording(0, 1), duration)).toEqual(cues);
  expect(estimateDrift(cues, recording(-300, 1), duration)?.[0].startMs).toBe(700);
});

it("rejects silence, continuous sound and too few gaps", () => {
  expect(estimateDrift(cues, recording(0, 1).fill(0), duration)).toBeUndefined();
  expect(estimateDrift(cues, recording(0, 1).fill(1), duration)).toBeUndefined();
  expect(estimateDrift(cues.slice(0, 2), recording(0, 1), duration)).toBeUndefined();
});
