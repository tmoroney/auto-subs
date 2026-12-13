# Two-pane workspace redesign: implementation plan

Status: proposed, 2026-11-29. Builds on the calm two-screen redesign already on `main`.

## Goals

1. **One set of formatting controls.** Remove the Reformat popover. The left pane's Format section is the only place formatting is edited, and the subtitle list on the right is never covered.
2. **Batch transcription of files.** Queue several audio/video files and run them with one settings snapshot. Timelines keep the single-run flow.
3. **Fewer overlays.** Models, caption output and speaker editing open inside a pane, not in popovers.

## The agreed design

### Each pane has one job

| | Left pane: how | Right pane: what |
|---|---|---|
| Setup | Sample text preview, Format, Transcription | Source: Timeline/File switch, connection chip, track picker or file queue |
| Running | Same, with Transcription locked ("Changes apply to next run") | Progress (single run) or per-file queue (batch) |
| Review | `Format \| Speakers` switch, Transcription collapsed to one line with Re-run | Subtitle list for one file, or the All files queue |

- **One primary action in the right footer**: Generate / Generate all (N), then Cancel while running, then Export / Export all (N) / Add to timeline.
- **New** in the right header returns to Source. It warns only if unsaved edits would be lost (they never are today, because edits are saved as they happen, so in practice it never warns).
- **Settings stays a dialog** opened from the gear.

### Scope rule

The left pane edits whatever the right pane is showing.

- **One file open** (`‹ All files · interview.wav`): Format and Speakers apply to that file only. A one-file run looks exactly like this.
- **All files list**: Format applies to every finished file in the batch. Speakers lists every file's speakers grouped under file-name dividers.
- A blue scope line at the top of the left pane ("Editing interview.wav" / "Editing all 3 files") states the scope.
- A batch-wide Format change overrides per-file reformatting. Undo reverts it.

### Navigation

- Subpages are reached by drilling in and back with `‹`. The back control lives **in the pane's titlebar row**, next to the traffic lights on the left or in the title row on the right. It never gets its own row, so there is no empty strip beside it.
- Left subpages: Models (from the Model row) and Caption output (from Add to timeline, see the open questions).
- Right subpage: one file from the batch queue.

### Formatting

- Rows: Line count, Text density, Text case, Remove punctuation, Censor words.
- Censor words is an expandable row (word lists, custom words, censor style), opened with its pencil and closed with Done. Only one row is expanded at a time.
- **Live reformat with a single Undo.** No Apply/Cancel. Manual text corrections survive reformatting through the existing `preserveSubtitleEdits`.
- Before generation, a **sample text** card renders a few fixed cues through the real formatter (`reformat_subtitles`), so line breaks, case, punctuation and censoring show exactly as they will. This is a text preview, not caption styling.

### Transcription section

Language, Model (opens the Models subpage), Speaker labels (on/off, count, lighter model), Vocabulary and context. The rest of the current Options row (translate, Whisper word refinement, VAD, GPU, forced alignment) goes in a **More options** expandable row. In review the whole section collapses to `English · Orukeet · Re-run…`.

### Speakers

- Shown only once a transcript has speaker data.
- Each speaker row has a colour dot, name, cue count, a filter button and a pencil. The pencil expands the row in place: name, individual style (None / Fill / Outline + colour) and output track. Output track is hidden for file transcripts with no editor connected.
- Clicking a speaker dot in the subtitle list switches the left pane to Speakers and expands that speaker. The clicked cue stays highlighted.
- In the All files scope the list is grouped by file with dividers, and the filter button is hidden. Names are per file and there is no cross-file speaker matching.

---

## What the code looks like today

These facts shape the plan:

