import { expect, it } from "vitest";
import { waveformPeaks } from "./timeline";

it("keeps peaks from both sides of zero", () => {
  expect(Array.from(waveformPeaks(new Float32Array([-0.5, 0.25, 2])))).toEqual([0.5, 0.25, 1]);
});
