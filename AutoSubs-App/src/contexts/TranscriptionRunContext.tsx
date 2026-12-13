import * as React from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { toast } from "@ui-sdk/react/toast";
import { useModels } from "@/contexts/ModelsContext";
import { useProgress } from "@/contexts/ProgressContext";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { useShallow } from "zustand/react/shallow";
import { useSettingsStore } from "@/stores/settings-store";
import { useResolve } from "@/contexts/ResolveContext";
import { useAdobe } from "@/contexts/AdobeContext";
import { useIntegration } from "@/contexts/IntegrationContext";
import { useErrorDialog } from "@/contexts/ErrorDialogContext";
import { ResolveApiError } from "@/api/resolve-api";
import SubSlateCard from "@/components/dialogs/subslate-card";
import type { TranscriptionOptions, EnsureModelsRequest, EnsureModelsResponse, TimelineInfo } from "@/types";
import type { Integration } from "@/contexts/IntegrationContext";
import type { ProcessingStep } from "@/lib/transcription";
import { getActiveCensorWords } from "@/censor/merge";
import { describeError } from "@/lib/transcription";
import { buildVocabularyPrompt } from "@/lib/key-terms";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { useBatchStore, type BatchItem } from "@/stores/batch-store";
import { inspectWhisperModel } from "@/components/dialogs/import-model-dialog";
import { tryClaimRun } from "@/lib/run-lock";

/**
 * One transcription run, shared by both workspace panes: the right pane picks
 * the source and starts, follows and cancels the run; the left pane holds the
 * settings it uses and locks them while it runs.
 */
interface TranscriptionRunContextValue {
  /** File or timeline. Always "file" when no editor is integrated. */
  audioInputMode: "file" | "timeline";
  setAudioInputMode: (mode: "file" | "timeline") => void;
  selectedIntegration: Integration;
  timelineInfo: TimelineInfo;
  refreshAudioTracks: () => Promise<void>;
  /** The first chosen file: the one a single run transcribes. */
  fileInput: string | null;
  /** Replace the chosen files with this one (or none). */
  setFileInput: (file: string | null) => void;
  /** Every chosen file. Two or more run as a batch. */
  fileInputs: string[];
  addFiles: (paths: string[]) => void;
  removeFile: (path: string) => void;
  /** Run one file of the last batch again (after a failure or cancel). */
  retryBatchItem: (itemId: string) => Promise<void>;
  processingSteps: ProcessingStep[];
  isProcessing: boolean;
  /**
   * A run holds the start lock: it is checking the model file before
   * processing shows, or a cancelled run is still winding down.
   */
  isStarting: boolean;
  start: () => Promise<void>;
  cancel: () => Promise<void>;
  /** Clear the finished run and go back to choosing a source. */
  startNew: () => Promise<void>;
}

const TranscriptionRunContext = React.createContext<TranscriptionRunContextValue | null>(null);

export function useTranscriptionRun() {
  const value = React.useContext(TranscriptionRunContext);
  if (!value) {
    throw new Error("useTranscriptionRun must be used within TranscriptionRunProvider");
  }
  return value;
}

interface TranscriptionRunProviderProps {
  onTranscriptCreated?: () => void | Promise<void>;
  children: React.ReactNode;
}