- **Layout** is in [App.tsx](../AutoSubs-App/src/App.tsx). `TranscriptionPanel` sits on the left, and `SubtitleViewerPanel` / `DraftTranscriptPanel` sit in a resizable right panel that can be closed (`showSubtitleViewer`). On narrow windows it falls back to a full-screen overlay.
- **The run flow** is in [transcription-panel.tsx](../AutoSubs-App/src/components/transcription/transcription-panel.tsx) `runTranscription()`. It handles a single `fileInput`, calls `ensure_models` and `transcribe_audio`, then `processTranscriptionResults`, which saves **and opens** the document.
- **The backend runs one transcription at a time** (`ACTIVE_TRANSCRIPTION` mutex in `transcription_api.rs`), with a global `SHOULD_CANCEL` flag. Progress events (`labeled-progress`, `segment-updated`) don't say which file they belong to. **A sequential batch needs no backend change**, because only one file is ever in flight.
- **Reformat** (`reformatSubtitles` in [SubtitleDocumentContext.tsx](../AutoSubs-App/src/contexts/SubtitleDocumentContext.tsx)) reads the **global** settings store and rewrites `subtitles` + `editedSegments` in the document. Documents do **not** record which format settings produced them.
- **The Reformat popover** is driven by `showReformat` in [subtitle-viewer-panel.tsx](../AutoSubs-App/src/components/subtitles/subtitle-viewer-panel.tsx), and its controls come from [text-formatting-panel.tsx](../AutoSubs-App/src/components/settings/text-formatting-panel.tsx).
- **Caption output** (`OutputPanel`, `output-panel-store.ts`) slides inside the subtitle viewer. That is the back-button layout that looked bad.
- **The file picker** in [source-section.tsx](../AutoSubs-App/src/components/transcription/source-section.tsx) uses `open({ multiple: false })`.
- **Speaker editing** is in [speaker-settings.tsx](../AutoSubs-App/src/components/common/speaker-settings.tsx) and [speaker-chips.tsx](../AutoSubs-App/src/components/subtitles/speaker-chips.tsx).

---

## Phases

Each phase is one PR that ships on its own and leaves the app working.

### Phase 1: Workspace shell and state

**New `src/stores/workspace-store.ts`** (zustand, not persisted) as the single source of what each pane shows:

```ts
type RightView =
  | { kind: "source" }
  | { kind: "running" }                       // single run
  | { kind: "queue"; batchId: string }        // All files
  | { kind: "document"; filename: string; fromBatch?: string };

type LeftSubpage = null | "models" | "output";
type LeftTab = "format" | "speakers";

interface WorkspaceState {
  right: RightView;
  leftTab: LeftTab;
  leftSubpage: LeftSubpage;
  expandedRow: string | null;   // "censor" | "more-options" | `speaker:${id}` (one at a time)
  // derived: scope = right.kind === "queue" ? batch : right.kind === "document" ? file : setup
}
```

- **`PaneHeader`** component (`src/components/layout/pane-header.tsx`) with slots `leading` (traffic-light spacer on the left pane), `back?: { label, onClick }`, `title`, `actions`. Both panes use it. This puts the back control in the titlebar row.
- **App.tsx**: the right pane is always mounted. Remove `showSubtitleViewer`, the open/close animations and the close button. Keep the drag-to-resize divider and the persisted `subtitlePanelWidth`.
- **Narrow windows** (below `MIN_TRANSCRIPTION_PANEL_WIDTH + MIN_SUBTITLE_PANEL_WIDTH`): show one pane at a time with a `Setup | Subtitles` switch in the titlebar, instead of the overlay.
- **`RightPaneFooter`** computes the single primary action from `right.kind`, the run state and the integration.
- Move `integration-status.tsx` (the connection chip) into the right header next to the Timeline/File switch.

Done when the app has the same features as today in the new shell: source on the right, progress and draft on the right, subtitles on the right. The Reformat popover still works at this point.

### Phase 2: Left pane, Format and the sample preview

- Split `text-formatting-panel.tsx` into **`FormatSection`** (`src/components/format/format-section.tsx`) with rows built on `ItemDescription`. Add a **`CensorRow`** expandable built from the current censor dialog content.
- **`SamplePreview`**: a fixed set of 3–4 sample segments with word timings (one English sample in `src/lib/sample-transcript.ts`, including a censorable word and punctuation) run through `reformatSubtitles` from `formatting-api.ts`, debounced by 150 ms. Show the first 2 resulting cues.
- **`TranscriptionSection`**: Language, Model row (opens the Models subpage in phase 5; the existing picker until then), Speaker labels (`diarize-selector.tsx`), Vocabulary and context (`customPrompt` editor moved out of `format-row`), and **More options** (the remaining toggles from `options-row.tsx` / `settings-dropdown.tsx`).
- Setup layout: preview, then Format, then Transcription. Review layout: `Format | Speakers` switch (Speakers disabled until phase 4), Format, then a one-line Transcription summary with **Re-run…**. Re-run returns to Source with the same input preselected.
- Delete `format-row.tsx`, `options-row.tsx` and `section-row.tsx` once nothing references them.

