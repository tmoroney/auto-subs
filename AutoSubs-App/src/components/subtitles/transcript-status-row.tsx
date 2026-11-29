import { WrapText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { FORMAT_SECTION_ID } from "@/components/format/format-section";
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
    <div className="flex h-10 shrink-0 items-center gap-2 border-b pl-[18px] pr-2 text-xs">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="shrink-0 text-muted-foreground">{countLabel}</span>
      </div>

      {/* Formatting lives in the left pane, beside the subtitles it changes;
          this takes the user there rather than opening a second copy. */}
      <Button
        type="button"
        variant="ghost"
        // Ghost, not outline: a bordered-and-filled control is a heavy
        // object to drop into a light metadata strip, and at this row
        // height it reads as crammed in. With a label to carry the
        // meaning, hover is enough of an affordance.
        className="h-7 shrink-0 gap-1.5 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
        onClick={revealFormatSection}
      >
        <WrapText className="size-3.5" />
        {t("subtitles.reformat")}
      </Button>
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
