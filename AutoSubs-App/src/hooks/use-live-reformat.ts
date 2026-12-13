import * as React from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { useErrorDialog } from "@/contexts/ErrorDialogContext";
import {
  useSubtitleDocument,
  type SubtitleDocumentSnapshot,
} from "@/contexts/SubtitleDocumentContext";
import { describeError } from "@/lib/transcription";
import {
  formatSettingsEqual,
  pickFormatSettings,
  type FormatSettings,
} from "@/lib/format-settings";
import { useSettingsStore } from "@/stores/settings-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

// Minimum gap between reformats. A change after a quiet spell applies at once;
// a burst is coalesced into one reformat at the end of the gap.
const REFORMAT_INTERVAL_MS = 100;

interface UndoPoint {
  snapshot: SubtitleDocumentSnapshot;
  reformatGeneration: number;
  /** The format before the changes, for transcripts that don't store one. */
  format: FormatSettings;
}

/** The Format controls' values, without copying so equal values don't re-render. */
function selectFormat(s: FormatSettings): FormatSettings {
  return {
    textDensity: s.textDensity,
    customMaxCharsPerLine: s.customMaxCharsPerLine,
    customMaxWordsPerLine: s.customMaxWordsPerLine,
    customDensityUnit: s.customDensityUnit,
    maxLinesPerSubtitle: s.maxLinesPerSubtitle,
    textCase: s.textCase,
    removePunctuation: s.removePunctuation,
    enableCensor: s.enableCensor,
    censoredWords: s.censoredWords,
    activeCensorLists: s.activeCensorLists,
    censorStyle: s.censorStyle,
    readingSpeed: s.readingSpeed,
    minCueDuration: s.minCueDuration,
    maxCueDuration: s.maxCueDuration,
    minCueGap: s.minCueGap,
    formatStyle: s.formatStyle,
    customTiming: s.customTiming,
  };
}

/** Show a format in the Format controls, which are also the next run's format. */
function showFormatInControls(format: FormatSettings) {
  const current = pickFormatSettings(useSettingsStore.getState());
  if (!formatSettingsEqual(current, format)) {
    useSettingsStore.setState(pickFormatSettings(format));
  }
}

/**
 * Keeps the open transcript in step with the Format controls.
 *
 * - Opening a transcript shows its format in the controls.
 * - Changing a control reformats the open transcript straight away; the
 *   subtitles on the right are the preview, so nothing is applied by hand.
 * - One Undo puts back the transcript as it was before this run of changes.
 *   Editing a subtitle by hand ends the run, so Undo never discards an edit.
 */
export function useLiveReformat() {
  const { t } = useTranslation();
  const { showError } = useErrorDialog();
  const {
    currentSubtitleDocumentFilename: filename,
    documentFormatSettings,
    editGeneration,
    reformatGeneration,
    reformatSubtitles,
    captureDocumentSnapshot,
    restoreDocumentSnapshot,
  } = useSubtitleDocument();
  const isReviewing = useWorkspaceStore((s) => s.rightView === "document");
  const format = useSettingsStore(useShallow(selectFormat));

  // The format the subtitles on screen were made with.
  const appliedRef = React.useRef<FormatSettings | null>(null);
  const [undoPoint, setUndoPoint] = React.useState<UndoPoint | null>(null);
  const undoPointRef = React.useRef(undoPoint);
  undoPointRef.current = undoPoint;
  // Set as soon as a run takes the undo snapshot, before it resolves, so a run
  // that starts meanwhile doesn't snapshot a half-reformatted transcript.
  const undoTakenRef = React.useRef(false);
  const lastRunRef = React.useRef(0);
  const documentFormatRef = React.useRef(documentFormatSettings);
  documentFormatRef.current = documentFormatSettings;
  // The context recreates these every render; read the latest through refs so
  // a re-render doesn't restart the debounce.
  const actionsRef = React.useRef({ captureDocumentSnapshot, reformatSubtitles, restoreDocumentSnapshot, reformatGeneration });
  actionsRef.current = { captureDocumentSnapshot, reformatSubtitles, restoreDocumentSnapshot, reformatGeneration };

  // Arriving at a transcript, a different one or the same one again after
  // going back to the source: show its format, with nothing to undo. Settings
  // changed meanwhile were for the next run and must not reformat it.
  React.useEffect(() => {
    if (!isReviewing) return;
    undoTakenRef.current = false;
    setUndoPoint(null);
    if (!filename) {
      appliedRef.current = null;
      return;
    }
    const stored = documentFormatRef.current;
    if (stored) {
      appliedRef.current = stored;
      showFormatInControls(stored);
    } else {
      // An older transcript doesn't record its format. Take the controls as
      // matching it; the first change made will reformat it.
      appliedRef.current = pickFormatSettings(useSettingsStore.getState());
    }
  }, [filename, isReviewing]);

  // A manual edit ends the run of format changes that Undo would revert.
  React.useEffect(() => {
    undoTakenRef.current = false;
    setUndoPoint(null);
  }, [editGeneration]);

  React.useEffect(() => {
    if (!isReviewing || !filename || !appliedRef.current) return;
    if (formatSettingsEqual(format, appliedRef.current)) return;

    const target = pickFormatSettings(format);
    const run = async () => {
      const previous = appliedRef.current;
      appliedRef.current = target;
      lastRunRef.current = performance.now();
      const generationBefore = actionsRef.current.reformatGeneration;
      let claimed = false;
      let pointTaken = false;
      try {
        if (!undoTakenRef.current && previous) {
          claimed = true;
          undoTakenRef.current = true;
          const snapshot = await actionsRef.current.captureDocumentSnapshot();
          if (snapshot) {
            pointTaken = true;
            setUndoPoint((point) => point ?? { snapshot, format: previous, reformatGeneration: generationBefore });
          } else {
            undoTakenRef.current = false;
          }
        }
        await actionsRef.current.reformatSubtitles(target);
      } catch (error) {
        console.error("Failed to reformat subtitles:", error);
        appliedRef.current = previous;
        if (claimed && !pointTaken) undoTakenRef.current = false;
        const { title, message, detail } = describeError(error, t("errorDialog.reformatFailed"));
        showError({ title, message, detail });
      }
    };

    // Leading edge: run now unless a run started within the interval. A change
    // inside the interval waits for its end, and newer changes replace it.
    const wait = Math.max(0, lastRunRef.current + REFORMAT_INTERVAL_MS - performance.now());
    let timer: number | undefined;
    if (wait > 0) timer = window.setTimeout(run, wait);
    else void run();

    return () => window.clearTimeout(timer);
  }, [format, isReviewing, filename, showError, t]);

  const undo = React.useCallback(async () => {
    const point = undoPointRef.current;
    if (!point) return;
    undoTakenRef.current = false;
    setUndoPoint(null);
    const format = point.snapshot.formatSettings ?? point.format;
    // Set first, so putting the controls back doesn't trigger a reformat.
    appliedRef.current = format;
    showFormatInControls(format);
    try {
      await actionsRef.current.restoreDocumentSnapshot(point.snapshot);
    } catch (error) {
      console.error("Failed to undo reformat:", error);
      const { title, message, detail } = describeError(error, t("errorDialog.reformatFailed"));
      showError({ title, message, detail });
    }
  }, [showError, t]);

  const canUndo = undoPoint !== null
    && undoPoint.snapshot.filename === filename
    && undoPoint.reformatGeneration !== reformatGeneration;
  return { canUndo, undo };
}
