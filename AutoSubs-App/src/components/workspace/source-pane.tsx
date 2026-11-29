import * as React from "react";
import { History, PlayCircle, Plus, X } from "lucide-react";
import { FileIcon } from "@untitledui/file-icons";
import { useTranslation } from "react-i18next";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { PaneHeader } from "@/components/layout/pane-header";
import { EditorList, EditorPicker, useActiveEditor } from "@/components/layout/editor-picker";
import {
  FileDropArea,
  pickMediaFiles,
  SourceModeTabs,
  TimelineTrackSelector,
} from "@/components/transcription/source-section";
import { isSupportedMediaFile } from "@/components/transcription/utils";
import { TranscriptHistoryPopover } from "@/components/subtitles/transcript-history-popover";
import { useTranscriptionRun } from "@/contexts/TranscriptionRunContext";
import { useSettingsStore } from "@/stores/settings-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { fileNameOf } from "@/stores/batch-store";
import { cn } from "@/lib/utils";
import type { SubtitleDocumentListItem } from "@/utils/file-utils";
import type { Track } from "@/types";

export interface TranscriptDocumentsProps {
  transcriptDocuments: SubtitleDocumentListItem[];
  isLoadingTranscriptDocuments: boolean;
  onTranscriptDocumentsRefresh: () => Promise<void>;
}

/**
 * The right pane before a run: what to transcribe, and the button that starts
 * it. The editor picker sits in the Timeline tab, the only source that needs
 * an editor, which keeps the header free for the pane's own navigation.
 */
