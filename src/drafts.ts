import type { Cue } from "./subtitles";

export type Draft = {
  id: string;
  name: string;
  cues: Cue[];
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
