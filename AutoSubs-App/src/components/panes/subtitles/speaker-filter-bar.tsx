import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SpeakerSwatch } from "@/components/shared/speaker-editor";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { useWorkspaceStore } from "@/stores/workspace-store";

/**
 * While the list is narrowed to one speaker, says so above it and offers the
 * way back to everyone. Otherwise it takes no space.
 */
export function SpeakerFilterBar() {
  const { t } = useTranslation();
  const { speakers } = useSubtitleDocument();
  const speakerFilter = useWorkspaceStore((s) => s.speakerFilter);
  const setSpeakerFilter = useWorkspaceStore((s) => s.setSpeakerFilter);
  const speaker = speakerFilter === null ? undefined : speakers[speakerFilter];
  if (!speaker) return null;
  const name = speaker.name || t("subtitles.speakerLabel", { number: (speakerFilter ?? 0) + 1 });

  return (
    <div data-region="subtitles-filter" className="flex shrink-0 items-center border-b px-3.5 py-2 text-xs">
      <button
        type="button"
        onClick={() => setSpeakerFilter(null)}
        aria-label={`${t("workspace.speakers.showAll")}: ${name}`}
        className="flex min-w-0 items-center gap-1.5 rounded-full border bg-card py-1 pl-2.5 pr-1.5 hover:bg-muted"
      >
        <SpeakerSwatch speaker={speaker} className="size-2" />
        <span className="min-w-0 truncate">{t("workspace.speakers.only", { name })}</span>
        <X className="size-3 shrink-0 text-muted-foreground" />
      </button>
    </div>
  );
}
