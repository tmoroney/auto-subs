import * as React from "react";
import { Pencil, RotateCcw, SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { Input } from "@/components/ui/input";
import { Chip, Divider, IconButton, Label, PillButton, Segmented, Slab, TickSlider } from "@/components/kit";
import { getDensityCharLimits, reformatSubtitles } from "@/api/formatting-api";
import { getActiveCensorWords } from "@/censor/merge";
import { toFormattingOptions } from "@/lib/format-options";
import { buildSampleTranscript } from "@/lib/sample-transcript";
import { useSettingsStore } from "@/stores/settings-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import type { Settings, Subtitle } from "@/types";
import { CensorEditor } from "./censor-editor";

type DensityLimits = { less: number; standard: number; more: number };
type Density = Settings["textDensity"];
type TextCase = Settings["textCase"];

// Latin-profile fallback shown until the backend resolves real values.
const DEFAULT_LIMITS: DensityLimits = { less: 27, standard: 38, more: 49 };
const LINE_COUNTS = [1, 2, 3];
const DENSITY_STOPS = ["single", "less", "standard", "more"] as const;
/** Ticks drawn for the density slider; the four stops land on every eighth. */
const DENSITY_TICKS = 25;
/** Wait for the user to stop clicking through options before formatting. */
const DEBOUNCE_MS = 150;
const CENSOR_ROW = "censor";

/** Lets other parts of the app bring the user to the Format controls. */
export const FORMAT_SECTION_ID = "format-section";

/** The language the subtitles come out in, which decides how lines break. */
function useOutputLanguage(): string {
  const { i18n } = useTranslation();
  const language = useSettingsStore((s) => s.language);
  const targetLanguage = useSettingsStore((s) => s.targetLanguage);
  const translate = useSettingsStore((s) => s.translate);
  const spoken = language === "auto" ? i18n.language : language;
  return translate ? targetLanguage : spoken;
}

/** Resolved characters per line for the density presets, in the output language. */
function useDensityLimits(outputLanguage: string): DensityLimits {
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
 * The sample text for the output language: what the user typed for it, or the
 * UI's own sample line. People transcribe far more languages than the UI is
 * translated into, so they can type a line in theirs.
 */
function useSampleText(outputLanguage: string) {
  const { t } = useTranslation();
  const saved = useSettingsStore((s) => s.sampleTexts[outputLanguage]);
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const fallback = t("format.sample.default");

  const save = (text: string) => {
    const { sampleTexts } = useSettingsStore.getState();
    const next = { ...sampleTexts };
    const trimmed = text.trim();
    if (trimmed && trimmed !== fallback) next[outputLanguage] = trimmed;
    else delete next[outputLanguage];
    updateSetting("sampleTexts", next);
  };

  return { text: saved ?? fallback, isCustom: saved !== undefined, save, reset: () => save("") };
}

/** The sample run through the real formatter with the current settings. */
function useFormattedSample(text: string, outputLanguage: string): Subtitle[] | null {
  const settings = useSettingsStore(
    useShallow((s) => ({
      textDensity: s.textDensity,
      customMaxCharsPerLine: s.customMaxCharsPerLine,
      customMaxWordsPerLine: s.customMaxWordsPerLine,
      customDensityUnit: s.customDensityUnit,
      maxLinesPerSubtitle: s.maxLinesPerSubtitle,
      textCase: s.textCase,
      removePunctuation: s.removePunctuation,
      enableCensor: s.enableCensor,
      censoredWords: s.censoredWords,
      activeCensorLists: s.activeCensorLists,
      censorStyle: s.censorStyle,
    })),
  );
  const [cues, setCues] = React.useState<Subtitle[] | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      reformatSubtitles(buildSampleTranscript(text), toFormattingOptions(settings, { language: outputLanguage }))
        .then((result) => {
          if (!cancelled) setCues(result);
        })
        .catch((error) => {
          // A preview is not worth an error dialog; keep the last good one.
          console.error("Caption preview failed:", error);
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, settings, outputLanguage]);

  return cues;
}

/**
 * How the subtitles read, edited on a preview of them: a sample caption on
 * top, run through the real formatter, and every format control underneath.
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
  const outputLanguage = useOutputLanguage();
  const limits = useDensityLimits(outputLanguage);
  const sample = useSampleText(outputLanguage);
  const cues = useFormattedSample(sample.text, outputLanguage);
  const censorOpen = useWorkspaceStore((s) => s.expandedRow === CENSOR_ROW);
  const toggleRow = useWorkspaceStore((s) => s.toggleRow);

  // Keep an unusual saved line count selectable rather than silently changing it.
  const lineCounts = LINE_COUNTS.includes(maxLinesPerSubtitle)
    ? LINE_COUNTS
    : [...LINE_COUNTS, maxLinesPerSubtitle].sort((a, b) => a - b);

  const censorWordCount = React.useMemo(
    () => getActiveCensorWords({ enableCensor, censoredWords, activeCensorLists }).length,
    [enableCensor, censoredWords, activeCensorLists],
  );

  const isCustomDensity = textDensity === "custom";
  const densityIndex = Math.max(0, DENSITY_STOPS.indexOf(textDensity as (typeof DENSITY_STOPS)[number]));
  const densityValue = (density: Density) =>
    density === "single" || density === "custom"
      ? t(`actionBar.format.textDensity.${density}`)
      : `${t(`actionBar.format.textDensity.${density}`)} · ${t("actionBar.density.charsShort", { count: limits[density] })}`;

  return (
    <Slab id={FORMAT_SECTION_ID} className="flex shrink-0 scroll-mt-3 flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-3 pl-4 pr-3 pt-3">
        <Label dot="signal">{t("format.sample.label")}</Label>
        <IconButton
          label={t("format.sample.restore")}
          size="sm"
          disabled={!sample.isCustom}
          onClick={sample.reset}
        >
          <RotateCcw size={13} aria-hidden="true" />
        </IconButton>
      </div>

      <SamplePreview
        text={sample.text}
        cues={cues}
        lineCount={maxLinesPerSubtitle}
        onSave={sample.save}
      />

      <Divider />

      <div className="flex flex-col gap-6 px-5 pb-5 pt-5">
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-4">
          <div className="flex flex-col gap-2.5">
            <Label>{t("actionBar.format.lineCountTitle")}</Label>
            <Segmented
              aria-label={t("actionBar.format.lineCountTitle")}
              value={String(maxLinesPerSubtitle)}
              onValueChange={(value) => updateSetting("maxLinesPerSubtitle", Number(value))}
              options={lineCounts.map((count) => ({
                value: String(count),
                label: String(count),
                "aria-label": t("actionBar.format.linesShort", { count }),
              }))}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-2.5">
            <Label>{t("actionBar.format.textCaseTitle")}</Label>
            <Segmented<TextCase>
              aria-label={t("actionBar.format.textCaseTitle")}
              value={textCase}
              onValueChange={(value) => updateSetting("textCase", value)}
              options={[
                { value: "none", label: "Aa", "aria-label": t("actionBar.format.textCase.normal") },
                { value: "uppercase", label: "AA", "aria-label": t("actionBar.format.textCase.uppercase") },
                { value: "lowercase", label: "aa", "aria-label": t("actionBar.format.textCase.lowercase") },
                { value: "titlecase", label: "Aa Aa", "aria-label": t("actionBar.format.textCase.titleCase") },
              ]}
            />
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-3">
            <Label>{t("actionBar.format.textDensityTitle")}</Label>
            <Label strong className="truncate">
              {densityValue(textDensity)}
            </Label>
          </div>
          <div className="flex items-center gap-3">
            {isCustomDensity ? (
              <div className="flex min-h-7 flex-1 items-center gap-2">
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
                  className="h-8 w-16 rounded-full bg-background px-3 text-[13px]"
                />
                <Segmented<"chars" | "words">
                  size="sm"
                  aria-label={t("actionBar.format.textDensityTitle")}
                  value={customDensityUnit}
                  onValueChange={(value) => updateSetting("customDensityUnit", value)}
                  options={[
                    { value: "chars", label: t("actionBar.density.characters") },
                    { value: "words", label: t("actionBar.density.words") },
                  ]}
                />
              </div>
            ) : (
              <TickSlider
                aria-label={t("actionBar.format.textDensityTitle")}
                value={densityIndex}
                onValueChange={(index) => updateSetting("textDensity", DENSITY_STOPS[index])}
                min={0}
                max={DENSITY_STOPS.length - 1}
                ticks={DENSITY_TICKS}
                marks={[0, 1, 2, 3]}
                format={(index) => densityValue(DENSITY_STOPS[index])}
                className="flex-1"
              />
            )}
            <IconButton
              label={t("actionBar.format.textDensity.custom")}
              size="sm"
              variant={isCustomDensity ? "ink" : "default"}
              aria-pressed={isCustomDensity}
              onClick={() => updateSetting("textDensity", isCustomDensity ? "standard" : "custom")}
            >
              <SlidersHorizontal size={13} aria-hidden="true" />
            </IconButton>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Chip
            pressed={removePunctuation}
            onPressedChange={(pressed) => updateSetting("removePunctuation", pressed)}
          >
            {t("actionBar.format.removePunctuationTitle")}
          </Chip>
          <span className="inline-flex items-center gap-1">
            <Chip pressed={enableCensor} onPressedChange={(pressed) => updateSetting("enableCensor", pressed)}>
              {enableCensor
                ? `${t("actionBar.censor.title")} · ${censorWordCount}`
                : t("actionBar.censor.title")}
            </Chip>
            <IconButton
              label={`${t("common.edit")}: ${t("actionBar.censor.title")}`}
              size="sm"
              variant="bare"
              aria-expanded={censorOpen}
              onClick={() => toggleRow(CENSOR_ROW)}
            >
              <Pencil size={13} aria-hidden="true" />
            </IconButton>
          </span>
        </div>

        {censorOpen && (
          <div className="flex flex-col gap-3 rounded-[14px] bg-muted p-3">
            <CensorEditor />
            <PillButton variant="link" size="sm" className="self-end" onClick={() => toggleRow(CENSOR_ROW)}>
              {t("common.done")}
            </PillButton>
          </div>
        )}
      </div>
    </Slab>
  );
}

/**
 * The first formatted cue, large and centred. Clicking it swaps in the raw
 * sample text to edit; leaving the field saves it for this language.
 */
function SamplePreview({
  text,
  cues,
  lineCount,
  onSave,
}: {
  text: string;
  cues: Subtitle[] | null;
  lineCount: number;
  onSave: (text: string) => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(text);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    if (editing) {
      const el = textareaRef.current;
      el?.focus();
      // Typing replaces the sample, which is what someone trying their own words wants.
      el?.select();
    }
  }, [editing]);

  const first = cues?.[0];
  const lines = first ? first.text.split("\n") : [text];
  const more = cues ? cues.length - 1 : 0;
  const fontSize = lineCount > 2 || lines.length > 2 ? 17 : 21;

  const finish = () => {
    setEditing(false);
    if (draft !== text) onSave(draft);
  };

  return (
    <div className="flex min-h-[140px] flex-col items-center justify-center gap-2.5 px-5 pb-3 pt-1">
      {editing ? (
        <textarea
          ref={textareaRef}
          value={draft}
          rows={3}
          aria-label={t("format.sample.edit")}
          placeholder={t("format.sample.placeholder")}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setDraft(text);
              setEditing(false);
            }
          }}
          className="w-full resize-none bg-transparent text-center text-[17px] font-medium leading-snug outline-none placeholder:text-muted-foreground"
        />
      ) : (
        <button
          type="button"
          aria-label={t("format.sample.edit")}
          onClick={() => {
            setDraft(text);
            setEditing(true);
          }}
          className="max-w-full rounded-[14px] px-3 py-1 text-center font-medium leading-tight tracking-tight transition-colors hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))]"
          style={{ fontSize }}
        >
          {lines.map((line, i) => (
            <span key={i} className="block">
              {line}
            </span>
          ))}
        </button>
      )}
      <span className="k-label">
        {editing
          ? t("format.sample.editingHint")
          : more > 0
            ? t("format.sample.more", { count: more })
            : t("format.sample.hint")}
      </span>
    </div>
  );
}
