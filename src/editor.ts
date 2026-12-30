import { estimateDrift } from "./drift";
import { setupTimeline } from "./timeline";
import { readDrafts, writeDrafts } from "./drafts";
import type { Draft } from "./drafts";
import {
  checkCues,
  formatCueTime,
  mergeCueWithNext,
  parseCueTime,
  readSubtitles,
  renameSpeaker,
  replaceCueText,
  splitCue,
  validCue,
} from "./subtitles";
import type { Cue, SpeechLanguage } from "./subtitles";

const editor = document.querySelector<HTMLDetailsElement>("#editor")!;
const cueList = document.querySelector<HTMLOListElement>("#cue-list")!;
const template = document.querySelector<HTMLTemplateElement>("#cue-template")!;
const draftSelect = document.querySelector<HTMLSelectElement>("#saved-drafts")!;
const draftName = document.querySelector<HTMLInputElement>("#draft-name")!;
const subtitleFile = document.querySelector<HTMLInputElement>("#subtitle-file")!;
const playbackFile = document.querySelector<HTMLInputElement>("#playback-file")!;
const mediaPreview = document.querySelector<HTMLDivElement>("#media-preview")!;
const videoPlayer = document.querySelector<HTMLVideoElement>("#video-player")!;
const audioPlayer = document.querySelector<HTMLAudioElement>("#cue-player")!;
const captionOverlay = document.querySelector<HTMLDivElement>("#caption-overlay")!;
const captionPrimary = document.querySelector<HTMLParagraphElement>("#caption-primary")!;
const captionSecondary = document.querySelector<HTMLParagraphElement>("#caption-secondary")!;
const editorStatus = document.querySelector<HTMLParagraphElement>("#editor-status")!;
const checks = document.querySelector<HTMLDivElement>("#cue-checks")!;
const redoButton = document.querySelector<HTMLButtonElement>("#redo-edit")!;
const undoButton = document.querySelector<HTMLButtonElement>("#undo-edit")!;
const speakerFrom = document.querySelector<HTMLSelectElement>("#speaker-from")!;
const speakerTo = document.querySelector<HTMLInputElement>("#speaker-to")!;
const renameSpeakerButton = document.querySelector<HTMLButtonElement>("#rename-speaker")!;
const findText = document.querySelector<HTMLInputElement>("#find-text")!;
const replaceText = document.querySelector<HTMLInputElement>("#replace-text")!;
const replaceAllButton = document.querySelector<HTMLButtonElement>("#replace-all")!;
const driftPreview = document.querySelector<HTMLParagraphElement>("#drift-preview")!;
const applyDrift = document.querySelector<HTMLButtonElement>("#apply-drift")!;
const shiftMs = document.querySelector<HTMLInputElement>("#shift-ms")!;
const applyShiftButton = document.querySelector<HTMLButtonElement>("#apply-shift")!;
const colors = ["#7345b9", "#136c8f", "#98491f", "#157458", "#a43958"];
const maxUndoEntries = 30;

