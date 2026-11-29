import * as React from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getDensityCharLimits } from "@/api/formatting-api";
import { getActiveCensorWords } from "@/censor/merge";
import { useSettingsStore } from "@/stores/settings-store";
import type { Settings } from "@/types";
import { CensorEditor } from "./censor-editor";
import { ExpandableRow, SettingRow, SettingsSection } from "./setting-rows";

type DensityLimits = { less: number; standard: number; more: number };
type Density = Settings["textDensity"];
type TextCase = Settings["textCase"];

// Latin-profile fallback shown until the backend resolves real values.
const DEFAULT_LIMITS: DensityLimits = { less: 27, standard: 38, more: 49 };
const LINE_COUNTS = [1, 2, 3];

/** Lets other parts of the app bring the user to the Format controls. */
export const FORMAT_SECTION_ID = "format-section";

const selectClass = "h-8 w-auto min-w-[7.5rem] gap-2 bg-background text-sm";

/** Resolved characters per line for the density presets, in the output language. */
function useDensityLimits(): DensityLimits {
  const language = useSettingsStore((s) => s.language);
  const targetLanguage = useSettingsStore((s) => s.targetLanguage);
  const translate = useSettingsStore((s) => s.translate);
  const outputLanguage = translate ? targetLanguage : language;
  const [limits, setLimits] = React.useState<DensityLimits>(DEFAULT_LIMITS);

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

  return limits;
}

/**
 * How the subtitles read: how they are split into lines and cues, and what is
 * done to the words. The one place formatting is edited.
 */
export function FormatSection() {
  const { t } = useTranslation();
  const {
    textDensity,
    customMaxCharsPerLine,
    customMaxWordsPerLine,
    customDensityUnit,
    maxLinesPerSubtitle,
    textCase,
    removePunctuation,
    enableCensor,
    activeCensorLists,
    censoredWords,
  } = useSettingsStore(
    useShallow((s) => ({
      textDensity: s.textDensity,
      customMaxCharsPerLine: s.customMaxCharsPerLine,
      customMaxWordsPerLine: s.customMaxWordsPerLine,
      customDensityUnit: s.customDensityUnit,
      maxLinesPerSubtitle: s.maxLinesPerSubtitle,
      textCase: s.textCase,
      removePunctuation: s.removePunctuation,
      enableCensor: s.enableCensor,
      activeCensorLists: s.activeCensorLists,
      censoredWords: s.censoredWords,
    })),
  );
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const limits = useDensityLimits();

  // Keep an unusual saved line count selectable rather than silently changing it.
  const lineCounts = LINE_COUNTS.includes(maxLinesPerSubtitle)
    ? LINE_COUNTS
    : [...LINE_COUNTS, maxLinesPerSubtitle].sort((a, b) => a - b);

  const censorWordCount = React.useMemo(
    () => getActiveCensorWords({ enableCensor, censoredWords, activeCensorLists }).length,
    [enableCensor, censoredWords, activeCensorLists],
  );

  const densityLabel = (value: Density) => (
    <>
      {t(`actionBar.format.textDensity.${value}`)}
      {value !== "single" && value !== "custom" && (
        <span className="ml-2 font-normal text-muted-foreground/70">
          {t("actionBar.density.charsShort", { count: limits[value] })}
        </span>
      )}
    </>
  );

  return (
    <SettingsSection id={FORMAT_SECTION_ID} title={t("actionBar.rows.format", "Format")}>
      <SettingRow label={t("actionBar.format.lineCountTitle")} htmlFor="format-lines">
        <Select
          value={String(maxLinesPerSubtitle)}
          onValueChange={(value) => updateSetting("maxLinesPerSubtitle", Number(value))}
        >
          <SelectTrigger id="format-lines" className={selectClass}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {lineCounts.map((count) => (
              <SelectItem key={count} value={String(count)}>
                {t("actionBar.format.linesShort", { count })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>

      <div>
        <SettingRow label={t("actionBar.format.textDensityTitle")} htmlFor="format-density">
          <Select
            value={textDensity}
            onValueChange={(value) => updateSetting("textDensity", value as Density)}
          >
            <SelectTrigger id="format-density" className={selectClass}>
              <SelectValue>{t(`actionBar.format.textDensity.${textDensity}`)}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
              {(["single", "less", "standard", "more", "custom"] as const).map((value) => (
                <SelectItem key={value} value={value}>
                  {densityLabel(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        {textDensity === "custom" && (
          <div className="flex items-center justify-end gap-2 px-3 pb-2">
            <Input
              type="number"
              min="1"
              max={customDensityUnit === "words" ? "20" : "100"}
              step="1"
              aria-label={t("actionBar.format.textDensityTitle")}
              value={customDensityUnit === "words" ? customMaxWordsPerLine : customMaxCharsPerLine}
              onChange={(e) => {
                const n = Math.max(1, Math.floor(Number(e.target.value) || 0));
                updateSetting(
                  customDensityUnit === "words" ? "customMaxWordsPerLine" : "customMaxCharsPerLine",
                  n,
                );
              }}
              className="h-8 w-16 bg-background text-sm"
            />
            <Select
              value={customDensityUnit}
              onValueChange={(value) => updateSetting("customDensityUnit", value as "chars" | "words")}
            >
              <SelectTrigger className={selectClass}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="chars">{t("actionBar.density.characters")}</SelectItem>
                <SelectItem value="words">{t("actionBar.density.words")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      <SettingRow label={t("actionBar.format.textCaseTitle")} htmlFor="format-case">
        <Select value={textCase} onValueChange={(value) => updateSetting("textCase", value as TextCase)}>
          <SelectTrigger id="format-case" className={selectClass}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="none">{t("actionBar.format.textCase.normal")}</SelectItem>
            <SelectItem value="lowercase">{t("actionBar.format.textCase.lowercase")}</SelectItem>
            <SelectItem value="uppercase">{t("actionBar.format.textCase.uppercase")}</SelectItem>
            <SelectItem value="titlecase">{t("actionBar.format.textCase.titleCase")}</SelectItem>
          </SelectContent>
        </Select>
      </SettingRow>

      <SettingRow label={t("actionBar.format.removePunctuationTitle")} htmlFor="format-punctuation">
        <Switch
          id="format-punctuation"
          checked={removePunctuation}
          onCheckedChange={(checked: boolean) => updateSetting("removePunctuation", checked)}
        />
      </SettingRow>

      <ExpandableRow
        id="censor"
        label={t("actionBar.censor.title")}
        summary={
          enableCensor
            ? t("actionBar.censor.wordCount", { count: censorWordCount })
            : t("actionBar.common.off")
        }
        trailing={
          <Switch
            checked={enableCensor}
            aria-label={t("actionBar.censor.title")}
            onCheckedChange={(checked: boolean) => updateSetting("enableCensor", checked)}
          />
        }
      >
        <CensorEditor />
      </ExpandableRow>
    </SettingsSection>
  );
}
