import { WrapText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TextFormattingPanel } from "@/components/settings/text-formatting-panel";

interface TranscriptStatusRowProps {
  subtitleCount: number;
  /** Number of subtitles matching the active search, or null when not searching. */
  matchCount: number | null;
  showReformat: boolean;
  onReformatOpenChange: (open: boolean) => void;
  onApplyReformat: () => Promise<void>;
}

export function TranscriptStatusRow({
  subtitleCount,
  matchCount,
  showReformat,
  onReformatOpenChange,
  onApplyReformat,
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

      <Popover open={showReformat} onOpenChange={onReformatOpenChange}>
        {/* No tooltip: the button is labelled, so one would just repeat it. */}
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            // Ghost, not outline: a bordered-and-filled control is a heavy
            // object to drop into a light metadata strip, and at this row
            // height it reads as crammed in. With a label to carry the
            // meaning, hover is enough of an affordance.
            className="h-7 shrink-0 gap-1.5 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <WrapText className="size-3.5" />
            {t("subtitles.reformat")}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-80 p-0"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <TextFormattingPanel
            showActions
            onCancel={() => onReformatOpenChange(false)}
            onApply={onApplyReformat}
            applyDisabled={subtitleCount === 0}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
