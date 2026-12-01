import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { PillButton } from "@/components/kit";
import { DraftTranscriptPanel } from "@/components/panes/running/draft-transcript-panel";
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
    <div data-region="running-pane" className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        <DraftTranscriptPanel
          segments={livePreviewSegments}
          isComplete={!isRunActive}
          progress={progress}
        />
      </div>
      <div data-region="running-actions" className="shrink-0 px-4 pb-4 pt-1">
        <PillButton
          onClick={() => void cancel()}
          size="xl"
          variant="outline"
          mono
          disabled={!isProcessing}
          className="w-full"
        >
          <X size={14} aria-hidden="true" />
          {t("common.cancel")}
        </PillButton>
      </div>
    </div>
  );
}
