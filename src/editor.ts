import { readDrafts, writeDrafts } from "./drafts";
import type { Draft } from "./drafts";
import { formatCueTime, parseCueTime, readSubtitles, validCue } from "./subtitles";
import type { Cue, SpeechLanguage } from "./subtitles";

const editor = document.querySelector<HTMLDetailsElement>("#editor")!;
const cueList = document.querySelector<HTMLOListElement>("#cue-list")!;
const template = document.querySelector<HTMLTemplateElement>("#cue-template")!;
const draftSelect = document.querySelector<HTMLSelectElement>("#saved-drafts")!;
const draftName = document.querySelector<HTMLInputElement>("#draft-name")!;
const subtitleFile = document.querySelector<HTMLInputElement>("#subtitle-file")!;
const playbackFile = document.querySelector<HTMLInputElement>("#playback-file")!;
const player = document.querySelector<HTMLAudioElement>("#cue-player")!;
const editorStatus = document.querySelector<HTMLParagraphElement>("#editor-status")!;
const colors = ["#7345b9", "#136c8f", "#98491f", "#157458", "#a43958"];

function setSpeakerColor(row: HTMLElement, speaker: string) {
  const index = Array.from(speaker).reduce((total, letter) => total + letter.charCodeAt(0), 0) % colors.length;
  row.style.setProperty("--speaker-color", speaker ? colors[index] : "");
}

