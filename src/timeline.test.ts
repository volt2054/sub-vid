import { expect, it } from "vitest";
import { dragCue, waveformPeaks } from "./timeline";

it("keeps the duration when dragging a cue against either boundary", () => {
  const cue = {startMs: 1000, endMs: 2500, text: "Hello", translation: "你好"};
  expect(dragCue(cue, "move", -2000, 5000)).toEqual({...cue, startMs: 0, endMs: 1500});
  expect(dragCue(cue, "move", 4000, 5000)).toEqual({...cue, startMs: 3500, endMs: 5000});
});

it("limits edge drags to the timeline and preserves short cues", () => {
  const cue = {startMs: 1000, endMs: 1050, text: "Hi"};
  expect(dragCue(cue, "start", 100, 2000)).toEqual(cue);
  expect(dragCue(cue, "end", 2000, 2000).endMs).toBe(2000);
});

it("keeps peaks from both sides of zero", () => {
  expect(Array.from(waveformPeaks(new Float32Array([-0.5, 0.25, 2])))).toEqual([0.5, 0.25, 1]);
});
