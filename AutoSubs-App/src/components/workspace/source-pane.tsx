import * as React from "react";
import { History, PlayCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { PaneHeader } from "@/components/layout/pane-header";
import { EditorList, EditorPicker, useActiveEditor } from "@/components/layout/editor-picker";
import {
  FileDropArea,
  SourceModeTabs,
  TimelineTrackSelector,
} from "@/components/transcription/source-section";
import { isSupportedMediaFile } from "@/components/transcription/utils";
import { TranscriptHistoryPopover } from "@/components/subtitles/transcript-history-popover";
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
    isProcessing,
    isStarting,
    start,
  } = useTranscriptionRun();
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
        const supportedFile = event.payload.paths.find(isSupportedMediaFile);
        if (supportedFile) setFileInput(supportedFile);
      });
      if (disposed) stop();
      else unlisten = stop;
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [setFileInput]);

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
    (audioInputMode === "file" && !fileInput) ||
    (audioInputMode === "timeline" && (selectedTrackCount === 0 || inputTracks.length === 0));

  const startButtonLabel =
    audioInputMode === "timeline" && selectedTrackCount > 0 && inputTracks.length > 0
      ? `${t("common.generateSubtitles")} (${selectedTrackCount})`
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
        <div className="grid min-h-0 flex-1 grid-rows-1">
          <div
            className={cn(
              "col-start-1 row-start-1 flex min-h-0 flex-col gap-2.5 transition-opacity",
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
          <FileDropArea
            selectedFile={fileInput}
            onSelectedFileChange={setFileInput}
            className={cn(
              "col-start-1 row-start-1 transition-opacity",
              audioInputMode !== "file" && "pointer-events-none opacity-0",
            )}
          />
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
