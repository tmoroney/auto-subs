import * as React from "react";
import { Pencil, RotateCcw, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { Chip, Divider, IconButton, Label, Segmented, Select, Slab, Stepper, Textarea } from "@/components/kit";
import { getDensityCharLimits, reformatSubtitles } from "@/api/formatting-api";
import { getActiveCensorWords } from "@/censor/merge";
import { toFormattingOptions } from "@/lib/format-options";
import {
  CAPTION_STYLE_IDS,
  captionStyleSettings,
  captionStyleSpec,
  matchCaptionStyle,
  type CaptionStyleId,
} from "@/lib/format-presets";
import { buildSampleTranscript } from "@/lib/sample-transcript";
import { useSettingsStore } from "@/stores/settings-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import type { Settings, Subtitle } from "@/types";
import { CensorEditor } from "@/components/panes/setup/censor-editor";
import { ExpandedSettingPanel } from "@/components/panes/setup/setting-rows";

type DensityLimits = { less: number; standard: number; more: number };
type SelectableTextCase = Exclude<Settings["textCase"], "titlecase">;

// Latin-profile fallback shown until the backend resolves real values.
const DEFAULT_LIMITS: DensityLimits = { less: 27, standard: 38, more: 49 };
const LINE_COUNTS = [1, 2];
const PRESETS = ["less", "standard", "more"] as const;
type Preset = (typeof PRESETS)[number];
type LengthChoice = Preset | "custom";
/** Line length range in characters per line; its lowest value means one word per line. */
const SINGLE_WORD = 8;
const MAX_CHARS = 60;
const MIN_CHARS = SINGLE_WORD + 1;
const MAX_WORDS = 12;
const clampChars = (chars: number) => Math.min(MAX_CHARS, Math.max(MIN_CHARS, Math.round(chars)));
const clampWords = (words: number) => Math.min(MAX_WORDS, Math.max(1, Math.round(words)));
type LengthUnit = "chars" | "words";
/**
 * Minimum gap between preview runs. A change after a quiet spell formats at
 * once; a burst (such as holding the line length stepper) is coalesced into one
 * run at the end of the gap.
 */
const PREVIEW_INTERVAL_MS = 50;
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
 * Use the output language's sample when available, regardless of the UI locale.
 * A user can enter a sample for any language, including ones without a translation.
 */
function useSampleText(outputLanguage: string) {
  const { t } = useTranslation();
  const saved = useSettingsStore((s) => s.sampleTexts[outputLanguage]);
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const fallback = t("format.sample.default", { lng: outputLanguage });

  const save = React.useCallback(
    (text: string) => {
      const { sampleTexts } = useSettingsStore.getState();
      const next = { ...sampleTexts };
      const trimmed = text.trim();
      if (trimmed && trimmed !== fallback) next[outputLanguage] = trimmed;
      else delete next[outputLanguage];
      updateSetting("sampleTexts", next);
    },
    [fallback, outputLanguage, updateSetting],
  );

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
  const lastRunRef = React.useRef(0);

  React.useEffect(() => {
    let cancelled = false;
    const run = () => {
      lastRunRef.current = performance.now();
      reformatSubtitles(buildSampleTranscript(text), toFormattingOptions(settings, { language: outputLanguage }))
        .then((result) => {
          if (!cancelled) setCues(result);
        })
        .catch((error) => {
          // A preview is not worth an error dialog; keep the last good one.
          console.error("Caption preview failed:", error);
        });
    };
    // Leading edge: run now unless a run started within the interval. A change
    // inside the interval waits for its end, and newer changes replace it.
    const wait = Math.max(0, lastRunRef.current + PREVIEW_INTERVAL_MS - performance.now());
    let timer: number | undefined;
    if (wait > 0) timer = window.setTimeout(run, wait);
    else run();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, settings, outputLanguage]);

  return cues;
}

// The setup pane owns the async preview data so changing pages doesn't reload it.
export function useFormatPreview() {
  const outputLanguage = useOutputLanguage();
  const limits = useDensityLimits(outputLanguage);
  const sample = useSampleText(outputLanguage);
  const cues = useFormattedSample(sample.text, outputLanguage);
  return { outputLanguage, limits, sample, cues };
}

/**
 * How the subtitles read, edited on a preview of them: a sample caption on
 * top, run through the real formatter, and every format control underneath.
 */
export function FormatSection({ outputLanguage, limits, sample, cues }: ReturnType<typeof useFormatPreview>) {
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
  const censorOpen = useWorkspaceStore((s) => s.expandedRow === CENSOR_ROW);
  const toggleRow = useWorkspaceStore((s) => s.toggleRow);

  // Keep an unusual saved line count selectable rather than silently changing it.
  const lineCounts = LINE_COUNTS.includes(maxLinesPerSubtitle)
    ? LINE_COUNTS
    : [...LINE_COUNTS, maxLinesPerSubtitle].sort((a, b) => a - b);
  const textCaseTitle = t("actionBar.format.textCaseTitle");
  const legacyCaseLabel = textCase === "titlecase" ? t("actionBar.format.textCase.titleCase") : null;

  const censorWordCount = React.useMemo(
    () => getActiveCensorWords({ enableCensor, censoredWords, activeCensorLists }).length,
    [enableCensor, censoredWords, activeCensorLists],
  );

  // Line length is three presets or Custom. Custom counts characters or
  // words per line; one word per line is the "single" setting.
  const storedChars =
    textDensity === "single"
      ? SINGLE_WORD
      : textDensity === "custom"
        ? customDensityUnit === "words"
          ? clampChars(customMaxWordsPerLine * 6)
          : clampChars(customMaxCharsPerLine)
        : limits[textDensity];
  const lengthChoice: LengthChoice = (PRESETS as readonly string[]).includes(textDensity)
    ? (textDensity as Preset)
    : "custom";
  const customUnit: LengthUnit = textDensity === "single" || customDensityUnit === "words" ? "words" : "chars";
  const customValue =
    textDensity === "single" ? 1 : customUnit === "words" ? clampWords(customMaxWordsPerLine) : clampChars(customMaxCharsPerLine);
  const commitCustomLength = (unit: LengthUnit, amount: number) => {
    updateSetting("customDensityUnit", unit);
    if (unit === "words") {
      const words = clampWords(amount);
      if (words === 1) return updateSetting("textDensity", "single");
      updateSetting("customMaxWordsPerLine", words);
    } else {
      updateSetting("customMaxCharsPerLine", clampChars(amount));
    }
    updateSetting("textDensity", "custom");
  };
  // Each unit keeps its own last value, so switching back and forth loses nothing.
  const savedAmount = (unit: LengthUnit) => (unit === "words" ? customMaxWordsPerLine : customMaxCharsPerLine);
  const chooseLength = (choice: LengthChoice) => {
    if (choice !== "custom") return updateSetting("textDensity", choice);
    if (textDensity === "custom" || textDensity === "single") return;
    commitCustomLength(customDensityUnit, savedAmount(customDensityUnit));
  };
  const lengthTitle = t("actionBar.format.textDensityTitle");

  // The caption style the layout settings match, if any. Changing any of them
  // by hand drops back to Custom, which is the dropdown's placeholder.
  const captionStyle = matchCaptionStyle({
    maxLinesPerSubtitle,
    textDensity,
    customDensityUnit,
    customMaxCharsPerLine,
    customMaxWordsPerLine,
  });
  const applyCaptionStyle = (id: CaptionStyleId | null) => {
    if (!id) return;
    for (const [key, value] of Object.entries(captionStyleSettings(id))) {
      updateSetting(key as keyof Settings, value as never);
    }
  };
  const styleDescription = (id: CaptionStyleId) => {
    const { lines, unit, amount, reference } = captionStyleSpec(id);
    const length =
      unit === "words"
        ? t("actionBar.density.wordsShort", { count: amount })
        : t("actionBar.density.charsShort", { count: amount });
    return [
      reference && t("format.style.reference", { name: reference }),
      t("actionBar.format.linesShort", { count: lines }),
      length,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  return (
    <Slab id={FORMAT_SECTION_ID} data-region="setup-format" className="flex shrink-0 scroll-mt-3 flex-col overflow-hidden">
      <SamplePreview
        key={outputLanguage}
        title={
          <Select<CaptionStyleId>
            aria-label={t("format.style.label")}
            size="sm"
            value={captionStyle}
            onValueChange={applyCaptionStyle}
            placeholder={t("format.style.custom")}
            options={CAPTION_STYLE_IDS.map((id) => ({
              value: id,
              label: t(`format.style.${id}`),
              description: styleDescription(id),
            }))}
          />
        }
        text={sample.text}
        cues={cues}
        lineCount={maxLinesPerSubtitle}
        isCustom={sample.isCustom}
        onSave={sample.save}
        onReset={sample.reset}
      />

      <Divider />

      <div className="flex flex-col gap-6 px-4 pb-4 pt-4">
        <div className="grid grid-cols-2 gap-4">
          <div className="flex min-w-0 flex-col gap-2.5">
            <Label>{t("actionBar.format.lineCountTitle")}</Label>
            <Segmented
              aria-label={t("actionBar.format.lineCountTitle")}
              size="md"
              value={String(maxLinesPerSubtitle)}
              onValueChange={(value) => updateSetting("maxLinesPerSubtitle", Number(value))}
              options={lineCounts.map((count) => ({
                value: String(count),
                label: t("actionBar.format.linesShort", { count }),
              }))}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-2.5">
            <Label>{textCaseTitle}</Label>
            <Segmented<SelectableTextCase>
              aria-label={legacyCaseLabel ? `${textCaseTitle}: ${legacyCaseLabel}` : textCaseTitle}
              size="md"
              value={textCase === "titlecase" ? null : textCase}
              onValueChange={(value) => updateSetting("textCase", value)}
              className="[&>[data-slot=segmented-control-item]]:px-1.5"
              options={[
                { value: "none", label: "Aa", "aria-label": t("actionBar.format.textCase.normal") },
                { value: "uppercase", label: "AA", "aria-label": t("actionBar.format.textCase.uppercase") },
                { value: "lowercase", label: "aa", "aria-label": t("actionBar.format.textCase.lowercase") },
              ]}
            />
            {legacyCaseLabel && <Label>{legacyCaseLabel}</Label>}
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <div className="flex min-h-6 items-center justify-between gap-3">
            <Label>{lengthTitle}</Label>
            {lengthChoice === "custom" ? (
              <Stepper
                aria-label={t(customUnit === "words" ? "actionBar.density.words" : "actionBar.density.characters")}
                value={customValue}
                onValueCommit={(amount) => commitCustomLength(customUnit, amount)}
                min={customUnit === "words" ? 1 : MIN_CHARS}
                max={customUnit === "words" ? MAX_WORDS : MAX_CHARS}
                end={
                  <Select<LengthUnit>
                    aria-label={t("actionBar.density.unit")}
                    value={customUnit}
                    onValueChange={(unit) => {
                      if (unit && unit !== customUnit) commitCustomLength(unit, savedAmount(unit));
                    }}
                    options={[
                      { value: "chars", label: t("actionBar.density.charsUnit") },
                      { value: "words", label: t("actionBar.density.wordsUnit") },
                    ]}
                  />
                }
                decrementLabel={t("actionBar.format.textDensity.shorter")}
                incrementLabel={t("actionBar.format.textDensity.longer")}
              />
            ) : (
              <Label>{t("actionBar.density.charsShort", { count: storedChars })}</Label>
            )}
          </div>
          <Segmented<LengthChoice>
            aria-label={lengthTitle}
            size="md"
            value={lengthChoice}
            onValueChange={chooseLength}
            options={[
              ...PRESETS.map((preset) => ({ value: preset, label: t(`actionBar.format.textDensity.${preset}`) })),
              {
                value: "custom" as const,
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    <Settings2 size={12} aria-hidden="true" className="shrink-0" />
                    {t("actionBar.format.textDensity.custom")}
                  </span>
                ),
              },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Chip
            size="md"
            pressed={removePunctuation}
            onPressedChange={(pressed) => updateSetting("removePunctuation", pressed)}
          >
            {t("actionBar.format.removePunctuationTitle")}
          </Chip>
          <Chip
            size="md"
            pressed={enableCensor}
            onPressedChange={(pressed) => updateSetting("enableCensor", pressed)}
            onEdit={() => toggleRow(CENSOR_ROW)}
            editLabel={`${t("common.edit")}: ${t("actionBar.censor.title")}`}
            editIcon={<Pencil size={12} aria-hidden="true" />}
            editExpanded={censorOpen}
          >
            {enableCensor
              ? `${t("actionBar.censor.title")} · ${censorWordCount}`
              : t("actionBar.censor.title")}
          </Chip>
        </div>

        {censorOpen && (
          <ExpandedSettingPanel>
            <CensorEditor />
          </ExpandedSettingPanel>
        )}
      </div>
    </Slab>
  );
}

function SamplePreview({
  title,
  text,
  cues,
  lineCount,
  isCustom,
  onSave,
  onReset,
}: {
  /** Fills the top left of the preview; the caption style dropdown. */
  title: React.ReactNode;
  text: string;
  cues: Subtitle[] | null;
  lineCount: number;
  isCustom: boolean;
  onSave: (text: string) => void;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(text);
  const editButtonRef = React.useRef<HTMLButtonElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const returnFocus = React.useRef(false);
  const hintId = React.useId();

  React.useLayoutEffect(() => {
    if (editing) {
      const el = textareaRef.current;
      if (el) {
        el.focus({ preventScroll: true });
        el.setSelectionRange(el.value.length, el.value.length);
      }
    } else if (returnFocus.current) {
      returnFocus.current = false;
      editButtonRef.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  const first = cues?.[0];
  const lines = first ? first.text.split("\n") : [text];
  const more = cues ? cues.length - 1 : 0;
  const fontSize = lineCount > 2 || lines.length > 2 ? 17 : 21;

  const finish = (save: boolean) => {
    setEditing(false);
    if (save && draft !== text) onSave(draft);
  };

  return (
    <>
      <div className="flex items-center justify-between gap-3 pl-4 pr-3 pt-3">
        {title}
        <div className="flex items-center gap-1.5">
          <IconButton
            ref={editButtonRef}
            label={t("format.sample.edit")}
            size="sm"
            disabled={editing}
            onClick={() => {
              setDraft(text);
              setEditing(true);
            }}
          >
            <Pencil size={13} aria-hidden="true" />
          </IconButton>
          <IconButton
            label={t("format.sample.restore")}
            size="sm"
            disabled={!isCustom}
            onClick={onReset}
          >
            <RotateCcw size={13} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      <div className="relative flex min-h-[140px] flex-col items-center justify-center px-4 pb-10 pt-2">
        <div
          className="flex min-h-[72px] w-full items-center justify-center"
          onBlurCapture={editing ? () => finish(true) : undefined}
        >
          {editing ? (
            <Textarea
              ref={textareaRef}
              value={draft}
              rows={2}
              dir="auto"
              aria-label={t("format.sample.edit")}
              aria-describedby={hintId}
              placeholder={t("format.sample.placeholder")}
              onValueChange={setDraft}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key !== "Escape" && (e.key !== "Enter" || e.shiftKey)) return;
                e.preventDefault();
                e.stopPropagation();
                returnFocus.current = true;
                finish(e.key === "Enter");
              }}
              className="h-[72px] max-w-xl !resize-none !text-[16px] leading-snug"
            />
          ) : (
            <p
              dir="auto"
              className="max-w-full whitespace-pre-line break-words text-center font-medium leading-tight tracking-tight"
              style={{ fontSize }}
            >
              {lines.join("\n")}
            </p>
          )}
        </div>
        {/* Sits in the bottom padding, which is deeper than the top to balance
            the header above, so the caption stays put whether or not it has text. */}
        <span id={hintId} className="k-label absolute inset-x-4 bottom-4 justify-center text-center">
          {editing ? t("format.sample.editingHint") : more > 0 ? t("format.sample.more", { count: more }) : null}
        </span>
      </div>
    </>
  );
}
