import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { DraftTranscriptPanel } from "@/components/subtitles/draft-transcript-panel";
import { useProgress } from "@/contexts/ProgressContext";
import { useTranscriptionRun } from "@/contexts/TranscriptionRunContext";

/**
 * The right pane during a run: the transcript as it is produced, with the
 * step progress as a hairline, and Cancel as the one action.
 */
export function RunningPane({ progress }: { progress: number }) {
  const { t } = useTranslation();
  const { livePreviewSegments, isRunActive } = useProgress();
  const { cancel, isProcessing } = useTranscriptionRun();

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        <DraftTranscriptPanel
          segments={livePreviewSegments}
          isComplete={!isRunActive}
          progress={progress}
        />
      </div>
      <div className="shrink-0 border-t p-3">
        <Button
          onClick={() => void cancel()}
          size="lg"
          variant="outline"
          disabled={!isProcessing}
          className="w-full"
        >
          <X className="size-4" />
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}
