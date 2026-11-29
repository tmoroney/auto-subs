import * as React from "react";
import { FileAudio, Files, RotateCcw, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useLiveReformat } from "@/hooks/use-live-reformat";
import { PaneHeader } from "@/components/layout/pane-header";
import { TitlebarUpdateStatus } from "@/components/layout/update-status";
import { FormatSection } from "@/components/format/format-section";
import { SamplePreview } from "@/components/format/sample-preview";
import { useModels } from "@/contexts/ModelsContext";
import { useTranscriptionRun } from "@/contexts/TranscriptionRunContext";
import { languages } from "@/lib/languages";
import { modelLabel } from "@/lib/models";
import { useSettingsStore } from "@/stores/settings-store";
import { useWorkspaceStore, type LeftTab } from "@/stores/workspace-store";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/animated-tabs";
import { SpeakersSection } from "@/components/speakers/speakers-section";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { ModelsPage } from "@/components/models/models-page";
import { useOutputPanelStore } from "@/stores/output-panel-store";
import { useBatchStore } from "@/stores/batch-store";
import { useBatchReformat } from "@/hooks/use-batch-reformat";
import { BatchSpeakersSection } from "@/components/speakers/batch-speakers-section";
import { readSubtitleDocument } from "@/utils/file-utils";
import { ProcessingStepsList } from "./processing-steps-list";
import { RunSummaryCard } from "./run-summary";
import { SettingsDropdown } from "./settings-dropdown";
import { TranscriptionSection } from "./transcription-section";

/**
 * The left pane: how the subtitles are made. What to transcribe, the run and
 * its result live in the right pane.
 *
 * - Setup: a formatted sample, then Format, then Transcription.
 * - Running: the run's steps and the settings it started with.
 * - Reviewing a transcript: Format, applied to it as it changes, with the real
 *   subtitles on the right as the preview and one Undo; Transcription shrinks
 *   to one line, since it can't change a finished transcript.
 */