### Phase 3: Live reformat, Undo and per-document format

**Store format settings with each document.** Add `formatSettings` (density, custom limits, maxLines, textCase, removePunctuation, enableCensor, censor lists/words/style) to the document JSON in `saveSubtitleDocument` / `updateSubtitleDocument`. Older documents without it fall back to the current global settings. No migration is needed.

**Behaviour:**

- Setup scope: Format edits the global settings store. Those become the next run's defaults.
- File scope: Format edits the open document's `formatSettings` **and** the global store, so the last-used format carries forward to the next run.
- Opening a document loads its `formatSettings` into the Format section.

**Live reformat:**

- `reformatSubtitles(settings)` takes the settings explicitly instead of reading the store, plus an optional `filename`, so batch scope can reformat documents that aren't open.
- A change in file scope triggers reformat after a 200 ms debounce. Abort a stale result if a newer change arrived (generation counter).
- **Undo**: before the first reformat in a burst of changes, snapshot `{ subtitles, editedSegments, formatSettings }`. Show a `Reformatted · Undo` row in the left pane until the next reformat or document switch. Undo writes the snapshot back with `updateSubtitleDocument` and restores the controls.
- **Stay near the same cue**: before reformatting, record the start time of the first visible cue in `subtitle-list.tsx`. Afterwards, scroll the virtualizer to the cue that contains that time.
- Remove `showReformat`, `onReformatOpenChange` and `handleApplyReformat` from `subtitle-viewer-panel.tsx`. If a Reformat button stays in the subtitle header, it only switches the left pane to Format and focuses it.

Tests (`scripts/*.test.ts` style or alongside utils): `formatSettings` round-trips through save and load, manual edits survive two reformats in a row, and Undo restores byte-identical segments.

### Phase 4: Speakers tab

- **`SpeakersSection`** (`src/components/speakers/speakers-section.tsx`): rows built from the current speaker data, with the expanded body reusing the fields of `speaker-settings.tsx` (name, style segmented control plus colour, output track). Hide Output track when `right.kind === "document"` and the source is a standalone file with no editor connected.
- Filter: add `speakerFilter: string | null` to the subtitle list. A chip in the right header ("Host only ×") clears it.
- Clicking a dot in `subtitle-list.tsx`: `setLeftTab("speakers")`, `expandedRow = speaker:<id>`, highlight the cue. This replaces the current speaker popover. Keep "Change speaker" for reassigning a cue.
- Hide the tab when the open document has no speakers.
- Retire `speaker-chips.tsx` and the Edit Speakers dialog once the tab covers them.

### Phase 5: Left subpages (Models, Caption output)

- **Models**: left subpage with the `PaneHeader` back control `‹ Setup`. Content is `model-manager.tsx` + `model-picker.tsx` merged into one list (select, download with progress and retry, remove, import). Selecting an installed model goes back. Downloading or removing keeps the list open.
- **Caption output**: move `OutputPanel` out of the subtitle viewer into a left subpage `‹ Format`, opened by the right footer's **Add to timeline**. While it's open, the footer button confirms the send. `output-panel-store.ts` becomes `leftSubpage === "output"`.
- Esc closes a subpage. Focus returns to the control that opened it.

### Phase 6: Batch transcription

**Picking files**

- `open({ multiple: true })` plus Tauri webview drag and drop on the right pane's drop zone (filter with `isSupportedMediaFile`). Files are listed with a remove (×) button. Adding more appends to the list, and duplicates are ignored.
- The batch UI is hidden in Timeline mode.

**New `src/stores/batch-store.ts`**

```ts
interface BatchItem {
  id: string; path: string; name: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  progress: number; error?: string; filename?: string; speakerCount?: number;
}
interface Batch { id: string; items: BatchItem[]; snapshot: RunSnapshot; }
```

