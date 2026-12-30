import type { DiarizationSegment } from "diarization-js";

export type Cue = {startMs: number; endMs: number; text: string; speaker?: string; translation?: string};
export type SubtitleFormat = "srt" | "vtt" | "txt";
export type SpeechLanguage = "en" | "zh";

export function formatCueTime(milliseconds: number, separator = ",") {
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor(milliseconds / 60_000) % 60;
  const seconds = Math.floor(milliseconds / 1_000) % 60;
  const time = [hours, minutes, seconds].map(value => String(value).padStart(2, "0")).join(":");
  return `${time}${separator}${String(milliseconds % 1_000).padStart(3, "0")}`;
}

export function parseCueTime(value: string) {
  const match = /^(?:(\d+):)?([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(value.trim());
  if(!match) return NaN;
  const [, hours = "0", minutes, seconds, milliseconds] = match;
  return (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000 + Number(milliseconds);
}

export function validCue(cue: Cue) {
  return Number.isSafeInteger(cue.startMs) && cue.startMs >= 0 &&
    Number.isSafeInteger(cue.endMs) && cue.endMs > cue.startMs && Boolean(cue.text.trim());
}

export function checkCues(cues: Cue[]) {
  let previousEnd = 0;
  const issues: {index: number; message: string}[] = [];
  cues.forEach((cue, index) => {
    if(!validCue(cue)) return;
    const messages = [];
    const duration = cue.endMs - cue.startMs;
    if(cue.startMs < previousEnd) messages.push("Overlap or out of order");
    previousEnd = Math.max(previousEnd, cue.endMs);
    if(duration < 500) messages.push("Under 0.5 s");
    if(Array.from(cue.text.trim()).length * 1000 > duration * 20) messages.push("Over 20 characters/s");
    if(messages.length) issues.push({index, message: messages.join(" · ")});
  });
  return issues;
}

export function readSubtitles(contents: string) {
  const source = contents.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  const isVtt = /^WEBVTT(\s|$)/.test(source);
  const cues = source.split(/\n[ \t]*\n/).flatMap(block => {
    const lines = block.split("\n");
    if(/^(WEBVTT|NOTE|REGION|STYLE)(\s|$)/.test(lines[0])) return [];
    const timingIndex = lines[0].includes("-->") ? 0 : 1;
    const timing = /^(\S+)\s+-->\s+(\S+)/.exec(lines[timingIndex]?.trim() ?? "");
    if(!timing) throw new Error("A subtitle is missing its start or end time.");
    const text = lines.slice(timingIndex + 1).join("\n");
    const cue = {
      startMs: parseCueTime(timing[1]),
      endMs: parseCueTime(timing[2]),
      text: isVtt ? text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&") : text,
    };
    if(!validCue(cue)) throw new Error("A subtitle has invalid timing or empty text.");
    return [cue];
  });
  if(!cues.length) throw new Error("No timed subtitles found.");
  return cues;
}

export function writeSubtitles(cues: Cue[], format: SubtitleFormat, bilingual = false) {
  const blocks = cues.map(({startMs, endMs, text, speaker, translation}, index) => {
    const caption = speaker ? `${speaker}: ${text}` : text;
    if(format === "txt") return caption;
    const separator = format === "vtt" ? "." : ",";
    const timing = `${formatCueTime(startMs, separator)} --> ${formatCueTime(endMs, separator)}`;
    let line = caption.trim().replace(/\s+/g, " ");
    if(bilingual && translation?.trim()) line += "\n" + translation.trim().replace(/\s+/g, " ");
    if(format === "vtt") {
      return `${timing}\n${line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}`;
    }
    return `${index + 1}\n${timing}\n${line}`;
  });
  const header = format === "vtt" ? "WEBVTT\n\n" : "";
  return header + blocks.join(format === "txt" ? "\n" : "\n\n") + "\n";
}

export function speakerForCue(startMs: number, endMs: number, turns: DiarizationSegment[], names: Map<string, string>) {
  const overlapBySpeaker = new Map<string, number>();
  for(const turn of turns) {
    if(turn.end * 1_000 <= startMs || turn.start * 1_000 >= endMs) continue;
    const overlap = Math.min(turn.end * 1_000, endMs) - Math.max(turn.start * 1_000, startMs);
    overlapBySpeaker.set(turn.speaker, (overlapBySpeaker.get(turn.speaker) ?? 0) + overlap);
  }
  const ranked = [...overlapBySpeaker].sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  if(!best || best[1] < (endMs - startMs) * .4 || (second && second[1] > best[1] * .75)) return undefined;
  if(!names.has(best[0])) names.set(best[0], `Speaker ${names.size + 1}`);
  return names.get(best[0]);
}

export function renameSpeaker(cues: Cue[], from: string, to: string) {
  const target = from.trim();
  const next = to.trim();
  let count = 0;
  const result = cues.map(cue => {
    if(!target || (cue.speaker ?? "").trim() !== target) return {...cue};
    count++;
    return {...cue, speaker: next || undefined};
  });
  return {cues: result, count};
}

export function replaceCueText(cues: Cue[], find: string, replaceWith: string) {
  const needle = find;
  let count = 0;
  if(!needle) return {cues: cues.map(cue => ({...cue})), count};
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(escaped, "gi");
  const result = cues.map(cue => ({
    ...cue,
    text: cue.text.replace(pattern, () => {
      count++;
      return replaceWith;
    }),
  }));
  return {cues: result, count};
}

export function shiftCueTimes(cues: Cue[], deltaMs: number) {
  const delta = Math.round(deltaMs);
  if(!Number.isFinite(delta) || delta === 0) return cues.map(cue => ({...cue}));
  return cues.map(cue => {
    const startMs = Math.max(0, cue.startMs + delta);
    const endMs = Math.max(startMs + 1, cue.endMs + delta);
    return {...cue, startMs, endMs};
  });
}

export function splitCue(cues: Cue[], index: number, splitAtMs?: number): Cue[] {
  if(index < 0 || index >= cues.length) return cues.map(cue => ({...cue}));
  const cue = cues[index];
  const duration = cue.endMs - cue.startMs;
  if(duration < 2) return cues.map(item => ({...item}));
  const requested = splitAtMs != null && Number.isFinite(splitAtMs) ? Math.round(splitAtMs) : NaN;
  const cutMs = Number.isFinite(requested) && requested > cue.startMs && requested < cue.endMs
    ? requested
    : cue.startMs + Math.floor(duration / 2);
  const ratio = (cutMs - cue.startMs) / duration;
  const text = cue.text.trim();
  let first = text;
  let second = text;
  if(text.includes(" ")) {
    const words = text.split(/\s+/).filter(Boolean);
    if(words.length >= 2) {
      let best = 1;
      let bestDifference = Number.POSITIVE_INFINITY;
      for(let wordCount = 1; wordCount < words.length; wordCount++) {
        const characters = words.slice(0, wordCount).join(" ").length;
        const difference = Math.abs(characters / text.length - ratio);
        if(difference < bestDifference) {
          bestDifference = difference;
          best = wordCount;
        }
      }
      first = words.slice(0, best).join(" ");
      second = words.slice(best).join(" ");
    }
  } else if(text.length >= 2) {
    const cut = Math.max(1, Math.min(text.length - 1, Math.round(text.length * ratio)));
    first = text.slice(0, cut);
    second = text.slice(cut);
  }
  return [
    ...cues.slice(0, index),
    {...cue, endMs: cutMs, text: first},
    {...cue, startMs: cutMs, text: second, translation: undefined},
    ...cues.slice(index + 1),
  ];
}

export function mergeCueWithNext(cues: Cue[], index: number): Cue[] {
  if(index < 0 || index >= cues.length - 1) return cues.map(cue => ({...cue}));
  const first = cues[index];
  const second = cues[index + 1];
  const merged: Cue = {
    startMs: first.startMs,
    endMs: Math.max(first.endMs, second.endMs),
    text: [first.text.trim(), second.text.trim()].filter(Boolean).join(" "),
    translation: [first.translation?.trim(), second.translation?.trim()].filter(Boolean).join(" ") || undefined,
    speaker: first.speaker || second.speaker || undefined,
  };
  return [...cues.slice(0, index), merged, ...cues.slice(index + 2)];
}
