import * as React from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Circle,
  CircleSlash,
  Download,
  History,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "@ui-sdk/react/toast";
import { IconButton, Label, PillButton, Readout, Slab, Tooltip, Spinner, Progress } from "@/components/kit";
import { ExportPopover, type ExportFormat } from "@/components/shared/export-popover";
import { PaneHeader } from "@/components/shared/pane-header";
import { TranscriptHistoryPopover } from "@/components/shared/transcript-history-popover";
import { useProgress } from "@/contexts/ProgressContext";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { useTranscriptionRun } from "@/contexts/TranscriptionRunContext";
import { cn } from "@/lib/utils";
import { useBatchStore, type BatchItem } from "@/stores/batch-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { exportTranscriptsToFolder } from "@/lib/batch-export";
import { readSubtitleDocument } from "@/lib/file-utils";
import type { TranscriptDocumentsProps } from "@/components/panes/source/source-pane";

/**
 * The right pane for a batch: every file, how far along it is, and its
 * result. A file that finishes stays here until the user opens it, so a long
 * batch never pulls them away from the one they are reading.
 */
export function QueuePane({
  transcriptDocuments,
  isLoadingTranscriptDocuments,
  onTranscriptDocumentsRefresh,
}: TranscriptDocumentsProps) {
  const { t } = useTranslation();
  const items = useBatchStore((s) => s.items);
  const { isProcessing, cancel, startNew, retryBatchItem } = useTranscriptionRun();
  const { openStoredSubtitleDocument, flushPendingSubtitleSave } = useSubtitleDocument();
  const showDocument = useWorkspaceStore((s) => s.showDocument);
  const [isExporting, setIsExporting] = React.useState(false);

  const doneItems = items.filter((item) => item.status === "done" && item.filename);
  const finishedCount = items.filter((item) => item.status !== "queued" && item.status !== "running").length;

  const openItem = async (item: BatchItem) => {
    if (!item.filename) return;
    await flushPendingSubtitleSave();
    const document = await readSubtitleDocument(item.filename);
    if (!document) return;
    openStoredSubtitleDocument(item.filename, document);
    showDocument({ fromBatch: true });
  };

  const exportAll = async (format: ExportFormat) => {
    const folder = await open({ directory: true, multiple: false });
    if (!folder || Array.isArray(folder)) return;
    setIsExporting(true);
    try {
      const written = await exportTranscriptsToFolder(
        format,
        doneItems.map((item) => item.filename!),
        folder,
      );
      toast.success(t("workspace.batch.exported", { count: written }));
    } catch (error) {
      console.error("Export all failed:", error);
      toast.error(t("importExport.exportFailed"));
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div data-region="queue-pane" className="flex h-full min-h-0 flex-col">
      <PaneHeader
        side="right"
        region="queue-header"
        className="h-16 pl-4 pr-4"
        title={
          <Label dot={isProcessing ? "signal" : "off"}>
            {t("workspace.batch.progress", { done: finishedCount, total: items.length })}
          </Label>
        }
        actions={
          <span className="flex items-center gap-2">
            {!isProcessing && (
              <Tooltip label={t("common.startNewTranscription")}>
                <PillButton variant="ink" size="lg" onClick={() => void startNew()}>
                  <Plus size={14} aria-hidden="true" />
                  {t("workspace.new")}
                </PillButton>
              </Tooltip>
            )}
            <TranscriptHistoryPopover
              subtitleDocuments={transcriptDocuments}
              isLoading={isLoadingTranscriptDocuments}
              onTranscriptOpen={() => showDocument()}
              onRefresh={onTranscriptDocumentsRefresh}
              tooltipLabel={t("subtitles.previousSubtitles")}
              trigger={
                <IconButton size="lg" label={t("subtitles.previousSubtitles")} tooltip={false}>
                  <History size={17} aria-hidden="true" />
                </IconButton>
              }
            />
          </span>
        }
      />

      <div data-region="queue-list" className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 pb-2 pt-1">
        <Readout size={40} className="px-1">
          {t("workspace.batch.title", { count: items.length })}
        </Readout>
        <Slab className="flex shrink-0 flex-col gap-0.5 rounded-[24px] p-1.5">
          {items.map((item) => (
            <QueueRow
              key={item.id}
              item={item}
              canRetry={!isProcessing}
              onOpen={() => void openItem(item)}
              onRetry={() => void retryBatchItem(item.id)}
            />
          ))}
        </Slab>
      </div>

      <div data-region="queue-actions" className="shrink-0 px-4 pb-4 pt-1">
        {isProcessing ? (
          <PillButton onClick={() => void cancel()} size="xl" variant="outline" mono className="w-full">
            <X size={14} aria-hidden="true" />
            {t("common.cancel")}
          </PillButton>
        ) : (
          <ExportPopover
            onExport={exportAll}
            hasSubtitles={doneItems.length > 0}
            trigger={
              <button
                type="button"
                className="k-btn w-full"
                data-variant="action"
                data-size="xl"
                disabled={doneItems.length === 0 || isExporting}
                data-disabled={doneItems.length === 0 || isExporting || undefined}
              >
                {isExporting ? <Spinner /> : <Download size={16} aria-hidden="true" />}
                {t("workspace.batch.exportAll", { count: doneItems.length })}
              </button>
            }
          />
        )}
      </div>
    </div>
  );
}

function QueueRow({
  item,
  canRetry,
  onOpen,
  onRetry,
}: {
  item: BatchItem;
  canRetry: boolean;
  onOpen: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const { processingSteps } = useProgress();
  const isRunning = item.status === "running";
  // Only one file runs at a time, so the live steps are this file's.
  const activeStep = isRunning ? processingSteps.find((step) => step.isActive) : undefined;

  const icon = {
    queued: <Circle className="size-4 text-[hsl(var(--tick-off))]" />,
    running: <Spinner className="size-4 text-[hsl(var(--signal))]" />,
    done: <CheckCircle2 className="size-4 text-[hsl(var(--signal))]" />,
    failed: <AlertCircle className="size-4 text-destructive" />,
    cancelled: <CircleSlash className="size-4 text-muted-foreground" />,
  }[item.status];

  const detail =
    item.status === "running"
      ? activeStep?.title ?? t("progressSteps.prepare", "Preparing audio and models")
      : item.status === "done"
        ? item.speakerCount
          ? t("captions.speakerCount", { count: item.speakerCount })
          : t("workspace.batch.status.done")
        : item.status === "failed"
          ? item.error || t("workspace.batch.status.failed")
          : t(`workspace.batch.status.${item.status}`);

  return (
    <div className={cn("flex items-center gap-3 rounded-[18px] py-2.5 pl-3 pr-2", item.status === "done" && "hover:bg-muted/70")}>
      <span className="flex size-5 shrink-0 items-center justify-center">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-[15px] tracking-tight">{item.name}</span>
        <Tooltip label={detail}>
          <span
            className={cn(
              "truncate font-mono text-[11px]",
              item.status === "failed" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {detail}
          </span>
        </Tooltip>
        {isRunning && activeStep?.progress !== undefined && (
          <Progress value={activeStep.progress} className="mt-0.5" />
        )}
      </span>
      {item.status === "done" && (
        <PillButton variant="link" size="sm" className="shrink-0" onClick={onOpen}>
          {t("workspace.batch.open")}
          <ChevronRight size={14} aria-hidden="true" />
        </PillButton>
      )}
      {(item.status === "failed" || item.status === "cancelled") && canRetry && (
        <PillButton variant="ghost" size="sm" className="shrink-0" onClick={onRetry}>
          <RotateCcw size={13} aria-hidden="true" />
          {t("workspace.batch.retry")}
        </PillButton>
      )}
    </div>
  );
}
