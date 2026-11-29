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
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ExportPopover, type ExportFormat } from "@/components/common/export-popover";
import { PaneHeader } from "@/components/layout/pane-header";
import { TranscriptHistoryPopover } from "@/components/subtitles/transcript-history-popover";
import { useProgress } from "@/contexts/ProgressContext";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { useTranscriptionRun } from "@/contexts/TranscriptionRunContext";
import { cn } from "@/lib/utils";
import { useBatchStore, type BatchItem } from "@/stores/batch-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { exportTranscriptsToFolder } from "@/utils/batch-export";
import { readSubtitleDocument } from "@/utils/file-utils";
import type { TranscriptDocumentsProps } from "./source-pane";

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
    <div className="flex h-full min-h-0 flex-col">
      <PaneHeader
        side="right"
        title={t("workspace.batch.title", { count: items.length })}
        actions={
          <>
            <TranscriptHistoryPopover
              subtitleDocuments={transcriptDocuments}
              isLoading={isLoadingTranscriptDocuments}
              onTranscriptOpen={() => showDocument()}
              onRefresh={onTranscriptDocumentsRefresh}
              tooltipLabel={t("subtitles.previousSubtitles")}
              trigger={
                <Button type="button" variant="ghost" size="icon" aria-label={t("subtitles.previousSubtitles")}>
                  <History />
                </Button>
              }
            />
            {!isProcessing && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="ml-1 shrink-0 gap-1"
                    onClick={() => void startNew()}
                  >
                    <Plus className="size-4" />
                    {t("workspace.new")}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t("common.startNewTranscription")}</TooltipContent>
              </Tooltip>
            )}
          </>
        }
      />

      <div className="flex h-10 shrink-0 items-center border-b px-4 text-xs text-muted-foreground">
        {t("workspace.batch.progress", { done: finishedCount, total: items.length })}
      </div>

      <ul className="min-h-0 flex-1 divide-y overflow-y-auto">
        {items.map((item) => (
          <QueueRow
            key={item.id}
            item={item}
            canRetry={!isProcessing}
            onOpen={() => void openItem(item)}
            onRetry={() => void retryBatchItem(item.id)}
          />
        ))}
      </ul>

      <div className="shrink-0 border-t p-3">
        {isProcessing ? (
          <Button onClick={() => void cancel()} size="lg" variant="outline" className="w-full">
            <X className="size-4" />
            {t("common.cancel")}
          </Button>
        ) : (
          <ExportPopover
            onExport={exportAll}
            hasSubtitles={doneItems.length > 0}
            trigger={
              <Button size="lg" className="w-full" disabled={doneItems.length === 0 || isExporting}>
                {isExporting ? <Spinner /> : <Download className="size-4" />}
                {t("workspace.batch.exportAll", { count: doneItems.length })}
              </Button>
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
    queued: <Circle className="size-4 text-muted-foreground/60" />,
    running: <Spinner className="size-4" />,
    done: <CheckCircle2 className="size-4 text-green-600 dark:text-green-500" />,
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
    <li className={cn("flex items-center gap-3 px-4 py-2.5", item.status === "done" && "hover:bg-muted/40")}>
      <span className="flex size-5 shrink-0 items-center justify-center">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-sm font-medium">{item.name}</span>
        <span
          className={cn(
            "truncate text-xs",
            item.status === "failed" ? "text-destructive" : "text-muted-foreground",
          )}
          title={detail}
        >
          {detail}
        </span>
        {isRunning && activeStep?.progress !== undefined && (
          <Progress value={activeStep.progress} className="h-1" />
        )}
      </span>
      {item.status === "done" && (
        <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 gap-0.5 px-2 text-xs text-primary" onClick={onOpen}>
          {t("workspace.batch.open")}
          <ChevronRight className="size-3.5" />
        </Button>
      )}
      {(item.status === "failed" || item.status === "cancelled") && canRetry && (
        <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 gap-1 px-2 text-xs" onClick={onRetry}>
          <RotateCcw className="size-3.5" />
          {t("workspace.batch.retry")}
        </Button>
      )}
    </li>
  );
}
