import type { Cue, SpeechLanguage } from "./subtitles";

export type Draft = {
  id: string;
  name: string;
  cues: Cue[];
  language?: SpeechLanguage;
};

const storageKey = "subvid-drafts";

export function readDrafts(): Draft[] {
  try {
    return JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  } catch {
    return [];
  }
}

export function writeDrafts(drafts: Draft[]) {
  localStorage.setItem(storageKey, JSON.stringify(drafts));
}
