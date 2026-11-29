import * as React from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { useErrorDialog } from "@/contexts/ErrorDialogContext";
import {
  useSubtitleDocument,
  type SubtitleDocumentSnapshot,
} from "@/contexts/SubtitleDocumentContext";
import { describeError } from "@/components/transcription/utils";
import {
  FORMAT_SETTING_KEYS,
  formatSettingsEqual,
  pickFormatSettings,
  type FormatSettings,
} from "@/lib/format-settings";
import { useBatchStore } from "@/stores/batch-store";
import { useSettingsStore } from "@/stores/settings-store";

/** A batch reformat touches several files, so wait a little longer to settle. */
const BATCH_REFORMAT_DEBOUNCE_MS = 300;

function selectFormat(s: FormatSettings): FormatSettings {
  const picked = {} as Record<string, unknown>;
  for (const key of FORMAT_SETTING_KEYS) picked[key] = s[key];
  return picked as FormatSettings;
}

/**
 * While the batch queue is showing, the Format controls apply to every
 * finished file in it: each change reformats them one after another. One
 * Undo puts them all back. This overrides any formatting done to a single
 * file, which Undo also restores.
 */
export function useBatchReformat(active: boolean) {
  const { t } = useTranslation();
  const { showError } = useErrorDialog();
  const { reformatSubtitles, captureDocumentSnapshot, restoreDocumentSnapshot } = useSubtitleDocument();
  const format = useSettingsStore(useShallow(selectFormat));
  const filenames = useBatchStore(
    useShallow((s) => s.items.flatMap((item) => (item.status === "done" && item.filename ? [item.filename] : []))),
  );

  const appliedRef = React.useRef<FormatSettings | null>(null);
  const [undo, setUndo] = React.useState<{ snapshots: SubtitleDocumentSnapshot[]; format: FormatSettings } | null>(null);
  const undoRef = React.useRef(undo);
  undoRef.current = undo;
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const actionsRef = React.useRef({ reformatSubtitles, captureDocumentSnapshot, restoreDocumentSnapshot });
  actionsRef.current = { reformatSubtitles, captureDocumentSnapshot, restoreDocumentSnapshot };
  const filenamesRef = React.useRef(filenames);
  filenamesRef.current = filenames;

  // On arriving at the queue, the files are in the format the controls show
  // (the batch ran with it); nothing to undo yet.
  React.useEffect(() => {
    if (!active) return;
    appliedRef.current = pickFormatSettings(useSettingsStore.getState());
    setUndo(null);
  }, [active]);

  React.useEffect(() => {
    if (!active || !appliedRef.current || filenamesRef.current.length === 0) return;
    if (formatSettingsEqual(format, appliedRef.current)) return;

    const target = pickFormatSettings(format);
    const timer = window.setTimeout(async () => {
      const previous = appliedRef.current!;
      appliedRef.current = target;
      const files = filenamesRef.current;
      const { reformatSubtitles, captureDocumentSnapshot } = actionsRef.current;
      try {
        if (!undoRef.current) {
          const snapshots = (await Promise.all(files.map((f) => captureDocumentSnapshot(f)))).filter(
            (snapshot): snapshot is SubtitleDocumentSnapshot => snapshot !== null,
          );
          setUndo({ snapshots, format: previous });
        }
        for (let i = 0; i < files.length; i++) {
          setProgress({ done: i, total: files.length });
          // A newer change supersedes this run; it will start its own.
          if (appliedRef.current !== target) return;
          await reformatSubtitles(target, files[i]);
        }
      } catch (error) {
        console.error("Failed to reformat batch:", error);
        const { title, message, detail } = describeError(error, t("errorDialog.reformatFailed"));
        showError({ title, message, detail });
      } finally {
        if (appliedRef.current === target) setProgress(null);
      }
    }, BATCH_REFORMAT_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [format, active, showError, t]);

  const undoAll = React.useCallback(async () => {
    const point = undoRef.current;
    if (!point) return;
    setUndo(null);
    appliedRef.current = point.format;
    useSettingsStore.setState(pickFormatSettings(point.format));
    try {
      for (const snapshot of point.snapshots) {
        await actionsRef.current.restoreDocumentSnapshot(snapshot);
      }
    } catch (error) {
      console.error("Failed to undo batch reformat:", error);
      const { title, message, detail } = describeError(error, t("errorDialog.reformatFailed"));
      showError({ title, message, detail });
    }
  }, [showError, t]);

  return { canUndo: undo !== null, undo: undoAll, progress, fileCount: filenames.length };
}
