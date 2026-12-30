import type { DiarizationSegment } from "diarization-js";
import { describe, expect, it } from "vitest";
import {
  checkCues,
  formatCueTime,
  mergeCueWithNext,
  parseCueTime,
  readSubtitles,
  renameSpeaker,
  replaceCueText,
  shiftCueTimes,
  splitCue,
  speakerForCue,
  validCue,
  writeSubtitles,
} from "./subtitles";
import type { Cue } from "./subtitles";

const turn = (speaker: string, start: number, end: number): DiarizationSegment =>
  ({speaker, start, end}) as DiarizationSegment;

const cue = (startMs: number, endMs: number, text: string, speaker?: string): Cue =>
  speaker == null ? {startMs, endMs, text} : {startMs, endMs, text, speaker};

describe("formatCueTime", () => {
  it("pads hours, minutes, seconds and milliseconds", () => {
    expect(formatCueTime(0)).toBe("00:00:00,000");
    expect(formatCueTime(1_234)).toBe("00:00:01,234");
    expect(formatCueTime(3_661_500)).toBe("01:01:01,500");
  });

  it("honours a custom separator", () => {
    expect(formatCueTime(1_500, ".")).toBe("00:00:01.500");
  });
});

describe("parseCueTime", () => {
  it("reads SRT comma and VTT dot separators", () => {
    expect(parseCueTime("00:00:01,250")).toBe(1_250);
    expect(parseCueTime("00:00:01.250")).toBe(1_250);
  });

  it("accepts an optional hours field", () => {
    expect(parseCueTime("01:01.500")).toBe(61_500);
    expect(parseCueTime("1:00:00,000")).toBe(3_600_000);
  });

  it("trims surrounding whitespace", () => {
    expect(parseCueTime("  00:00:02,000  ")).toBe(2_000);
  });

  it("returns NaN for invalid values", () => {
    expect(Number.isNaN(parseCueTime("not a time"))).toBe(true);
    expect(Number.isNaN(parseCueTime("00:00"))).toBe(true);
    expect(Number.isNaN(parseCueTime("00:00:01,25"))).toBe(true);
    expect(Number.isNaN(parseCueTime(""))).toBe(true);
  });
});

describe("validCue", () => {
  it("accepts a well formed cue", () => {
    expect(validCue(cue(0, 1_000, "Hello"))).toBe(true);
  });

  it("rejects bad timing or empty text", () => {
    expect(validCue(cue(1_000, 1_000, "Hello"))).toBe(false);
    expect(validCue(cue(2_000, 1_000, "Hello"))).toBe(false);
    expect(validCue(cue(-1, 1_000, "Hello"))).toBe(false);
    expect(validCue(cue(1.5, 1_000, "Hello"))).toBe(false);
    expect(validCue(cue(0, 1_000, "   "))).toBe(false);
  });
});

describe("readSubtitles", () => {
  it("reads SRT with a BOM and CRLF line endings", () => {
    const srt = "\uFEFF1\r\n00:00:00,000 --> 00:00:01,000\r\nHello\r\n\r\n2\r\n00:00:01,000 --> 00:00:02,500\r\nWorld\r\n";
    expect(readSubtitles(srt)).toEqual([
      {startMs: 0, endMs: 1_000, text: "Hello"},
      {startMs: 1_000, endMs: 2_500, text: "World"},
    ]);
  });

  it("skips WebVTT headers and unescapes entities", () => {
    const vtt = [
      "WEBVTT",
      "",
      "NOTE demo file",
      "",
      "STYLE",
      "::cue { color: white }",
      "",
      "00:00:01.000 --> 00:00:02.000",
      "&lt;b&gt;Hi&lt;/b&gt; &amp; bye",
      "",
    ].join("\n");
    expect(readSubtitles(vtt)).toEqual([
      {startMs: 1_000, endMs: 2_000, text: "<b>Hi</b> & bye"},
    ]);
  });

  it("throws when a cue has invalid timing", () => {
    expect(() => readSubtitles("1\n00:00:00,000 --> nope\nHello\n")).toThrow(/invalid timing/);
  });

  it("throws when a block has no timing line", () => {
    expect(() => readSubtitles("   ")).toThrow(/start or end time/);
  });

  it("throws when only headers are present", () => {
    expect(() => readSubtitles("WEBVTT\n\nNOTE nothing timed here\n")).toThrow(/No timed subtitles/);
  });
});