function isVideoFile(file: File) {
  return file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v|mkv|ogv)$/i.test(file.name);
}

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
  let mediaUrl: string | undefined;
  let activePlayer: HTMLMediaElement | undefined;
  let redoStack: Cue[][] = [];
  let editingField: EventTarget | null = null;
  let undoStack: Cue[][] = [];
  let correction: Cue[] | undefined;

  function clearDrift() {
    correction = undefined;
    driftPreview.hidden = true;
    applyDrift.hidden = true;
  }

  const timeline = setupTimeline((index, cue) => {
    if(!active || cueList.querySelector('[aria-invalid="true"]')) return;
    pushUndo();
    const next = active.cues.slice();
    next[index] = cue;
    applyStructuredCues(next, "Updated subtitle timing");
  });

  function clearActiveRows() {
    cueList.querySelectorAll<HTMLElement>(".cue").forEach(row => row.removeAttribute("data-active"));
  }

  function syncCaption() {
    if(!activePlayer || !active) {
      captionOverlay.hidden = true;
      return;
    }
    const currentMs = Math.round(activePlayer.currentTime * 1_000);
    const activeIndex = active.cues.findIndex(cue => currentMs >= cue.startMs && currentMs < cue.endMs);
    const rows = Array.from(cueList.querySelectorAll<HTMLElement>(".cue"));
    rows.forEach((row, index) => {
      if(index === activeIndex) row.dataset.active = "true";
      else row.removeAttribute("data-active");
    });
    if(activeIndex < 0) {
      captionOverlay.hidden = true;
      return;
    }
    const cue = active.cues[activeIndex];
    captionPrimary.textContent = cue.speaker ? `${cue.speaker}: ${cue.text}` : cue.text;
    const translated = cue.translation?.trim();
    if(translated) {
      captionSecondary.textContent = translated;
      captionSecondary.hidden = false;
    } else {
      captionSecondary.textContent = "";
      captionSecondary.hidden = true;
    }
    captionOverlay.hidden = false;
  }

  function setPlayback(file?: File, peaks?: Float32Array) {
    clearDrift();
    for(const element of [videoPlayer, audioPlayer]) {
      element.pause();
      element.removeAttribute("src");
      element.load();
      element.hidden = true;
    }
    if(mediaUrl) {
      URL.revokeObjectURL(mediaUrl);
      mediaUrl = undefined;
    }
    activePlayer = undefined;
    mediaPreview.hidden = true;
    delete mediaPreview.dataset.mode;
    captionOverlay.hidden = true;
    captionPrimary.textContent = "";
    captionSecondary.textContent = "";
    captionSecondary.hidden = true;
    clearActiveRows();

    if(!file) {
      timeline.setMedia();
      cueList.querySelectorAll<HTMLButtonElement>(".cue-play").forEach(button => {
        button.disabled = true;
      });
      return;
    }

    mediaUrl = URL.createObjectURL(file);
    const video = isVideoFile(file);
    const chosen: HTMLMediaElement = video ? videoPlayer : audioPlayer;
    mediaPreview.dataset.mode = video ? "video" : "audio";
    chosen.src = mediaUrl;
    mediaPreview.hidden = false;
    chosen.hidden = false;
    activePlayer = chosen;
    timeline.setMedia(chosen, file, peaks);
    cueList.querySelectorAll<HTMLButtonElement>(".cue-play").forEach(button => {
      button.disabled = false;
    });
    syncCaption();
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

  function updateUndoButton() {
    undoButton.disabled = undoStack.length === 0;
    redoButton.disabled = redoStack.length === 0;
  }

  function pushUndo() {
    if(!active) return;
    editingField = null;
    redoStack = [];
    undoStack.push(structuredClone(active.cues));
    if(undoStack.length > maxUndoEntries) undoStack.shift();
    updateUndoButton();
  }

  function refreshSpeakers() {
    const previous = speakerFrom.value;
    const speakers = [...new Set((active?.cues ?? []).map(cue => (cue.speaker ?? "").trim()).filter(Boolean))].sort(
      (a, b) => a.localeCompare(b),
    );
    speakerFrom.replaceChildren(new Option("Choose a speaker", ""));
    for(const speaker of speakers) speakerFrom.add(new Option(speaker, speaker));
    speakerFrom.value = speakers.includes(previous) ? previous : "";
  }

  function refreshMergeButtons() {
    const rows = Array.from(cueList.querySelectorAll<HTMLElement>(".cue"));
    rows.forEach((row, index) => {
      const merge = row.querySelector<HTMLButtonElement>(".cue-merge");
      if(merge) merge.disabled = index === rows.length - 1;
    });
  }

  function updateCues() {
    if(!active) return;
    clearDrift();
    checks.hidden = true;
    const cues = Array.from(cueList.querySelectorAll<HTMLElement>(".cue"), row => {
      const start = row.querySelector<HTMLInputElement>(".cue-start")!;
      const end = row.querySelector<HTMLInputElement>(".cue-end")!;
      const text = row.querySelector<HTMLTextAreaElement>(".cue-text")!;
      const speaker = row.querySelector<HTMLInputElement>(".cue-speaker")!.value.trim();
      const translation = row.querySelector<HTMLTextAreaElement>(".cue-translation")!.value;
      const cue = {startMs: parseCueTime(start.value), endMs: parseCueTime(end.value), text: text.value, speaker, translation};
      start.setAttribute("aria-invalid", String(!Number.isSafeInteger(cue.startMs) || cue.startMs < 0));
      end.setAttribute("aria-invalid", String(!Number.isSafeInteger(cue.endMs) || cue.endMs <= cue.startMs));
      text.setAttribute("aria-invalid", String(!cue.text.trim()));
      setSpeakerColor(row, speaker);
      return cue;
    });

    const valid = cues.every(validCue);
    if(valid) {
      active.cues = cues;
      timeline.setCues(cues);
      active.name = draftName.value.trim() || "Untitled subtitles";
      saveDraft();
      refreshSpeakers();
    } else {
      editorStatus.textContent = "Fix the highlighted subtitle fields to save or export.";
    }
    onEdit(cues, draftName.value.trim() || "Untitled subtitles", valid, active.language ?? "en");
    syncCaption();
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
    row.querySelector<HTMLTextAreaElement>(".cue-translation")!.value = cue.translation ?? "";
    const play = row.querySelector<HTMLButtonElement>(".cue-play")!;
    play.disabled = !activePlayer;
    play.addEventListener("click", () => {
      const time = parseCueTime(start.value);
      if(!Number.isFinite(time) || !activePlayer) return;
      activePlayer.currentTime = time / 1_000;
      void activePlayer.play().catch(() => {
        editorStatus.textContent = "This file couldn't be played by the browser.";
      });
    });
    row.querySelector(".cue-split")!.addEventListener("click", () => {
      const element = text.closest<HTMLElement>(".cue");
      if(!element || !active || cueList.querySelector('[aria-invalid="true"]')) return;
      const index = Array.from(cueList.children).indexOf(element);
      const cue = active.cues[index];
      if(!cue) return;
      const playheadMs = activePlayer ? Math.round(activePlayer.currentTime * 1_000) : NaN;
      const splitAtMs = Number.isFinite(playheadMs) && playheadMs > cue.startMs && playheadMs < cue.endMs
        ? playheadMs
        : undefined;
      const next = splitCue(active.cues, index, splitAtMs);
      if(next.length === active.cues.length) return;
      pushUndo();
      applyStructuredCues(next, "Split subtitle");
    });
    row.querySelector(".cue-merge")!.addEventListener("click", () => {
      const element = text.closest<HTMLElement>(".cue");
      if(!element || !active || cueList.querySelector('[aria-invalid="true"]')) return;
      const index = Array.from(cueList.children).indexOf(element);
      const next = mergeCueWithNext(active.cues, index);
      if(next.length === active.cues.length) return;
      pushUndo();
      applyStructuredCues(next, "Merged subtitle");
    });
    row.querySelector(".cue-remove")!.addEventListener("click", () => {
      if(!cueList.querySelector('[aria-invalid="true"]')) pushUndo();
      text.closest(".cue")?.remove();
      updateCues();
      refreshSpeakers();
      refreshMergeButtons();
    });
    cueList.append(row);
    return text;
  }

  function renderCues(cues: Cue[]) {
    clearDrift();
    checks.hidden = true;
    cueList.replaceChildren();
    for(const cue of cues) addRow(cue);
    refreshSpeakers();
    refreshMergeButtons();
  }

  function applyStructuredCues(nextCues: Cue[], statusText: string) {
    if(!active) return;
    renderCues(nextCues);
    const valid = nextCues.every(validCue);
    if(valid) {
      active.cues = nextCues;
      timeline.setCues(nextCues);
      active.name = draftName.value.trim() || "Untitled subtitles";
      saveDraft();
      onEdit(nextCues, active.name, true, active.language ?? "en");
      syncCaption();
      editorStatus.textContent = statusText;
    } else {
      updateCues();
    }
  }

  function undoEdit(redo = false) {
    const previous = (redo ? redoStack : undoStack).pop();
    if(!previous || !active) return;
    editingField = null;
    const history = redo ? undoStack : redoStack;
    if(redo || JSON.stringify(active.cues) !== JSON.stringify(previous)) {
      history.push(structuredClone(active.cues));
    }
    updateUndoButton();
    applyStructuredCues(previous, redo ? "Redid the last edit" : "Undid the last edit");
  }

  function showDraft(draft: Draft, source?: File, peaks?: Float32Array) {
    active = draft;
    editingField = null;
    redoStack = [];
    undoStack = [];
    updateUndoButton();
    editor.hidden = false;
    draftName.value = draft.name;
    clearDrift();
    checks.hidden = true;
    cueList.replaceChildren();
    timeline.setCues(draft.cues);
    setPlayback(source, peaks);
    for(const cue of draft.cues) addRow(cue);
    refreshSpeakers();
    refreshMergeButtons();
    syncCaption();
    refreshDrafts();
    return draft;
  }

  function createDraft(cues: Cue[], name: string, language: SpeechLanguage, source?: File, peaks?: Float32Array) {
    const draft = {id: crypto.randomUUID(), name, language, cues: structuredClone(cues)};
    drafts.unshift(draft);
    showDraft(draft, source, peaks);
    saveDraft();
  }

  function clear() {
    active = undefined;
    editingField = null;
    redoStack = [];
    undoStack = [];
    updateUndoButton();
    editor.hidden = true;
    editor.open = false;
    clearDrift();
    checks.hidden = true;
    cueList.replaceChildren();
    playbackFile.value = "";
    timeline.setCues([]);
    setPlayback();
    refreshSpeakers();
    refreshDrafts();
  }

  for(const element of [videoPlayer, audioPlayer]) {
    for(const eventName of ["timeupdate", "seeked", "ended", "loadedmetadata"]) {
      element.addEventListener(eventName, () => {
        if(element !== activePlayer) return;
        timeline.sync();
        syncCaption();
      });
    }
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
  cueList.addEventListener("focusout", () => {
    editingField = null;
  });
  cueList.addEventListener("input", event => {
    if(event.target instanceof HTMLInputElement && event.target.type === "checkbox") return;
    if(editingField !== event.target && !cueList.querySelector('[aria-invalid="true"]')) {
      pushUndo();
      editingField = event.target;
    }
    updateCues();
  });
  draftName.addEventListener("change", updateCues);
  document.querySelector("#add-cue")!.addEventListener("click", () => {
    if(!active) return;
    pushUndo();
    const last = cueList.lastElementChild?.querySelector<HTMLInputElement>(".cue-end");
    const startMs = parseCueTime(last?.value ?? "") || 0;
    addRow({startMs, endMs: startMs + 2_000, text: ""}).focus();
    updateCues();
    refreshSpeakers();
    refreshMergeButtons();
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

  undoButton.addEventListener("click", () => undoEdit());
  redoButton.addEventListener("click", () => undoEdit(true));
  document.addEventListener("keydown", event => {
    if(!((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z")) return;
    const target = event.target;
    if(!(target instanceof Node) || !editor.contains(target)) return;
    if(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
    if(editor.inert) return;
    if(!(event.shiftKey ? redoStack : undoStack).length) return;
    event.preventDefault();
    undoEdit(event.shiftKey);
  });

  document.querySelector("#check-cues")!.addEventListener("click", () => {
    if(!active || cueList.querySelector('[aria-invalid="true"]')) return;
    checks.replaceChildren();
    checks.hidden = false;
    for(const {index, message} of checkCues(active.cues)) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `${index + 1} · ${message}`;
      button.addEventListener("click", () => {
        cueList.children[index].querySelector<HTMLTextAreaElement>(".cue-text")?.focus();
      });
      checks.append(button);
    }
    if(!checks.children.length) checks.textContent = "No timing or reading speed issues found.";
  });

  renameSpeakerButton.addEventListener("click", () => {
    if(!active || cueList.querySelector('[aria-invalid="true"]')) return;
    const {cues, count} = renameSpeaker(active.cues, speakerFrom.value, speakerTo.value);
    if(!count) {
      editorStatus.textContent = "No subtitles use that speaker.";
      return;
    }
    pushUndo();
    applyStructuredCues(cues, `Updated ${count} subtitle${count === 1 ? "" : "s"}`);
    speakerTo.value = "";
  });

  replaceAllButton.addEventListener("click", () => {
    if(!active || cueList.querySelector('[aria-invalid="true"]')) return;
    const {cues, count} = replaceCueText(active.cues, findText.value, replaceText.value);
    if(!count) {
      editorStatus.textContent = "Nothing matched that text.";
      return;
    }
    if(!cues.every(validCue)) {
      editorStatus.textContent = "The replacement would leave a subtitle empty.";
      return;
    }
    pushUndo();
    applyStructuredCues(cues, `Replaced ${count} match${count === 1 ? "" : "es"}`);
  });

  document.querySelector("#check-drift")!.addEventListener("click", () => {
    clearDrift();
    driftPreview.hidden = false;
    const {peaks, durationMs} = timeline.waveform();
    if(!active || !peaks || !durationMs) {
      driftPreview.textContent = "Attach media and wait for the waveform to load.";
      return;
    }
    if(cueList.querySelector('[aria-invalid="true"]')) {
      driftPreview.textContent = "Fix the highlighted subtitles before checking drift.";
      return;
    }
    const next = estimateDrift(active.cues, peaks, durationMs);
    if(!next) {
      driftPreview.textContent = "No reliable match. Try shifting the timing manually.";
      return;
    }
    const changes = next.map((cue, index) => cue.startMs - active!.cues[index].startMs);
    if(changes.every(delta => delta === 0)) {
      driftPreview.textContent = "No timing change suggested.";
      return;
    }
    const first = active.cues.reduce((a, cue, i, cues) => cue.startMs < cues[a].startMs ? i : a, 0);
    const last = active.cues.reduce((a, cue, i, cues) => cue.startMs > cues[a].startMs ? i : a, 0);
    const shift = (delta: number) => `${delta > 0 ? "+" : ""}${delta} ms`;
    driftPreview.textContent = `All ${next.length} subtitles · First ${shift(changes[first])} · Last ${shift(changes[last])}`;
    correction = next;
    applyDrift.hidden = false;
  });

  applyDrift.addEventListener("click", () => {
    if(!correction) return;
    pushUndo();
    applyStructuredCues(correction, "Corrected subtitle drift");
  });

  applyShiftButton.addEventListener("click", () => {
    if(!active || cueList.querySelector('[aria-invalid="true"]')) return;
    const delta = Number(shiftMs.value);
    if(!Number.isSafeInteger(delta) || delta === 0) {
      editorStatus.textContent = "Enter a timing shift other than 0 ms.";
      return;
    }
    const selected = Array.from(cueList.querySelectorAll<HTMLInputElement>(".cue-select"), box => box.checked);
    const all = !selected.includes(true);
    const next = active.cues.map((cue, index) => {
      if(!all && !selected[index]) return cue;
      return {...cue, startMs: cue.startMs + delta, endMs: cue.endMs + delta};
    });
    if(!next.every(validCue)) {
      editorStatus.textContent = "The shift would put a subtitle outside the supported time range.";
      return;
    }
    pushUndo();
    applyStructuredCues(next, `Shifted timing by ${delta > 0 ? "+" : ""}${delta} ms`);
    cueList.querySelectorAll<HTMLInputElement>(".cue-select").forEach((box, index) => {
      box.checked = selected[index];
    });
  });

  refreshDrafts();
  refreshSpeakers();
  updateUndoButton();
  return {
    clear,
    createDraft,
    setTranslation(lines: string[]) {
      if(!active || active.cues.length !== lines.length) return;
      pushUndo();
      applyStructuredCues(active.cues.map((cue, index) => ({...cue, translation: lines[index]})), "Translated subtitles");
    },
    setBusy(busy: boolean) {
      draftSelect.disabled = busy;
      subtitleFile.disabled = busy;
      editor.inert = busy;
    },
  };
}