export function TranscriptionPanel() {
  const { t } = useTranslation();
  const { processingSteps, isProcessing } = useTranscriptionRun();
  const { canUndo, undo, isReformatting } = useLiveReformat();
  const rightViewForBatch = useWorkspaceStore((s) => s.rightView);
  const hasBatchResults = useBatchStore((s) => s.items.some((item) => item.status === "done"));
  const isBatchScope = rightViewForBatch === "queue" && !isProcessing && hasBatchResults;
  const batch = useBatchReformat(isBatchScope);
  const documentFromBatch = useWorkspaceStore((s) => s.documentFromBatch);
  const showDocument = useWorkspaceStore((s) => s.showDocument);
  const { modelsState } = useModels();
  const model = useSettingsStore((s) => s.model);
  const rightView = useWorkspaceStore((s) => s.rightView);
  const collapseRow = useWorkspaceStore((s) => s.collapseRow);
  const leftTab = useWorkspaceStore((s) => s.leftTab);
  const setLeftTab = useWorkspaceStore((s) => s.setLeftTab);
  const setSpeakerFilter = useWorkspaceStore((s) => s.setSpeakerFilter);
  const {
    speakers,
    currentSubtitleDocumentFilename,
    currentSubtitleDocumentSourceName,
    openStoredSubtitleDocument,
    flushPendingSubtitleSave,
  } = useSubtitleDocument();

  const openBatchFile = async (filename: string) => {
    await flushPendingSubtitleSave();
    const document = await readSubtitleDocument(filename);
    if (!document) return;
    openStoredSubtitleDocument(filename, document);
    showDocument({ fromBatch: true });
  };
  const leftSubpage = useWorkspaceStore((s) => s.leftSubpage);
  const setLeftSubpage = useWorkspaceStore((s) => s.setLeftSubpage);
  const setLeftPortal = useWorkspaceStore((s) => s.setLeftPortal);
  const isNarrow = useWorkspaceStore((s) => s.isNarrow);
  const outputExpanded = useOutputPanelStore((s) => s.expanded);
  const requestCloseOutput = useOutputPanelStore((s) => s.requestClose);
  const progressContainerRef = React.useRef<HTMLDivElement>(null);
  const isReviewing = rightView === "document";
  const isOutputOpen = outputExpanded && isReviewing && !isNarrow;
  // Speakers only exist once a transcript has speaker labels.
  const hasSpeakers = speakers.length > 0;
  const showSpeakers = hasSpeakers && leftTab === "speakers";

  React.useEffect(() => {
    if (processingSteps.length > 0 && progressContainerRef.current) {
      progressContainerRef.current.scrollTop = 0;
    }
  }, [processingSteps]);

  // An open row belongs to the layout it was opened in.
  React.useEffect(() => collapseRow(), [isReviewing, isBatchScope, collapseRow]);

  // Each transcript opens on Format, showing every speaker.
  React.useEffect(() => {
    setLeftTab("format");
    setSpeakerFilter(null);
  }, [currentSubtitleDocumentFilename, setLeftTab, setSpeakerFilter]);

  // Output settings open beside the subtitles they apply to. On a narrow window
  // only one pane shows, so they stay over the subtitles there instead.
  if (isOutputOpen) {
    return (
      <div className="flex h-full flex-col">
        <PaneHeader
          side="left"
          back={{ label: t("actionBar.rows.format", "Format"), onClick: requestCloseOutput }}
          title={t("captions.title")}
          actions={<SettingsDropdown />}
        />
        {/* The output panel renders its settings into this element. */}
        <div ref={setLeftPortal} className="relative min-h-0 flex-1" />
      </div>
    );
  }

  if (leftSubpage === "models" && !isProcessing) {
    return (
      <div className="flex h-full flex-col">
        <PaneHeader
          side="left"
          back={{ label: t("workspace.paneSwitch.setup"), onClick: () => setLeftSubpage(null) }}
          title={t("models.manage.title")}
          actions={<SettingsDropdown />}
        />
        <div className="flex min-h-0 flex-1 flex-col p-3.5">
          <ModelsPage />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <PaneHeader
        side="left"
        title={<TitlebarUpdateStatus />}
        actions={<SettingsDropdown />}
      />

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3.5">
        {isProcessing ? (
          <>
            <ProcessingStepsList
              steps={processingSteps}
              isProcessing={isProcessing}
              containerRef={progressContainerRef}
            />
            <RunSummaryCard modelsState={modelsState} selectedModelIndex={model} />
          </>
        ) : isBatchScope ? (
          // The queue is showing: edits apply to every finished file in it.
          <>
            <ScopeLine icon={<Files className="size-3.5" />}>
              {t("workspace.scope.allFiles", { count: batch.fileCount })}
            </ScopeLine>
            <FormatSpeakersTabs showSpeakers={leftTab === "speakers"} onChange={setLeftTab} />
            {leftTab === "speakers" ? (
              <BatchSpeakersSection onOpenFile={(filename) => void openBatchFile(filename)} />
            ) : (
              <>
                <FormatSection />
                <ReformatStatus
                  busyLabel={
                    batch.progress
                      ? t("workspace.reformattingFiles", {
                          done: batch.progress.done + 1,
                          total: batch.progress.total,
                        })
                      : null
                  }
                  canUndo={batch.canUndo}
                  onUndo={() => void batch.undo()}
                />
              </>
            )}
            <TranscriptionSummary />
          </>
        ) : isReviewing ? (
          <>
            {documentFromBatch && currentSubtitleDocumentSourceName && (
              <ScopeLine icon={<FileAudio className="size-3.5" />}>
                {t("workspace.scope.oneFile", { name: currentSubtitleDocumentSourceName })}
              </ScopeLine>
            )}
            {hasSpeakers && (
              <FormatSpeakersTabs showSpeakers={showSpeakers} onChange={setLeftTab} />
            )}
            {showSpeakers ? (
              <SpeakersSection />
            ) : (
              <>
                <FormatSection />
                <ReformatStatus
                  busyLabel={isReformatting ? t("workspace.reformatting") : null}
                  canUndo={canUndo}
                  onUndo={() => void undo()}
                />
              </>
            )}
            <TranscriptionSummary />
          </>
        ) : (
          <>
            <SamplePreview />
            <FormatSection />
            <TranscriptionSection />
          </>
        )}
      </div>
    </div>
  );
}

/** Says what the left pane's edits apply to: one file, or a whole batch. */
function ScopeLine({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-h-8 items-center gap-2 rounded-lg bg-primary/10 px-3 text-xs text-primary">
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}

function FormatSpeakersTabs({
  showSpeakers,
  onChange,
}: {
  showSpeakers: boolean;
  onChange: (tab: LeftTab) => void;
}) {
  const { t } = useTranslation();
  return (
    <Tabs
      value={showSpeakers ? "speakers" : "format"}
      onValueChange={(value) => onChange(value as LeftTab)}
      className="shrink-0"
    >
      <TabsList className="h-9 w-full p-1">
        <TabsTrigger value="format" className="h-7 flex-1 text-sm">
          {t("actionBar.rows.format", "Format")}
        </TabsTrigger>
        <TabsTrigger value="speakers" className="h-7 flex-1 text-sm">
          {t("subtitles.speakers")}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

/** Reformatting in progress, then the one Undo for it. */
function ReformatStatus({
  busyLabel,
  canUndo,
  onUndo,
}: {
  busyLabel: string | null;
  canUndo: boolean;
  onUndo: () => void;
}) {
  const { t } = useTranslation();
  if (!busyLabel && !canUndo) return null;
  return (
    <div
      role="status"
      className="-mt-2 flex min-h-9 items-center gap-2 rounded-xl bg-muted/60 px-3 text-xs"
    >
      {busyLabel && <Spinner className="size-3.5" />}
      <span className="min-w-0 flex-1 text-muted-foreground">
        {busyLabel ?? t("workspace.reformatted")}
      </span>
      {canUndo && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 gap-1.5 px-2 text-xs text-primary"
          onClick={onUndo}
        >
          <Undo2 className="size-3.5" />
          {t("workspace.undo")}
        </Button>
      )}
    </div>
  );
}

/**
 * The settings the next run will use, in one line, with a way back to change
 * them. Shown while reviewing a finished transcript.
 */
function TranscriptionSummary() {
  const { t } = useTranslation();
  const { modelsState } = useModels();
  const model = useSettingsStore((s) => s.model);
  const language = useSettingsStore((s) => s.language);
  const showSource = useWorkspaceStore((s) => s.showSource);

  const languageLabel =
    language === "auto"
      ? t("actionBar.common.auto")
      : languages.find((l) => l.value === language)?.label ?? language;
  const selectedModel = modelsState[model];
  const parts = [languageLabel, selectedModel ? modelLabel(selectedModel, t) : null].filter(Boolean);

  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="px-1 text-xs font-medium text-muted-foreground">
        {t("workspace.section.transcription")}
      </h3>
      <div className="flex min-h-11 items-center gap-3 rounded-2xl border bg-card px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {parts.join(" · ")}
        </span>
        {/* Back to the source picker, which keeps the file or tracks chosen
            for this transcript, so changing a setting and running again is
            two clicks. */}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 gap-1.5 px-2 text-xs text-primary"
          onClick={showSource}
        >
          <RotateCcw className="size-3.5" />
          {t("workspace.rerun")}
        </Button>
      </div>
    </section>
  );
}