describe("writeSubtitles", () => {
  it("writes SRT with numbering and speaker prefixes", () => {
    expect(writeSubtitles([cue(0, 1_500, "Hi there", "Ann")], "srt"))
      .toBe("1\n00:00:00,000 --> 00:00:01,500\nAnn: Hi there\n");
  });

  it("writes WebVTT with a header and escaped markup", () => {
    expect(writeSubtitles([cue(1_000, 2_000, "a < b & c")], "vtt"))
      .toBe("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\na &lt; b &amp; c\n");
  });

  it("writes plain text with speaker prefixes", () => {
    expect(writeSubtitles([cue(0, 1_000, "Hello", "Ann"), cue(1_000, 2_000, "World")], "txt"))
      .toBe("Ann: Hello\nWorld\n");
  });
});

describe("speakerForCue", () => {
  it("returns the clear majority speaker", () => {
    const names = new Map<string, string>();
    expect(speakerForCue(0, 2_000, [turn("a", 0, 2)], names)).toBe("Speaker 1");
  });

  it("returns undefined below the 40% overlap threshold", () => {
    const names = new Map<string, string>();
    expect(speakerForCue(0, 2_000, [turn("a", 0, 0.5)], names)).toBeUndefined();
  });

  it("returns undefined for an ambiguous two speaker overlap", () => {
    const names = new Map<string, string>();
    const turns = [turn("a", 0, 2), turn("b", 0, 2)];
    expect(speakerForCue(0, 2_000, turns, names)).toBeUndefined();
  });

  it("names speakers stably across cues", () => {
    const names = new Map<string, string>();
    expect(speakerForCue(0, 1_000, [turn("a", 0, 1)], names)).toBe("Speaker 1");
    expect(speakerForCue(1_000, 2_000, [turn("b", 1, 2)], names)).toBe("Speaker 2");
    expect(speakerForCue(2_000, 3_000, [turn("a", 2, 3)], names)).toBe("Speaker 1");
    expect(names.size).toBe(2);
  });
});

describe("renameSpeaker", () => {
  const cues = [cue(0, 1_000, "One", "Ann"), cue(1_000, 2_000, "Two", "Ann "), cue(2_000, 3_000, "Three", "Bob")];

  it("renames every trimmed match", () => {
    const result = renameSpeaker(cues, "Ann", "Bob");
    expect(result.count).toBe(2);
    expect(result.cues.map(item => item.speaker)).toEqual(["Bob", "Bob", "Bob"]);
  });

  it("clears the speaker when the new name is blank", () => {
    const result = renameSpeaker(cues, "Ann", "  ");
    expect(result.count).toBe(2);
    expect(result.cues[0].speaker).toBeUndefined();
    expect(result.cues[1].speaker).toBeUndefined();
  });

  it("reports zero matches and clones when the target is empty", () => {
    const result = renameSpeaker(cues, "", "Bob");
    expect(result.count).toBe(0);
    expect(result.cues).not.toBe(cues);
    expect(result.cues[0]).not.toBe(cues[0]);
  });

  it("does not mutate the input", () => {
    renameSpeaker(cues, "Ann", "Bob");
    expect(cues[0].speaker).toBe("Ann");
  });
});

describe("replaceCueText", () => {
  it("replaces case-insensitively and treats regex characters literally", () => {
    const result = replaceCueText([cue(0, 1_000, "a.b and A.B")], "a.b", "Z");
    expect(result.count).toBe(2);
    expect(result.cues[0].text).toBe("Z and Z");
  });

  it("replaces question marks", () => {
    const result = replaceCueText([cue(0, 1_000, "what? sure?")], "?", "!");
    expect(result.count).toBe(2);
    expect(result.cues[0].text).toBe("what! sure!");
  });

  it("returns clones with a zero count for an empty needle", () => {
    const cues = [cue(0, 1_000, "Hello")];
    const result = replaceCueText(cues, "", "Hi");
    expect(result.count).toBe(0);
    expect(result.cues[0]).not.toBe(cues[0]);
  });
});