export function SourcePane({
  transcriptDocuments,
  isLoadingTranscriptDocuments,
  onTranscriptDocumentsRefresh,
}: TranscriptDocumentsProps) {
  const { t } = useTranslation();
  const {
    audioInputMode,
    setAudioInputMode,
    selectedIntegration,
    timelineInfo,
    refreshAudioTracks,
    fileInput,
    setFileInput,
    fileInputs,
    addFiles,
    removeFile,
    isProcessing,
    isStarting,
    start,
  } = useTranscriptionRun();
  const isBatch = fileInputs.length > 1;
  const showDocument = useWorkspaceStore((s) => s.showDocument);
  const selectedInputTracksByApp = useSettingsStore((s) => s.selectedInputTracksByApp);
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const [isRefreshingTracks, setIsRefreshingTracks] = React.useState(false);

  const { active: activeEditor } = useActiveEditor();
  const isEditorConnected = Boolean(activeEditor?.connected);
  const inputTracks: Track[] = React.useMemo(
    () => timelineInfo?.inputTracks ?? [],
    [timelineInfo],
  );

  React.useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    (async () => {
      const webview = await getCurrentWebview();
      const stop = await webview.onDragDropEvent((event) => {
        if (event.payload.type !== "drop") return;
        // Dropped files join the list, so a batch can be built up from
        // several folders.
        const files = event.payload.paths.filter(isSupportedMediaFile);
        if (files.length > 0) addFiles(files);
      });
      if (disposed) stop();
      else unlisten = stop;
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [addFiles]);

  const handleRefreshAudioTracks = React.useCallback(async () => {
    if (isRefreshingTracks) return;
    try {
      setIsRefreshingTracks(true);
      await refreshAudioTracks();
    } finally {
      setIsRefreshingTracks(false);
    }
  }, [isRefreshingTracks, refreshAudioTracks]);

  // Drop selected tracks that no longer exist (after manual or auto refresh).
  React.useEffect(() => {
    const currentSelectedTracks = selectedInputTracksByApp[selectedIntegration] || [];
    const validTrackIds = inputTracks.map((track) => track.value);
    // Don't wipe persisted selections while the track list is still loading
    // or when the host editor reports no audio tracks yet.
    if (validTrackIds.length === 0) return;

    const cleaned = currentSelectedTracks.filter((trackId: string) =>
      validTrackIds.includes(trackId),
    );
    if (cleaned.length !== currentSelectedTracks.length) {
      updateSetting("selectedInputTracksByApp", {
        ...selectedInputTracksByApp,
        [selectedIntegration]: cleaned,
      });
    }
  }, [inputTracks, selectedInputTracksByApp, selectedIntegration, updateSetting]);

  const selectedTrackCount = (selectedInputTracksByApp[selectedIntegration] || []).length;
  const startDisabled =
    isProcessing ||
    isStarting ||
    (audioInputMode === "file" && fileInputs.length === 0) ||
    (audioInputMode === "timeline" && (selectedTrackCount === 0 || inputTracks.length === 0));

  const startButtonLabel =
    audioInputMode === "timeline" && selectedTrackCount > 0 && inputTracks.length > 0
      ? `${t("common.generateSubtitles")} (${selectedTrackCount})`
      : audioInputMode === "file" && isBatch
        ? t("workspace.batch.generateAll", { count: fileInputs.length })
        : t("common.generateSubtitles");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PaneHeader
        side="right"
        actions={
          <TranscriptHistoryPopover
            subtitleDocuments={transcriptDocuments}
            isLoading={isLoadingTranscriptDocuments}
            onTranscriptOpen={showDocument}
            onRefresh={onTranscriptDocumentsRefresh}
            tooltipLabel={t("subtitles.previousSubtitles")}
            trigger={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("subtitles.previousSubtitles")}
              >
                <History />
              </Button>
            }
          />
        }
      />

      <div className="flex min-h-0 flex-1 flex-col p-3.5">
        <div className="mb-2.5 w-full">
          <SourceModeTabs
            audioInputMode={audioInputMode}
            onAudioInputModeChange={setAudioInputMode}
            onSwitchToTimeline={handleRefreshAudioTracks}
          />
        </div>
        {/* minmax(0, 1fr): a grid column otherwise grows to its widest
            content, and a long file path would push the list off the pane. */}
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-1">
          <div
            className={cn(
              "col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col gap-2.5 transition-opacity",
              audioInputMode !== "timeline" && "pointer-events-none opacity-0",
            )}
          >
            {/* Until an editor is connected there are no tracks to show, so
                the editors take their place. Once connected, switching editor
                is a rarer need and moves to the foot of the track list. */}
            {isEditorConnected ? (
              <TimelineTrackSelector
                inputTracks={inputTracks}
                selectedIntegration={selectedIntegration}
                onRefreshTracks={handleRefreshAudioTracks}
                isRefreshingTracks={isRefreshingTracks}
                footer={<EditorPicker showStatus className="max-w-full" />}
              />
            ) : (
              <EditorList />
            )}
          </div>
          <div
            className={cn(
              "col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col gap-2 transition-opacity",
              audioInputMode !== "file" && "pointer-events-none opacity-0",
            )}
          >
            {isBatch ? (
              <FileList files={fileInputs} onRemove={removeFile} />
            ) : (
              <FileDropArea
                selectedFile={fileInput}
                // Clicking the chosen file swaps it; Add files adds to it.
                onFilesChosen={(files) => {
                  setFileInput(null);
                  addFiles(files);
                }}
              />
            )}
            {fileInputs.length > 0 && (
              <div className="flex shrink-0 items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1.5 px-2 text-xs"
                  onClick={async () => addFiles(await pickMediaFiles(t))}
                >
                  <Plus className="size-3.5" />
                  {t("workspace.batch.addFiles")}
                </Button>
                {!isBatch && fileInput && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 gap-1.5 px-2 text-xs text-muted-foreground"
                    onClick={() => removeFile(fileInput)}
                  >
                    <X className="size-3.5" />
                    {t("workspace.batch.remove")}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="shrink-0 border-t p-3">
        <Button
          onClick={() => void start()}
          size="lg"
          disabled={startDisabled}
          className="w-full"
        >
          {isStarting ? <Spinner /> : <PlayCircle className="size-4" />}
          {startButtonLabel}
        </Button>
      </div>
    </div>
  );
}

/** The chosen files when there are several: they run as one batch. */
function FileList({ files, onRemove }: { files: string[]; onRemove: (path: string) => void }) {
  const { t } = useTranslation();
  return (
    <ul className="min-h-0 min-w-0 flex-1 divide-y overflow-y-auto overflow-x-hidden rounded-2xl border bg-card">
      {files.map((path) => {
        const name = fileNameOf(path);
        const extension = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
        return (
          <li key={path} className="flex items-center gap-3 px-3 py-2">
            <FileIcon type={extension} size={28} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{name}</span>
              <span className="truncate text-xs text-muted-foreground">{path}</span>
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 shrink-0 text-muted-foreground"
              aria-label={`${t("workspace.batch.remove")}: ${name}`}
              onClick={() => onRemove(path)}
            >
              <X className="size-3.5" />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
