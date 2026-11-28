import * as React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TextFormattingPanel } from "@/components/settings/text-formatting-panel";
import { useSettingsStore } from "@/stores/settings-store";
import {
  ChevronsUpDownIcon,
  type ChevronsUpDownIconHandle,
} from "@/components/ui/icons/chevrons-up-down";
import { getDensityCharLimits } from "@/api/formatting-api";

type DensityLimits = { less: number; standard: number; more: number };

// Latin-profile fallback shown until the backend command resolves real values.
const DEFAULT_LIMITS: DensityLimits = { less: 27, standard: 38, more: 49 };

export function FormatRow() {
  const { t } = useTranslation();
  const textDensity = useSettingsStore((s) => s.textDensity);
  const maxLinesPerSubtitle = useSettingsStore((s) => s.maxLinesPerSubtitle);
  const language = useSettingsStore((s) => s.language);
  const targetLanguage = useSettingsStore((s) => s.targetLanguage);
  const translate = useSettingsStore((s) => s.translate);

  const chevronsRef = React.useRef<ChevronsUpDownIconHandle>(null);
  const [openFormatting, setOpenFormatting] = React.useState(false);
  const [limits, setLimits] = React.useState<DensityLimits>(DEFAULT_LIMITS);
  const outputLanguage = translate ? targetLanguage : language;

  React.useEffect(() => {
    let cancelled = false;
    getDensityCharLimits(outputLanguage)
      .then((l) => {
        if (!cancelled) setLimits(l);
      })
      .catch(() => {
        // Keep the previous values on error.
      });
    return () => {
      cancelled = true;
    };
  }, [outputLanguage]);

  const styleLabel = t("actionBar.rows.format", "Format");
  const presetLimit =
    textDensity === "less" ||
    textDensity === "standard" ||
    textDensity === "more"
      ? limits[textDensity]
      : null;

  return (
    <Popover open={openFormatting} onOpenChange={setOpenFormatting}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="default"
          aria-haspopup="dialog"
          aria-expanded={openFormatting}
          aria-label={styleLabel}
          title={styleLabel}
          onMouseEnter={() => chevronsRef.current?.startAnimation()}
          onMouseLeave={() => chevronsRef.current?.stopAnimation()}
          className="group h-10 min-w-0 w-full select-none justify-start gap-2 rounded-lg bg-muted/30 pl-4 pr-3 text-sm font-medium shadow-none transition-colors hover:bg-accent hover:text-primary focus:ring-0 dark:bg-muted"
        >
          <span className="min-w-0 flex-1 truncate text-left">
            {t("actionBar.format.linesShort", { count: maxLinesPerSubtitle })}
            <span className="mx-1.5 text-muted-foreground/60">·</span>
            {t(`actionBar.format.textDensity.${textDensity}`)}
            {presetLimit !== null && (
              <span className="ml-2 font-normal text-muted-foreground/60">
                {t("actionBar.density.charsShort", { count: presetLimit })}
              </span>
            )}
          </span>
          <ChevronsUpDownIcon
            ref={chevronsRef}
            className="shrink-0 [&_svg]:size-4"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-80 p-0"
        align="center"
        side="top"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <TextFormattingPanel />
      </PopoverContent>
    </Popover>
  );
}