**Refactor the run**

- Pull the body of `runTranscription()` into `src/lib/run-transcription.ts`: `transcribeSource(source, snapshot, { signal })`, which returns the transcript. `RunSnapshot` is everything currently read from the settings store at run start (model, language, options, format, censor words, model paths).
- Split `processTranscriptionResults` into `saveTranscriptionResult(...) => { filename, speakers }` (no state changes) and the existing `openStoredSubtitleDocument`. A single run saves and then opens. A batch only saves, so a newly finished file never steals focus.
- `runBatch(batch)`: call `ensure_models` once, then for each item in turn run `transcribeSource`, save, and update the item. A failure marks the item and continues. Cancel calls `cancel_transcription`, marks the running item cancelled and the rest cancelled. Failed and cancelled items get **Retry**.
- Progress: route `labeled-progress` to the running item's `progress`. The per-step list from `ProgressContext` shows only for the item that is open in the right pane. The live draft preview (`livePreviewSegments`) shows when the user opens the running item.
- Lock the Transcription section while the batch runs. Format edits during a run apply to the setup defaults, not to the running batch, and the scope line says so.

**Queue view and batch scope**

- `right.kind === "queue"`: rows with status, progress bar, speaker count and **Open ›**. The footer shows **Cancel** while running and **Export all (N)** when finished.
- Opening an item: `right = document(filename, fromBatch)`, header `‹ All files · name`.
- Batch-scope Format: reformat each `done` document in turn with the new settings. Undo snapshots every document. Show progress in the scope line ("Reformatting 2 of 3").
- Batch-scope Speakers: read each document's speakers (`readSubtitleDocument`), group them under dividers, and write back per file through `updateSpeakers`-style per-filename saves.
- **Export all**: choose the format (same menu as Export), then a folder (`open({ directory: true })`). Write `<source name>.<ext>` for each document with `buildSubtitleExportContent`, adding a suffix on name clashes. Add a helper `exportSubtitleDocumentsToFolder` in `utils/subtitle-export.ts`.
- The batch is not persisted. Each finished file is already in History, so closing the app loses only the grouping.

### Phase 7: i18n, polish, QA

- New strings (scope line, sample text, More options, Speakers tab, batch statuses, Export all, Retry, Undo row, Re-run, drop zone) in **all 8 locales**, edited with a script. Remove orphaned keys (`subtitles.reformat` if the button goes, the Edit Speakers dialog strings, `actionBar.*` keys no longer used). Run the budget check from AGENTS.md.
- Keyboard: Tab order follows left then right. Esc closes the expanded row, then the subpage. Undo works with Cmd/Ctrl+Z when focus is in the Format section (not in a cue editor, where native undo owns typing).
- Check at the minimum window size and in narrow mode, in light and dark themes, with Resolve, Premiere and standalone.
- Test with small models (Tiny/Base, Moonshine). A batch of 3 short clips covers every status.

### Phase 8 (separate): UI SDK migration

Do this after the layout has shipped, one component family per PR (buttons/inputs, then segmented control and switches, then menus and dialog). Changing the layout and the component library in the same PR makes regressions impossible to attribute. Before starting, check that UI SDK works alongside the existing Radix/shadcn primitives and Tailwind theme tokens.

---

## Open questions

1. **Caption output placement.** The plan puts it in a left subpage opened from Add to timeline. The alternative is a right-pane subpage, which keeps subtitles visible less often. Left seems right, because it is configuration.
2. **Per-document format.** Storing `formatSettings` per document is required for the scope rule. Should opening an old transcript change the setup defaults? The plan says no: only editing does.
3. **Sample text language.** English only, or a sample per script (Latin, CJK, RTL) chosen from the selected language? Start with English and add CJK if the line-breaking preview proves misleading there.
4. **More options vs Settings dialog.** GPU and VAD are rarely changed. They could move into the Settings dialog entirely, leaving More options with only translate and word refinement.

## Suggested PR order

1 → 2 → 3 → 4 → 5 → 6 → 7, with 8 later. Phases 4 and 5 don't depend on each other and can run in parallel after phase 3. Phase 6 needs phase 3 (explicit-settings reformat, per-document format) and phase 1 (right-pane views).
