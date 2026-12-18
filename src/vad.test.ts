import { describe, expect, it } from "vitest";
import { buildFixedWindows, packWindows } from "./vad";

const SAMPLE_RATE = 16_000;
const MAX_WINDOW_SAMPLES = 28 * SAMPLE_RATE;

describe("buildFixedWindows", () => {
  it("returns no windows for empty audio", () => {
    expect(buildFixedWindows(0)).toEqual([]);
    expect(buildFixedWindows(-1)).toEqual([]);
  });

  it("returns a single window for short audio", () => {
    const windows = buildFixedWindows(1_000);
    expect(windows).toHaveLength(1);
    expect(windows[0]).toEqual({
      startSample: 0,
      endSample: 1_000,
      startSec: 0,
      endSec: 1_000 / SAMPLE_RATE,
    });
  });

  it("splits 70 seconds of audio into three windows", () => {
    const windows = buildFixedWindows(70 * SAMPLE_RATE);
    expect(windows).toHaveLength(3);
    expect(windows.map(item => [item.startSec, item.endSec])).toEqual([
      [0, 28],
      [28, 56],
      [56, 70],
    ]);
    expect(windows[2].endSample).toBe(70 * SAMPLE_RATE);
  });
});

describe("packWindows", () => {
  it("pads spans and clamps them to the audio length", () => {
    const windows = packWindows([[1_000, 2_000]], 5_000);
    expect(windows).toHaveLength(1);
    expect(windows[0].startSample).toBe(0);
    expect(windows[0].endSample).toBe(5_000);
    expect(windows[0].startSec).toBe(0);
    expect(windows[0].endSec).toBe(5_000 / SAMPLE_RATE);
  });

  it("merges nearby spans into one window", () => {
    const windows = packWindows([[0, 1_000], [2_000, 3_000]], 100_000);
    expect(windows).toHaveLength(1);
    expect(windows[0].startSample).toBe(0);
    expect(windows[0].endSample).toBe(6_200);
  });

  it("prevents overlap when the combined span exceeds 28 seconds", () => {
    const windows = packWindows([[0, 448_000], [448_000, 896_000]], 1_000_000);
    expect(windows.length).toBeGreaterThan(1);
    for(let index = 1; index < windows.length; index++) {
      expect(windows[index].startSample).toBeGreaterThanOrEqual(windows[index - 1].endSample);
    }
    for(const window of windows) {
      expect(window.endSample - window.startSample).toBeLessThanOrEqual(MAX_WINDOW_SAMPLES);
    }
  });

  it("splits continuous speech longer than 28 seconds", () => {
    const windows = packWindows([[0, 900_000]], 1_000_000);
    expect(windows.length).toBe(3);
    expect(windows[0].endSample - windows[0].startSample).toBe(MAX_WINDOW_SAMPLES);
    expect(windows[1].endSample - windows[1].startSample).toBe(MAX_WINDOW_SAMPLES);
    expect(windows[2].endSample).toBe(903_200);
    for(const window of windows) {
      expect(window.endSample - window.startSample).toBeLessThanOrEqual(MAX_WINDOW_SAMPLES);
      expect(window.endSec).toBeCloseTo(window.endSample / SAMPLE_RATE, 6);
    }
  });

  it("returns no windows for empty speech", () => {
    expect(packWindows([], 10_000)).toEqual([]);
  });
});