describe("shiftCueTimes", () => {
  it("shifts timings forward", () => {
    expect(shiftCueTimes([cue(1_000, 2_000, "Hi")], 500)).toEqual([cue(1_500, 2_500, "Hi")]);
  });

  it("clamps negative shifts and keeps endMs after startMs", () => {
    const shifted = shiftCueTimes([cue(100, 1_200, "Hi"), cue(100, 300, "Short")], -500);
    expect(shifted[0].startMs).toBe(0);
    expect(shifted[0].endMs).toBe(700);
    expect(shifted[1].startMs).toBe(0);
    expect(shifted[1].endMs).toBe(1);
  });

  it("returns clones for a zero or non-finite delta", () => {
    const cues = [cue(1_000, 2_000, "Hi")];
    expect(shiftCueTimes(cues, 0)[0]).not.toBe(cues[0]);
    expect(shiftCueTimes(cues, Number.NaN)).toEqual(cues);
  });
});

describe("splitCue", () => {
  it("splits at the midpoint between words", () => {
    const result = splitCue([cue(0, 2_000, "Hello world again")], 0);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({startMs: 0, endMs: 1_000, text: "Hello world"});
    expect(result[1]).toEqual({startMs: 1_000, endMs: 2_000, text: "again"});
  });

  it("splits at a custom playhead position", () => {
    const result = splitCue([cue(0, 4_000, "one two three four")], 0, 1_500);
    expect(result[0].endMs).toBe(1_500);
    expect(result[1].startMs).toBe(1_500);
    expect(result[0].text.length).toBeGreaterThan(0);
    expect(result[1].text.length).toBeGreaterThan(0);
  });

  it("ignores an out of range playhead and uses the midpoint", () => {
    const result = splitCue([cue(0, 2_000, "Hello world")], 0, 5_000);
    expect(result[0].endMs).toBe(1_000);
    expect(result[1].startMs).toBe(1_000);
  });

  it("splits text without spaces by character ratio", () => {
    const result = splitCue([cue(0, 2_000, "你好世界测试")], 0);
    expect(result[0].text).toBe("你好世");
    expect(result[1].text).toBe("界测试");
  });

  it("keeps the speaker label on both halves", () => {
    const result = splitCue([cue(0, 2_000, "Hello world", "Ann")], 0);
    expect(result[0].speaker).toBe("Ann");
    expect(result[1].speaker).toBe("Ann");
  });

  it("leaves cues shorter than 2 ms unchanged", () => {
    const cues = [cue(0, 1, "Hi")];
    expect(splitCue(cues, 0)).toEqual(cues);
  });

  it("returns clones for an out of range index", () => {
    const cues = [cue(0, 2_000, "Hi")];
    expect(splitCue(cues, 5)).toEqual(cues);
    expect(splitCue(cues, -1)[0]).not.toBe(cues[0]);
  });
});

describe("mergeCueWithNext", () => {
  it("merges timing, text and speaker", () => {
    const result = mergeCueWithNext([cue(0, 1_000, "Hello", "Ann"), cue(1_000, 1_500, "world")], 0);
    expect(result).toEqual([{startMs: 0, endMs: 1_500, text: "Hello world", speaker: "Ann"}]);
  });

  it("falls back to the next speaker when the first is blank", () => {
    const result = mergeCueWithNext([cue(0, 1_000, "Hello"), cue(1_000, 2_000, "world", "Bob")], 0);
    expect(result[0].speaker).toBe("Bob");
  });

  it("is a no-op for the last index", () => {
    const cues = [cue(0, 1_000, "Hello"), cue(1_000, 2_000, "world")];
    const result = mergeCueWithNext(cues, 1);
    expect(result).toHaveLength(2);
    expect(result[1]).not.toBe(cues[1]);
  });
});

it("trims whitespace-only translations when merging cues", () => {
  const merged = mergeCueWithNext([
    {...cue(0, 1000, "Hello"), translation: "   "},
    {...cue(1000, 2000, "World"), translation: " 世界 "},
  ], 0);
  expect(merged[0].translation).toBe("世界");
});

it("exports a translation on a second line only for bilingual subtitles", () => {
  const cues = [{...cue(0, 1000, "Hello", "A"), translation: "你好"}];
  expect(writeSubtitles(cues, "srt", true)).toContain("A: Hello\n你好\n");
  expect(writeSubtitles(cues, "srt")).not.toContain("你好");
});

it("checks short and fast cues against the latest end time", () => {
  const issues = checkCues([cue(0, 3000, "One"), cue(1000, 1200, "Hello"), cue(2000, 3000, "Two")]);
  expect(issues).toEqual([
    {index: 1, message: "Overlap or out of order · Under 0.5 s · Over 20 characters/s"},
    {index: 2, message: "Overlap or out of order"},
  ]);
});
