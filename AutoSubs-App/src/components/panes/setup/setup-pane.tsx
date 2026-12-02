import * as React from "react";
import { FileAudio, Files, RotateCcw, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLiveReformat } from "@/hooks/use-live-reformat";
import { PaneHeader } from "@/components/shared/pane-header";
import { TitlebarUpdateStatus } from "@/components/panes/setup/update-status";
import { FormatSection, useFormatPreview } from "@/components/panes/setup/format-section";
import { useModels } from "@/contexts/ModelsContext";
import { useTranscriptionRun } from "@/contexts/TranscriptionRunContext";
import { languages } from "@/lib/languages";
import { modelLabel } from "@/lib/models";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settings-store";
import { useWorkspaceStore, type LeftTab } from "@/stores/workspace-store";
import { PillButton, Segmented, Slab, Spinner } from "@/components/kit";
import { SpeakersSection } from "@/components/panes/setup/speakers-section";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { ModelsPage } from "@/components/panes/setup/models-page";
import type { ModelFilter } from "@/components/panes/setup/model-list";
import { useOutputPanelStore } from "@/stores/output-panel-store";
import { useBatchStore } from "@/stores/batch-store";
import { useBatchReformat } from "@/hooks/use-batch-reformat";
import { BatchSpeakersSection } from "@/components/panes/setup/batch-speakers-section";
import { readSubtitleDocument } from "@/lib/file-utils";
import { ProcessingStepsList } from "@/components/panes/setup/processing-steps-list";
import { RunSummaryCard } from "@/components/panes/setup/run-summary";
import { SettingsActions } from "@/components/panes/setup/settings-actions";
import { TranscriptionSection } from "@/components/panes/setup/transcription-section";

/**
 * The left pane: how the subtitles are made. What to transcribe, the run and
 * its result live in the right pane.
 *
 * - Setup: Format, then Transcription.
 * - Running: the run's steps and the settings it started with.
 * - Reviewing a transcript: Format, applied to it as it changes, with the real
 *   subtitles on the right as the preview and one Undo; Transcription shrinks
 *   to one line, since it can't change a finished transcript.
 */
export function SetupPane() {
  const { t } = useTranslation();
  const formatPreview = useFormatPreview();
  const { processingSteps, isProcessing } = useTranscriptionRun();
  const { canUndo, undo } = useLiveReformat();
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
  const selectSpeaker = useWorkspaceStore((s) => s.selectSpeaker);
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
  const [scrolled, setScrolled] = React.useState(false);
  const [modelsFilter, setModelsFilter] = React.useState<ModelFilter>("language");
  const isReviewing = rightView === "document";
  const isSetup = !isProcessing && !isBatchScope && !isReviewing;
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
    selectSpeaker(0);
    setSpeakerFilter(null);
  }, [currentSubtitleDocumentFilename, setLeftTab, selectSpeaker, setSpeakerFilter]);

  // Output settings open beside the subtitles they apply to. On a narrow window
  // only one pane shows, so they stay over the subtitles there instead.
  if (isOutputOpen) {
    return (
      <div data-region="setup-pane" className="flex h-full flex-col">
        <PaneHeader
          side="left"
          region="setup-header"
          back={{ label: t("actionBar.rows.format", "Format"), onClick: requestCloseOutput }}
          title={t("captions.title")}
          actions={<SettingsActions />}
        />
        {/* The output panel renders its settings into this element. */}
        <div ref={setLeftPortal} data-region="setup-output-settings" className="relative min-h-0 flex-1" />
      </div>
    );
  }

  if (leftSubpage === "models" && !isProcessing) {
    const backToSetup = () => {
      setLeftSubpage(null);
      setModelsFilter("language");
    };
    return (
      <div data-region="setup-pane" className="flex h-full flex-col">
        <PaneHeader
          side="left"
          region="setup-header"
          back={{ label: t("workspace.paneSwitch.setup"), onClick: backToSetup }}
          title={t("models.manage.title")}
          actions={<SettingsActions />}
        />
        <div data-region="setup-models" className="flex min-h-0 flex-1 flex-col p-3.5 pt-0 pb-4">
          <ModelsPage filter={modelsFilter} onFilterChange={setModelsFilter} onBack={backToSetup} />
        </div>
      </div>
    );
  }

  return (
    <div data-region="setup-pane" className="flex h-full flex-col">
      <PaneHeader
        side="left"
        region="setup-header"
        title={<TitlebarUpdateStatus />}
        actions={<SettingsActions />}
        scrolled={scrolled}
      />

      <div
        data-region="setup-body"
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 pb-4",
          !isSetup && "pt-1",
        )}
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
      >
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
                <FormatSection {...formatPreview} />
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
                <FormatSection {...formatPreview} />
                <ReformatStatus
                  canUndo={canUndo}
                  onUndo={() => void undo()}
                />
              </>
            )}
            <TranscriptionSummary />
          </>
        ) : (
          <>
            <FormatSection {...formatPreview} />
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
    <div data-region="setup-scope" className="flex min-h-8 shrink-0 items-center gap-2 rounded-full bg-muted px-3.5 text-xs">
      <span className="shrink-0 text-muted-foreground">{icon}</span>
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
    <Segmented<LeftTab>
      size="lg"
      aria-label={t("actionBar.rows.format", "Format")}
      className="shrink-0"
      value={showSpeakers ? "speakers" : "format"}
      onValueChange={onChange}
      options={[
        { value: "format", label: t("actionBar.rows.format", "Format") },
        { value: "speakers", label: t("subtitles.speakers") },
      ]}
    />
  );
}

/** Reformatting in progress, then the one Undo for it. */
function ReformatStatus({
  busyLabel,
  canUndo,
  onUndo,
}: {
  busyLabel?: string | null;
  canUndo: boolean;
  onUndo: () => void;
}) {
  const { t } = useTranslation();
  if (!busyLabel && !canUndo) return null;
  return (
    <div
      role="status"
      data-region="setup-reformat-status"
      className="-mt-1 flex min-h-8 shrink-0 items-center gap-2 rounded-full bg-muted pl-3.5 pr-1.5 text-xs"
    >
      {busyLabel && <Spinner className="size-3.5" />}
      <span className="min-w-0 flex-1 text-muted-foreground">
        {busyLabel ?? t("workspace.reformatted")}
      </span>
      {canUndo && (
        <PillButton variant="link" size="sm" className="px-2" onClick={onUndo}>
          <Undo2 size={14} aria-hidden="true" />
          {t("workspace.undo")}
        </PillButton>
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
    <section className="flex shrink-0 flex-col gap-2">
      <Slab className="flex min-h-11 items-center gap-3 rounded-[20px] py-1.5 pl-4 pr-2">
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {parts.join(" · ")}
        </span>
        {/* Back to the source picker, which keeps the file or tracks chosen
            for this transcript, so changing a setting and running again is
            two clicks. */}
        <PillButton variant="link" size="sm" className="px-2" onClick={showSource}>
          <RotateCcw size={14} aria-hidden="true" />
          {t("workspace.rerun")}
        </PillButton>
      </Slab>
    </section>
  );
}
