import * as React from "react";
import { ArrowRight, History, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { IconButton, PillButton, Spinner } from "@/components/kit";
import { PaneHeader } from "@/components/shared/pane-header";
import { BatchFileList } from "@/components/panes/source/batch-file-list";
import { EditorConnectCard, EditorPicker, useActiveEditor } from "@/components/shared/editor-picker";
import {
  FileDropArea,
  pickMediaFiles,
  SourceModeTabs,
  TimelineTrackSelector,
} from "@/components/panes/source/source-section";
import { isSupportedMediaFile } from "@/lib/transcription";
import { TranscriptHistoryPopover } from "@/components/shared/transcript-history-popover";
import { useTranscriptionRun } from "@/contexts/TranscriptionRunContext";
import { useSettingsStore } from "@/stores/settings-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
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

  const [scrolled, setScrolled] = React.useState(false);

  return (
    <div data-region="source-pane" className="flex h-full min-h-0 flex-col">
      <PaneHeader
        side="right"
        region="source-header"
        scrolled={scrolled}
        className="h-16 px-4"
        title={
          <SourceModeTabs
            audioInputMode={audioInputMode}
            onAudioInputModeChange={setAudioInputMode}
            onSwitchToTimeline={handleRefreshAudioTracks}
          />
        }
        actions={
          <TranscriptHistoryPopover
            subtitleDocuments={transcriptDocuments}
            isLoading={isLoadingTranscriptDocuments}
            onTranscriptOpen={showDocument}
            onRefresh={onTranscriptDocumentsRefresh}
            tooltipLabel={t("subtitles.previousSubtitles")}
            trigger={
              <IconButton size="lg" label={t("subtitles.previousSubtitles")} tooltip={false}>
                <History size={17} aria-hidden="true" />
              </IconButton>
            }
          />
        }
      />

      {/* minmax(0, 1fr): a grid column otherwise grows to its widest content,
          and a long file path would push the list off the pane. */}
      <div
        data-region="source-body"
        className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-1 px-4 pb-2"
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
      >
        <div
          data-region="source-timeline"
          className={cn(
            "col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col gap-3 transition-opacity",
            audioInputMode !== "timeline" && "pointer-events-none opacity-0",
          )}
        >
          {/* Until an editor is connected there are no tracks to show, so the
              editors take their place. Once connected, switching editor is a
              rarer need and moves to the foot of the track list. */}
          {isEditorConnected ? (
            <TimelineTrackSelector
              inputTracks={inputTracks}
              selectedIntegration={selectedIntegration}
              onRefreshTracks={handleRefreshAudioTracks}
              isRefreshingTracks={isRefreshingTracks}
              footer={<EditorPicker showStatus className="max-w-full" />}
            />
          ) : (
            <EditorConnectCard />
          )}
        </div>
        <div
          data-region="source-files"
          className={cn(
            "col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col gap-3 transition-opacity",
            audioInputMode !== "file" && "pointer-events-none opacity-0",
          )}
        >
          {isBatch ? (
            <BatchFileList files={fileInputs} onRemove={removeFile} />
          ) : (
            <FileDropArea
              selectedFile={fileInput}
              onRemove={fileInput ? () => removeFile(fileInput) : undefined}
              // Clicking the chosen file swaps it; Add files adds to it.
              onFilesChosen={(files) => {
                setFileInput(null);
                addFiles(files);
              }}
            />
          )}
        </div>
      </div>

      <div data-region="source-actions" className="flex shrink-0 gap-2 px-4 pb-4 pt-1">
        {audioInputMode === "file" && fileInputs.length > 0 && (
          <PillButton
            variant="outline"
            size="xl"
            mono
            className="px-5"
            onClick={async () => addFiles(await pickMediaFiles(t))}
          >
            <Plus size={14} aria-hidden="true" />
            {t("workspace.batch.addFiles")}
          </PillButton>
        )}
        <PillButton
          variant="action"
          size="xl"
          className="flex-1"
          onClick={() => void start()}
          disabled={startDisabled}
        >
          {startButtonLabel}
          {isStarting ? <Spinner /> : <ArrowRight size={16} aria-hidden="true" />}
        </PillButton>
      </div>
    </div>
  );
}
