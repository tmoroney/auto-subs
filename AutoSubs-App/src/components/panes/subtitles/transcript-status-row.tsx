import { WrapText, X } from "lucide-react";
import { SpeakerSwatch } from "@/components/shared/speaker-editor";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { useTranslation } from "react-i18next";
import { PillButton } from "@/components/kit";
import { FORMAT_SECTION_ID } from "@/components/panes/setup/format-section";
import { useWorkspaceStore } from "@/stores/workspace-store";

interface TranscriptStatusRowProps {
  subtitleCount: number;
  /** Number of subtitles matching the active search, or null when not searching. */
  matchCount: number | null;
}

export function TranscriptStatusRow({
  subtitleCount,
  matchCount,
}: TranscriptStatusRowProps) {
  const { t } = useTranslation();
  const { speakers } = useSubtitleDocument();
  const speakerFilter = useWorkspaceStore((s) => s.speakerFilter);
  const setSpeakerFilter = useWorkspaceStore((s) => s.setSpeakerFilter);
  const filteredSpeaker = speakerFilter === null ? undefined : speakers[speakerFilter];
  const filteredSpeakerName =
    filteredSpeaker?.name || t("subtitles.speakerLabel", { number: (speakerFilter ?? 0) + 1 });
  // While searching, the count segment becomes the results readout.
  const countLabel =
    matchCount === null
      ? t("subtitles.status.count", { count: subtitleCount })
      : t("subtitles.status.matches", { count: matchCount });

  return (
    // Left padding matches the subtitle rows below (p-4 + border-l-2 = 18px)
    // so the count sits in the same column as the transcript text. The file
    // name is the pane's title, so it isn't repeated here.
    // Right padding matches the search field above, which the button belongs to.
    <div data-region="subtitles-status" className="flex h-10 shrink-0 items-center gap-2 border-b pl-[18px] pr-2 text-xs">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="shrink-0 text-muted-foreground">{countLabel}</span>
        {filteredSpeaker && (
          // The list is narrowed to one speaker; say so here, where the count
          // is, and offer the way back to everyone.
          <button
            type="button"
            onClick={() => setSpeakerFilter(null)}
            aria-label={`${t("workspace.speakers.showAll")}: ${filteredSpeakerName}`}
            className="flex min-w-0 items-center gap-1.5 rounded-full border bg-card py-0.5 pl-2 pr-1 hover:bg-muted"
          >
            <SpeakerSwatch speaker={filteredSpeaker} className="size-2" />
            <span className="min-w-0 truncate">
              {t("workspace.speakers.only", { name: filteredSpeakerName })}
            </span>
            <X className="size-3 shrink-0 text-muted-foreground" />
          </button>
        )}
      </div>

      {/* Formatting lives in the left pane, beside the subtitles it changes;
          this takes the user there rather than opening a second copy. */}
      <PillButton size="sm"
        type="button"
        variant="ghost"
        // Ghost, not outline: a bordered-and-filled control is a heavy
        // object to drop into a light metadata strip, and at this row
        // height it reads as crammed in. With a label to carry the
        // meaning, hover is enough of an affordance.
        className="shrink-0 gap-1.5 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
        onClick={revealFormatSection}
      >
        <WrapText className="size-3.5" />
        {t("subtitles.reformat")}
      </PillButton>
    </div>
  );
}

/** Bring the Format controls into view, switching panes on a narrow window. */
function revealFormatSection() {
  useWorkspaceStore.getState().setNarrowPane("left");
  // After the pane switch has rendered.
  window.requestAnimationFrame(() => {
    const section = document.getElementById(FORMAT_SECTION_ID);
    if (!section) return;
    section.scrollIntoView({ behavior: "smooth", block: "start" });
    section.querySelector<HTMLElement>("button, [tabindex]")?.focus({ preventScroll: true });
  });
}