export function setupEditor(
  onEdit: (cues: Cue[], name: string, valid: boolean, language: SpeechLanguage) => void,
  selectedLanguage: () => SpeechLanguage,
) {
  let drafts = readDrafts();
  let active: Draft | undefined;

  function setPlayback(file?: File) {
    if(player.hasAttribute("src")) {
      URL.revokeObjectURL(player.src);
      player.removeAttribute("src");
      player.load();
    }
    player.hidden = !file;
    if(file) player.src = URL.createObjectURL(file);
    cueList.querySelectorAll<HTMLButtonElement>(".cue-play").forEach(button => {
      button.disabled = !file;
    });
  }

  function refreshDrafts() {
    draftSelect.replaceChildren(new Option("Choose a draft", ""));
    for(const draft of drafts) draftSelect.add(new Option(draft.name, draft.id));
    draftSelect.value = active?.id ?? "";
  }

  function saveDraft() {
    if(!active) return;
    try {
      writeDrafts(drafts);
      editorStatus.textContent = "Draft saved on this device";
    } catch {
      editorStatus.textContent = "No space to save this draft. Download a copy before leaving.";
    }
    refreshDrafts();
  }

  function updateCues() {
    if(!active) return;
    const cues = Array.from(cueList.querySelectorAll<HTMLElement>(".cue"), row => {
      const start = row.querySelector<HTMLInputElement>(".cue-start")!;
      const end = row.querySelector<HTMLInputElement>(".cue-end")!;
      const text = row.querySelector<HTMLTextAreaElement>(".cue-text")!;
      const speaker = row.querySelector<HTMLInputElement>(".cue-speaker")!.value.trim();
      const cue = {startMs: parseCueTime(start.value), endMs: parseCueTime(end.value), text: text.value, speaker};
      start.setAttribute("aria-invalid", String(!Number.isSafeInteger(cue.startMs) || cue.startMs < 0));
      end.setAttribute("aria-invalid", String(!Number.isSafeInteger(cue.endMs) || cue.endMs <= cue.startMs));
      text.setAttribute("aria-invalid", String(!cue.text.trim()));
      setSpeakerColor(row, speaker);
      return cue;
    });

    const valid = cues.every(validCue);
    if(valid) {
      active.cues = cues;
      active.name = draftName.value.trim() || "Untitled subtitles";
      saveDraft();
    } else {
      editorStatus.textContent = "Fix the highlighted subtitle fields to save or export.";
    }
    onEdit(cues, draftName.value.trim() || "Untitled subtitles", valid, active.language ?? "en");
  }

  function addRow(cue: Cue) {
    const row = template.content.cloneNode(true) as DocumentFragment;
    const start = row.querySelector<HTMLInputElement>(".cue-start")!;
    start.value = formatCueTime(cue.startMs);
    row.querySelector<HTMLInputElement>(".cue-end")!.value = formatCueTime(cue.endMs);
    row.querySelector<HTMLInputElement>(".cue-speaker")!.value = cue.speaker ?? "";
    setSpeakerColor(row.querySelector<HTMLElement>(".cue")!, cue.speaker ?? "");
    const text = row.querySelector<HTMLTextAreaElement>(".cue-text")!;
    text.value = cue.text;
    const play = row.querySelector<HTMLButtonElement>(".cue-play")!;
    play.disabled = !player.hasAttribute("src");
    play.addEventListener("click", () => {
      const time = parseCueTime(start.value);
      if(!Number.isFinite(time)) return;
      player.currentTime = time / 1_000;
      void player.play().catch(() => {
        editorStatus.textContent = "This file couldn't be played by the browser.";
      });
    });
    row.querySelector(".cue-remove")!.addEventListener("click", () => {
      text.closest(".cue")?.remove();
      updateCues();
    });
    cueList.append(row);
    return text;
  }

  function showDraft(draft: Draft, source?: File) {
    active = draft;
    editor.hidden = false;
    draftName.value = draft.name;
    cueList.replaceChildren();
    setPlayback(source);
    for(const cue of draft.cues) addRow(cue);
    refreshDrafts();
    return draft;
  }

  function createDraft(cues: Cue[], name: string, language: SpeechLanguage, source?: File) {
    const draft = {id: crypto.randomUUID(), name, language, cues: structuredClone(cues)};
    drafts.unshift(draft);
    showDraft(draft, source);
    saveDraft();
  }

  function clear() {
    active = undefined;
    editor.hidden = true;
    editor.open = false;
    cueList.replaceChildren();
    playbackFile.value = "";
    setPlayback();
    refreshDrafts();
  }

  draftSelect.addEventListener("change", () => {
    const draft = drafts.find(item => item.id === draftSelect.value);
    if(!draft) return;
    showDraft(draft);
    editor.open = true;
    updateCues();
  });

  subtitleFile.addEventListener("change", async () => {
    const file = subtitleFile.files?.[0];
    subtitleFile.value = "";
    if(!file) return;
    try {
      const language = selectedLanguage();
      createDraft(readSubtitles(await file.text()), file.name.replace(/\.[^.]+$/, ""), language);
      editor.open = true;
      updateCues();
    } catch (error) {
      editor.hidden = false;
      editor.open = true;
      editorStatus.textContent = error instanceof Error ? error.message : "Couldn't open the subtitle file.";
    }
  });

  playbackFile.addEventListener("change", () => setPlayback(playbackFile.files?.[0]));
  cueList.addEventListener("input", updateCues);
  draftName.addEventListener("change", updateCues);
  document.querySelector("#add-cue")!.addEventListener("click", () => {
    if(!active) return;
    const last = cueList.lastElementChild?.querySelector<HTMLInputElement>(".cue-end");
    const startMs = parseCueTime(last?.value ?? "") || 0;
    addRow({startMs, endMs: startMs + 2_000, text: ""}).focus();
    updateCues();
  });
  document.querySelector("#delete-draft")!.addEventListener("click", () => {
    if(!active || !window.confirm(`Delete the draft “${active.name}”?`)) return;
    const remaining = drafts.filter(draft => draft.id !== active?.id);
    try {
      writeDrafts(remaining);
    } catch {
      editorStatus.textContent = "Couldn't delete the saved draft.";
      return;
    }
    drafts = remaining;
    clear();
    onEdit([], "", true, "en");
  });

  refreshDrafts();
  return {
    clear,
    createDraft,
    setBusy(busy: boolean) {
      draftSelect.disabled = busy;
      subtitleFile.disabled = busy;
      editor.inert = busy;
    },
  };
}