export function TranscriptionRunProvider({
  onTranscriptCreated,
  children,
}: TranscriptionRunProviderProps) {
  const { processTranscriptionResults, saveTranscriptionResult } = useSubtitleDocument();
  const showRunning = useWorkspaceStore((s) => s.showRunning);
  const showDocument = useWorkspaceStore((s) => s.showDocument);
  const showSource = useWorkspaceStore((s) => s.showSource);
  const showQueue = useWorkspaceStore((s) => s.showQueue);
  const updateBatchItem = useBatchStore((s) => s.update);
  const cancelRemainingBatch = useBatchStore((s) => s.cancelRemaining);
  const {
    selectedInputTracksByApp,
    model,
    language,
    translate,
    targetLanguage,
    audioInputMode,
    enableDTW,
    enableForcedAlignment,
    enableGpu,
    enableVad,
    enableDiarize,
    maxSpeakers,
    diarizeBackend,
    textDensity,
    maxLinesPerSubtitle,
    customMaxCharsPerLine,
    customMaxWordsPerLine,
    customDensityUnit,
    textCase,
    removePunctuation,
    enableCensor,
    censorStyle,
    customPrompt,
    keyTerms,
    transcriptionsCompleted,
    subSlateMilestoneShown,
  } = useSettingsStore(
    useShallow((s) => ({
      selectedInputTracksByApp: s.selectedInputTracksByApp,
      model: s.model,
      language: s.language,
      translate: s.translate,
      targetLanguage: s.targetLanguage,
      audioInputMode: s.audioInputMode,
      enableDTW: s.enableDTW,
      enableForcedAlignment: s.enableForcedAlignment,
      enableGpu: s.enableGpu,
      enableVad: s.enableVad,
      enableDiarize: s.enableDiarize,
      maxSpeakers: s.maxSpeakers,
      diarizeBackend: s.diarizeBackend,
      textDensity: s.textDensity,
      maxLinesPerSubtitle: s.maxLinesPerSubtitle,
      customMaxCharsPerLine: s.customMaxCharsPerLine,
      customMaxWordsPerLine: s.customMaxWordsPerLine,
      customDensityUnit: s.customDensityUnit,
      textCase: s.textCase,
      removePunctuation: s.removePunctuation,
      enableCensor: s.enableCensor,
      censorStyle: s.censorStyle,
      customPrompt: s.customPrompt,
      keyTerms: s.keyTerms,
      transcriptionsCompleted: s.transcriptionsCompleted,
      subSlateMilestoneShown: s.subSlateMilestoneShown,
    })),
  );
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const { modelsState, checkDownloadedModels } = useModels();
  const {
    timelineInfo: resolveTimeline,
    refresh: refreshResolve,
    cancelExport: resolveCancelExport,
    isExporting: resolveIsExporting,
    exportProgress: resolveExportProgress,
    setIsExporting: resolveSetIsExporting,
    setExportProgress: resolveSetExportProgress,
    cancelRequestedRef: resolveCancelRequestedRef,
    getSourceAudio: resolveGetSourceAudio,
  } = useResolve();

  const {
    timelineInfo: premiereTimeline,
    refresh: refreshPremiere,
    isExporting: premiereIsExporting,
    exportProgress: premiereExportProgress,
    getSourceAudio: premiereGetSourceAudio,
  } = useAdobe();

  const { selectedIntegration } = useIntegration();

  // The Timeline tab is always offered; with no editor chosen it shows the
  // editor picker and nothing can be started from it.
  const effectiveMode: "file" | "timeline" = audioInputMode;

  const isPremiereActive =
    selectedIntegration === "premiere" || selectedIntegration === "aftereffects";
  const timelineInfo = isPremiereActive ? premiereTimeline : resolveTimeline;
  const refreshAudioTracks = isPremiereActive ? refreshPremiere : refreshResolve;
  const getSourceAudio = isPremiereActive
    ? premiereGetSourceAudio
    : resolveGetSourceAudio;
  const cancelRequestedRef = resolveCancelRequestedRef;
  const isExporting = isPremiereActive
    ? premiereIsExporting
    : resolveIsExporting;
  const exportProgress = isPremiereActive
    ? premiereExportProgress
    : resolveExportProgress;

  // Senior Pattern: derive active tracks from the app-aware map instead of a global list
  const activeSelectedTracks =
    selectedInputTracksByApp[selectedIntegration] || [];
  const cancelExport = resolveCancelExport; // Fallback for cancel
  const setIsExporting = resolveSetIsExporting; // Fallback
  const setExportProgress = resolveSetExportProgress; // Fallback
  const {
    processingSteps,
    clearProgressSteps,
    completeAllProgressSteps,
    cancelAllProgressSteps,
    updateProgressStep,
    setupEventListeners,
  } = useProgress();
  const { showError } = useErrorDialog();
  const { t: tErr } = useTranslation();

  const [isProcessing, setIsProcessing] = React.useState(false);
  const [, setTranscriptionProgress] = React.useState(0);
  const [, setLabeledProgress] = React.useState<{
    progress: number;
    type?: string;
    label?: string;
  } | null>(null);
  const [fileInputs, setFileInputs] = React.useState<string[]>([]);
  const fileInput = fileInputs[0] ?? null;
  const setFileInput = React.useCallback(
    (file: string | null) => setFileInputs(file ? [file] : []),
    [],
  );
  const addFiles = React.useCallback(
    (paths: string[]) =>
      setFileInputs((current) => [...current, ...paths.filter((path) => !current.includes(path))]),
    [],
  );
  const removeFile = React.useCallback(
    (path: string) => setFileInputs((current) => current.filter((p) => p !== path)),
    [],
  );
  // Set by Cancel; the batch loop stops before its next file.
  const batchCancelRef = React.useRef(false);
  const [showSubSlate, setShowSubSlate] = React.useState(false);

  const willUseForcedAlignment = enableForcedAlignment && !translate;

  React.useEffect(() => {
    const cleanup = setupEventListeners({
      targetLanguage,
      language,
      enableForcedAlignment: willUseForcedAlignment,
      enableDiarize,
      audioInputMode: effectiveMode,
    });

    return cleanup;
  }, [
    setupEventListeners,
    targetLanguage,
    language,
    willUseForcedAlignment,
    enableDiarize,
    effectiveMode,
  ]);

  React.useEffect(() => {
    if (effectiveMode === "timeline" && isExporting) {
      updateProgressStep({
        progress: exportProgress,
        type: "Prepare",
        label: "progressSteps.prepare.export",
      });
    }
  }, [
    isExporting,
    exportProgress,
    effectiveMode,
    updateProgressStep,
  ]);

  const handleStartNewTranscription = React.useCallback(async () => {
    clearProgressSteps();
    setIsProcessing(false);
    setTranscriptionProgress(0);
    setIsExporting(false);
    setExportProgress(0);
    setLabeledProgress(null);
    cancelRequestedRef.current = false;
    setFileInputs([]);
    showSource();
    if (effectiveMode === "timeline") {
      await refreshAudioTracks();
    }
  }, [
    showSource,
    cancelRequestedRef,
    clearProgressSteps,
    refreshAudioTracks,
    effectiveMode,
    setExportProgress,
    setIsExporting,
  ]);

  // The settings a run uses, read when it starts. A batch reads them once,
  // so every file in it is transcribed the same way.
  const speakerLimit =
    typeof maxSpeakers === "number" && !isNaN(maxSpeakers)
      ? Math.floor(maxSpeakers) || null
      : null;

  const buildEnsureModelsRequest = (): EnsureModelsRequest => ({
    model: modelsState[model].value,
    enableVad,
    enableDiarize,
    enableForcedAlignment: willUseForcedAlignment,
    maxSpeakers: speakerLimit,
    diarizeBackend,
    asrModelPath: modelsState[model]?.importedPath,
  });

  const buildTranscriptionOptions = (
    audioInfo: { path: string; offset: number },
    modelPaths: EnsureModelsResponse,
  ): TranscriptionOptions => {
    return {
      audioPath: audioInfo.path,
      offset: Math.round(audioInfo.offset * 1000) / 1000,
      model: modelsState[model].value,
      lang: language,
      translate,
      targetLanguage,
      enableDtw: enableDTW,
      enableVad,
      enableForcedAlignment: willUseForcedAlignment,
      enableGpu,
      enableDiarize,
      maxSpeakers: speakerLimit,
      diarizeBackend,
      density: textDensity,
      maxLines: Math.max(1, Math.floor(maxLinesPerSubtitle ?? 1)),
      // Custom density sends only the active unit's limit; the backend
      // prefers words for space-separated scripts.
      customMaxCharsPerLine:
        textDensity === "custom" && customDensityUnit !== "words"
          ? Math.max(1, Math.floor(customMaxCharsPerLine ?? 1))
          : undefined,
      customMaxWordsPerLine:
        textDensity === "custom" && customDensityUnit === "words"
          ? Math.max(1, Math.floor(customMaxWordsPerLine ?? 1))
          : undefined,
      textCase,
      removePunctuation,
      censoredWords: enableCensor ? getActiveCensorWords(useSettingsStore.getState()) : [],
      censorStyle,
      customPrompt: buildVocabularyPrompt(keyTerms, customPrompt),
      asrModelPath: modelPaths.asrModelPath,
      vadModelPath: modelPaths.vadModelPath,
      diarizeSegmentPath: modelPaths.diarizeSegmentPath,
      diarizeEmbeddingPath: modelPaths.diarizeEmbeddingPath,
      diarizeSortformerPath: modelPaths.diarizeSortformerPath,
      alignerModelDir: modelPaths.alignerDir,
    };

  };

  // One run at a time, from the click until the run has fully settled. That
  // covers the imported-model file check before isProcessing is set, and a
  // cancelled export that is still waiting for the editor after isProcessing
  // is cleared; a new run started then would share progress and cleanup with
  // the old one. runPending mirrors the lock so Generate shows it is busy
  // instead of ignoring clicks.
  const startLockRef = React.useRef(false);
  const [runPending, setRunPending] = React.useState(false);

  const handleStartTranscription = async () => {
    const release = tryClaimRun(startLockRef);
    if (!release) return;
    setRunPending(true);
    try {
      if (effectiveMode === "file" && fileInputs.length > 1) {
        await runBatch(useBatchStore.getState().start(fileInputs));
      } else {
        await runTranscription();
      }
    } finally {
      release();
      setRunPending(false);
    }
  };

  /** Checks every run needs before anything starts. False: don't start. */
  const checkReadyToRun = async (): Promise<boolean> => {
    if (translate && language !== "auto" && language === targetLanguage) {
      showError({
        title: tErr("errorDialog.sameLanguageSourceAndTarget.title", "Source and target language are the same"),
        message: tErr("errorDialog.sameLanguageSourceAndTarget.message", "Please choose a different source or target language before translating."),
        reportable: false,
      });
      return false;
    }
    // An imported model is used where it was saved, so it can have been moved
    // or deleted since. Check before anything starts, in the user's language.
    const selectedModel = modelsState[model];
    if (selectedModel?.importedPath) {
      const info = await inspectWhisperModel(
        selectedModel.importedPath,
        tErr,
        tErr("models.imported.errors.missingTitle"),
      );
      if (!info) return false;
    }
    return true;
  };

  /**
   * Transcribe files one after another with the settings as they are now.
   * Each result is saved, not opened, so a file finishing never takes over
   * the screen; a failure is recorded on its file and the rest carry on.
   */
  const runBatch = async (items: BatchItem[]) => {
    if (items.length === 0 || !(await checkReadyToRun())) {
      for (const item of items) updateBatchItem(item.id, { status: "cancelled" });
      return;
    }

    batchCancelRef.current = false;
    cancelRequestedRef.current = false;
    setIsProcessing(true);
    showQueue();
    const settings = { ...useSettingsStore.getState(), audioInputMode: "file" as const };
    let completed = 0;

    try {
      let modelPaths: EnsureModelsResponse;
      try {
        modelPaths = await invoke<EnsureModelsResponse>("ensure_models", {
          request: buildEnsureModelsRequest(),
        });
      } catch (error) {
        const { message } = describeError(error, tErr("errorDialog.transcriptionFailed", "Transcription failed"));
        for (const item of items) updateBatchItem(item.id, { status: "failed", error: message });
        return;
      }

      for (const item of items) {
        if (batchCancelRef.current) break;
        updateBatchItem(item.id, { status: "running", error: undefined });
        clearProgressSteps();
        setupEventListeners({
          targetLanguage,
          language,
          enableForcedAlignment: willUseForcedAlignment,
          enableDiarize,
          audioInputMode: "file",
        });

        try {
          const audioInfo = await getSourceAudio("file", item.path, []);
          if (!audioInfo) throw new Error("cancelled");
          const transcript = await invoke("transcribe_audio", {
            options: buildTranscriptionOptions(audioInfo, modelPaths),
          });
          completeAllProgressSteps();
          const saved = await saveTranscriptionResult(transcript as any, settings, item.path, "");
          updateBatchItem(item.id, {
            status: "done",
            filename: saved.filename,
            speakerCount: saved.speakers.length,
          });
          completed++;
          await onTranscriptCreated?.();
        } catch (error) {
          const isCancellation =
            batchCancelRef.current ||
            (error instanceof Error && /cancell?ed/i.test(error.message)) ||
            (typeof error === "string" && /cancell?ed/i.test(error));
          if (isCancellation) {
            updateBatchItem(item.id, { status: "cancelled" });
            break;
          }
          console.error(`Transcription of ${item.name} failed:`, error);
          const { message } = describeError(error, tErr("errorDialog.transcriptionFailed", "Transcription failed"));
          updateBatchItem(item.id, { status: "failed", error: message });
          cancelAllProgressSteps();
        }
      }
    } finally {
      if (batchCancelRef.current) cancelRemainingBatch();
      setIsProcessing(false);
      setTranscriptionProgress(0);
      if (completed > 0) {
        updateSetting("transcriptionsCompleted", (transcriptionsCompleted ?? 0) + completed);
      }
      await checkDownloadedModels();
    }
  };

  const retryBatchItem = async (itemId: string) => {
    const item = useBatchStore.getState().items.find((i) => i.id === itemId);
    if (!item) return;
    const release = tryClaimRun(startLockRef);
    if (!release) return;
    setRunPending(true);
    try {
      updateBatchItem(item.id, { status: "queued", error: undefined });
      await runBatch([item]);
    } finally {
      release();
      setRunPending(false);
    }
  };

  const runTranscription = async () => {
    if (effectiveMode === "timeline" && !timelineInfo.timelineId) {
      console.error("No timeline selected");
      return;
    }

    cancelRequestedRef.current = false;
    if (effectiveMode === "file" && !fileInput) {
      console.error("No file selected");
      return;
    }

    if (!(await checkReadyToRun())) return;

    setIsProcessing(true);
    setTranscriptionProgress(0);
    clearProgressSteps();
    showRunning();
    // Anything short of a saved transcript (failure, cancel, a cancelled
    // export) sends the right pane back to the source it came from.
    let succeeded = false;

    setupEventListeners({
      targetLanguage,
      language,
      enableForcedAlignment: willUseForcedAlignment,
      enableDiarize,
      audioInputMode: effectiveMode,
    });

    try {
      const ensureModelsRequest = buildEnsureModelsRequest();

      const [audioInfo, modelPaths] = await Promise.all([
        getSourceAudio(
          effectiveMode,
          fileInput,
          activeSelectedTracks,
        ),
        invoke<EnsureModelsResponse>("ensure_models", { request: ensureModelsRequest }),
      ]);

      if (!audioInfo) {
        // `getSourceAudio` returns null only on user-initiated cancellation.
        // Silently clean up without showing an error dialog.
        console.log("Audio source unavailable (cancelled or missing)");
        return;
      }

      const options = buildTranscriptionOptions(audioInfo, modelPaths);

      const transcript = await invoke("transcribe_audio", { options });

      completeAllProgressSteps();

      if ((transcript as { translationError?: string }).translationError) {
        toast.warning(
          tErr("errorDialog.translationUnavailable.title", "Translation unavailable"),
          {
            description: tErr(
              "errorDialog.translationUnavailable.message",
              "Couldn't reach the translation service. Your subtitles were kept in the original language.",
            ),
            duration: 10000,
          },
        );
      }

      await processTranscriptionResults(
        transcript as any,
        useSettingsStore.getState(),
        fileInput,
        timelineInfo.timelineId,
      );
      await onTranscriptCreated?.();
      succeeded = true;
      showDocument();

      const nextCount = (transcriptionsCompleted ?? 0) + 1;
      updateSetting("transcriptionsCompleted", nextCount);
      if (nextCount >= 10 && !subSlateMilestoneShown) {
        setShowSubSlate(true);
      }
    } catch (error) {
      console.error("Transcription failed:", error);

      // User-initiated cancellation is a normal path, not an error.
      const isCancellation =
        (error instanceof Error && /cancell?ed/i.test(error.message)) ||
        (typeof error === "string" && /cancell?ed/i.test(error));
      if (isCancellation) {
        return;
      }

      // End the run explicitly. Nothing else does, and a run that is neither
      // complete nor cancelled leaves the stepper mid-flight and pins the right
      // panel to a draft transcript that will never finish.
      cancelAllProgressSteps();

      // Distinguish export-stage failures (thrown by `getSourceAudio` via
      // `exportAudio`) from transcription-stage failures so the dialog title
      // accurately reflects where things went wrong.
      const isExportFailure =
        error instanceof ResolveApiError &&
        (error.func === "ExportAudio" || error.func === "GetExportProgress");

      const fallbackTitle = isExportFailure
        ? tErr("errorDialog.exportFailed", "Audio export failed")
        : tErr("errorDialog.transcriptionFailed", "Transcription failed");

      const { title, message, detail } = describeError(error, fallbackTitle);
      showError({ title, message, detail });
    } finally {
      setIsProcessing(false);
      setTranscriptionProgress(0);
      setIsExporting(false);
      setExportProgress(0);
      setLabeledProgress(null);
      if (!succeeded) showSource();
      await checkDownloadedModels();
    }
  };

  const handleCancelTranscription = async () => {
    console.log("Cancelling process...");
    cancelRequestedRef.current = true;
    batchCancelRef.current = true;

    try {
      if (isProcessing) {
        await invoke("cancel_transcription");
        console.log("Transcription cancellation request sent to backend");
      }

      if (isExporting && !isProcessing) {
        const cancelResult = await cancelExport();
        console.log("Export cancellation result:", cancelResult);
      }

      cancelAllProgressSteps();
      setIsProcessing(false);
      setTranscriptionProgress(0);
      setIsExporting(false);
      setExportProgress(0);
      setLabeledProgress(null);
    } catch (error) {
      console.error("Failed to cancel process:", error);
      setIsProcessing(false);
      setTranscriptionProgress(0);
      setIsExporting(false);
      setExportProgress(0);
      setLabeledProgress(null);
    } finally {
      cancelRequestedRef.current = true;
    }
  };

  const value: TranscriptionRunContextValue = {
    audioInputMode: effectiveMode,
    setAudioInputMode: (mode) => updateSetting("audioInputMode", mode),
    selectedIntegration,
    timelineInfo,
    refreshAudioTracks,
    fileInput,
    setFileInput,
    fileInputs,
    addFiles,
    removeFile,
    retryBatchItem,
    processingSteps,
    isProcessing,
    isStarting: runPending,
    start: handleStartTranscription,
    cancel: handleCancelTranscription,
    startNew: handleStartNewTranscription,
  };

  return (
    <TranscriptionRunContext.Provider value={value}>
      {children}
      <SubSlateCard
        open={showSubSlate}
        onClose={() => {
          setShowSubSlate(false);
          updateSetting("subSlateMilestoneShown", true);
        }}
        milestone="10 transcriptions complete"
      />
    </TranscriptionRunContext.Provider>
  );
}
