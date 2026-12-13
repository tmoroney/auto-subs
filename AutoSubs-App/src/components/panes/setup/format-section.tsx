import * as React from "react";
import { CaseSensitive, EyeOff, Pencil, Quote, RotateCcw, Timer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { Divider, IconButton, PillButton, Segmented, Select, Slab, Stepper, Switch, Textarea } from "@/components/kit";
import { getCaptionStyles, getDensityCharLimits, reformatSubtitles } from "@/api/formatting-api";
import { getActiveCensorWords } from "@/censor/merge";
import { toFormattingOptions } from "@/lib/format-options";
import {
  CAPTION_STYLE_IDS,
  CAPTION_STYLE_REFERENCES,
  styleTiming,
  type CaptionStyleId,
  type CaptionStyles,
} from "@/lib/format-presets";
import { buildSampleTranscript } from "@/lib/sample-transcript";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settings-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { useOptionalSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import type { Settings, Subtitle } from "@/types";
import { CensorEditor } from "@/components/panes/setup/censor-editor";
import { TimingEditor } from "@/components/panes/setup/timing-editor";
import { ExpandableRow, SettingRow } from "@/components/panes/setup/setting-rows";

type DensityLimits = { less: number; standard: number; more: number };
type SelectableTextCase = Exclude<Settings["textCase"], "titlecase">;

// Latin-profile fallback shown until the backend resolves real values.
const DEFAULT_LIMITS: DensityLimits = { less: 27, standard: 38, more: 49 };
const LINE_COUNTS = [1, 2];
// The preview pages through at most this many of the sample's subtitles.
const MAX_DOTS = 8;
// The smallest the preview shrinks a long line, as a share of its normal size.
const MIN_FIT = 0.5;
// Formats stored before caption styles may use these presets; they show as a fixed length.
const PRESETS = ["less", "standard", "more"] as const;
type Preset = (typeof PRESETS)[number];
// Low enough for the Japanese and Chinese Shorts & Reels style's 8 characters.
const MIN_CHARS = 4;
const MAX_CHARS = 60;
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
const TIMING_ROW = "timing";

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

// Enough of a transcript's text for the formatter to tell its script.
const SCRIPT_SAMPLE_CHARS = 1000;

// An open transcript uses its own language or text; otherwise the output language,
// which on Auto is only a guess from the interface language until speech is heard.
function useStyleSource(outputLanguage: string): { lang: string | undefined; text?: string; guessed: boolean } {
  const document = useOptionalSubtitleDocument();
  const isReviewing = useWorkspaceStore((s) => s.rightView === "document");
  const spokenAuto = useSettingsStore((s) => s.language === "auto" && !s.translate);
  const open = Boolean(document && isReviewing && document.currentSubtitleDocumentFilename);
  const subtitles = document?.subtitles;
  const text = React.useMemo(() => {
    if (!open || !subtitles) return undefined;
    let sample = "";
    for (const subtitle of subtitles) {
      if (sample.length >= SCRIPT_SAMPLE_CHARS) break;
      sample += `${subtitle.text} `;
    }
    return sample;
  }, [open, subtitles]);

  if (open) return { lang: document?.subtitleLanguage, text, guessed: false };
  return { lang: outputLanguage, guessed: spokenAuto };
}

// What each caption style means for the language or transcript, from the formatter.
function useCaptionStyles(lang: string | undefined, text: string | undefined): CaptionStyles | null {
  // Values for an older language or transcript are dropped, so an edit can't copy them while the new ones load.
  const [resolved, setResolved] = React.useState<{ lang?: string; text?: string; styles: CaptionStyles } | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    getCaptionStyles(lang, text)
      .then((styles) => {
        if (!cancelled) setResolved({ lang, text, styles });
      })
      .catch(() => {
        // Keep the previous values on error; without Tauri there are none.
      });
    return () => {
      cancelled = true;
    };
  }, [lang, text]);

  return resolved && resolved.lang === lang && resolved.text === text ? resolved.styles : null;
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
      readingSpeed: s.readingSpeed,
      minCueDuration: s.minCueDuration,
      maxCueDuration: s.maxCueDuration,
      minCueGap: s.minCueGap,
      formatStyle: s.formatStyle,
      customTiming: s.customTiming,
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
  const styleSource = useStyleSource(outputLanguage);
  const styles = useCaptionStyles(styleSource.lang, styleSource.text);
  const sample = useSampleText(outputLanguage);
  const cues = useFormattedSample(sample.text, outputLanguage);
  return { outputLanguage, limits, styles, stylesGuessed: styleSource.guessed, sample, cues };
}

/**
 * How the subtitles read, edited on a preview of them: a sample caption on
 * top, run through the real formatter, and every format control underneath.
 */
export function FormatSection({ outputLanguage, limits, styles, stylesGuessed, sample, cues }: ReturnType<typeof useFormatPreview>) {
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
    readingSpeed,
    formatStyle,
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
      readingSpeed: s.readingSpeed,
      formatStyle: s.formatStyle,
    })),
  );
  const applyFormatStyle = useSettingsStore((s) => s.applyFormatStyle);
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const customTiming = useSettingsStore((s) => s.customTiming);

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

  // The style sets the line length for the language, unless the user sets a
  // maximum: one number of characters or words a line, in every language.
  // One word a line is "single". Formats from before styles have no style, so
  // their length is always their own.
  const style = formatStyle === "custom" ? null : formatStyle;
  const styleValues = style && styles ? styles[style] : null;
  const hasLimit = !style || textDensity !== "auto";
  const preset = (PRESETS as readonly string[]).includes(textDensity) ? (textDensity as Preset) : null;
  const customUnit: LengthUnit = textDensity === "single" || (!preset && customDensityUnit === "words") ? "words" : "chars";
  const customValue =
    textDensity === "single"
      ? 1
      : preset
        ? limits[preset]
        : customUnit === "words"
          ? clampWords(customMaxWordsPerLine)
          : clampChars(customMaxCharsPerLine);
  // Without a maximum the row shows the style's length for the language.
  const autoLength = stylesGuessed
    ? t("format.style.adapts")
    : styleValues
      ? styleValues.customDensityUnit === "words"
        ? t("actionBar.density.wordsShort", { count: styleValues.amount })
        : t("actionBar.density.charsShort", { count: styleValues.amount })
      : t("actionBar.common.auto");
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
  // A maximum starts from the style's length, so the first step is a small change.
  const setLimit = () => {
    const unit = styleValues?.customDensityUnit ?? customUnit;
    commitCustomLength(unit, styleValues?.amount ?? savedAmount(unit));
  };
  // Changing a style's settings by hand makes the format Custom, the dropdown's placeholder.
  const captionStyle = formatStyle === "custom" ? null : formatStyle;
  // A style picked while its values load gets its line count once they arrive, unless the user set one since.
  const pendingStyle = React.useRef<{ id: CaptionStyleId; lines: number } | null>(null);
  const applyCaptionStyle = (id: CaptionStyleId | null) => {
    if (!id) return;
    applyFormatStyle(id, styles?.[id]);
    pendingStyle.current = styles ? null : { id, lines: maxLinesPerSubtitle };
  };
  React.useEffect(() => {
    const pending = pendingStyle.current;
    if (!pending || !styles) return;
    pendingStyle.current = null;
    if (formatStyle === pending.id && maxLinesPerSubtitle === pending.lines) {
      updateSetting("maxLinesPerSubtitle", styles[pending.id].maxLinesPerSubtitle);
    }
  }, [styles, formatStyle, maxLinesPerSubtitle, updateSetting]);
  const styleDescription = (id: CaptionStyleId) => {
    const reference = CAPTION_STYLE_REFERENCES[id] && t("format.style.reference", { name: CAPTION_STYLE_REFERENCES[id] });
    // Until the formatter says what the style means here, describe it by its source alone.
    if (!styles) return reference ?? "";
    const { maxLinesPerSubtitle: lines, customDensityUnit: unit, amount } = styles[id];
    // On Auto the length depends on the language spoken, so it isn't shown.
    const length = stylesGuessed
      ? null
      : unit === "words"
        ? t("actionBar.density.wordsShort", { count: amount })
        : t("actionBar.density.charsShort", { count: amount });
    return [
      reference,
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
        footer={
          // Line count and length change the caption's shape, so they sit right under it.
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 pb-3">
            <Segmented
              aria-label={t("actionBar.format.lineCountTitle")}
              size="sm"
              value={String(maxLinesPerSubtitle)}
              onValueChange={(value) => updateSetting("maxLinesPerSubtitle", Number(value))}
              options={lineCounts.map((count) => ({
                value: String(count),
                label: t("actionBar.format.linesShort", { count }),
              }))}
            />
            <div className="flex items-center gap-1.5">
              {hasLimit ? (
                <>
                  <Stepper
                    size="sm"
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
                  {style && (
                    <IconButton
                      label={t("format.lineLimit.clear")}
                      variant="bare"
                      size="sm"
                      onClick={() => updateSetting("textDensity", "auto")}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                    </IconButton>
                  )}
                </>
              ) : (
                // Names what it controls; clicking sets a maximum, starting from the style's length.
                // Sits on the same muted track as the line count tabs, so the toolbar reads as one set.
                <PillButton
                  variant="ghost"
                  title={autoLength}
                  onClick={setLimit}
                  className="gap-1.5 bg-muted font-normal hover:bg-accent"
                >
                  <span className="text-muted-foreground">{t("format.lineLimit.label")}</span>
                  {t("actionBar.common.auto")}
                </PillButton>
              )}
            </div>
          </div>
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
        <div className="k-rows -mx-4 -my-3">
          <SettingRow label={textCaseTitle} icon={<CaseSensitive size={16} />}>
            {legacyCaseLabel && <span className="k-row-value" data-muted="">{legacyCaseLabel}</span>}
            <Segmented<SelectableTextCase>
              aria-label={legacyCaseLabel ? `${textCaseTitle}: ${legacyCaseLabel}` : textCaseTitle}
              size="sm"
              value={textCase === "titlecase" ? null : textCase}
              onValueChange={(value) => updateSetting("textCase", value)}
              options={[
                { value: "none", label: "Aa", "aria-label": t("actionBar.format.textCase.normal") },
                { value: "uppercase", label: "AA", "aria-label": t("actionBar.format.textCase.uppercase") },
                { value: "lowercase", label: "aa", "aria-label": t("actionBar.format.textCase.lowercase") },
              ]}
            />
          </SettingRow>
          <SettingRow label={t("actionBar.format.removePunctuationTitle")} icon={<Quote size={16} />}>
            <Switch
              checked={removePunctuation}
              aria-label={t("actionBar.format.removePunctuationTitle")}
              onCheckedChange={(checked: boolean) => updateSetting("removePunctuation", checked)}
            />
          </SettingRow>
          <ExpandableRow
            id={CENSOR_ROW}
            label={t("actionBar.censor.title")}
            icon={<EyeOff size={16} />}
            // The switch already says when it's off.
            summary={enableCensor ? t("actionBar.density.wordsShort", { count: censorWordCount }) : undefined}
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
          <ExpandableRow
            id={TIMING_ROW}
            label={t("actionBar.timing.title")}
            icon={<Timer size={16} />}
            // The style sets the timing for the language until the user edits it.
            summary={
              style && !customTiming
                ? t("actionBar.common.auto")
                : readingSpeed > 0
                  ? `${readingSpeed} ${t("actionBar.timing.cpsUnit")}`
                  : t("format.style.custom")
            }
          >
            <TimingEditor styleTiming={styleValues ? styleTiming(styleValues) : null} />
          </ExpandableRow>
        </div>
      </div>
    </Slab>
  );
}

function SamplePreview({
  title,
  footer,
  text,
  cues,
  lineCount,
  isCustom,
  onSave,
  onReset,
}: {
  /** Fills the top left of the preview; the caption style dropdown. */
  title: React.ReactNode;
  // Controls under the caption, along the bottom of the preview.
  footer?: React.ReactNode;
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

  // Which subtitle the preview shows; the dots below switch it.
  const [page, setPage] = React.useState(0);
  const count = Math.min(cues?.length ?? 0, MAX_DOTS);
  const shown = cues?.[Math.min(page, Math.max(count - 1, 0))];
  // A new sample or layout starts again from its first subtitle.
  React.useEffect(() => setPage(0), [cues]);
  const lines = shown ? shown.text.split("\n") : [text];
  const more = cues ? cues.length - 1 : 0;
  const fontSize = lineCount > 2 || lines.length > 2 ? 17 : 21;
  // A formatted subtitle keeps its own line breaks: long lines shrink to fit
  // rather than wrap, so the preview never shows more lines than it will have.
  const fitted = !!shown;
  const captionRef = React.useRef<HTMLParagraphElement>(null);
  const [fit, setFit] = React.useState(1);
  const caption = lines.join("\n");
  React.useLayoutEffect(() => {
    const el = captionRef.current;
    const box = el?.parentElement;
    if (!el || !box || !fitted) return setFit(1);
    const measure = () => {
      el.style.fontSize = `${fontSize}px`;
      const need = el.scrollWidth;
      const room = box.clientWidth;
      const next = need > room ? Math.max(room / need, MIN_FIT) : 1;
      // Put the size back now: React skips the render when the fit is unchanged.
      el.style.fontSize = `${fontSize * next}px`;
      setFit(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [caption, fontSize, fitted]);

  // Tabbing between the text box, Restore and Save keeps editing open.
  const actionsRef = React.useRef<HTMLDivElement>(null);
  const leavingEditor = (next: EventTarget | null) =>
    !(next instanceof Node && (actionsRef.current?.contains(next) || textareaRef.current?.contains(next)));

  // Set once editing ends, so the textarea's blur as it goes away doesn't save again.
  const closed = React.useRef(false);
  const finish = (save: boolean) => {
    if (closed.current) return;
    closed.current = true;
    returnFocus.current = true;
    setEditing(false);
    if (save && draft !== text) onSave(draft);
  };

  return (
    <>
      <div className="flex items-center justify-between gap-3 pl-4 pr-3 pt-3">
        {title}
        {/* Restore only shows while editing, beside Save, so it isn't mistaken for the line length's reset. */}
        {editing ? (
          // Keep focus in the text box, so pressing these isn't taken as clicking outside to save.
          <div
            ref={actionsRef}
            className="flex items-center gap-1.5"
            onPointerDown={(e) => e.preventDefault()}
            onBlur={(e) => {
              if (!leavingEditor(e.relatedTarget)) return;
              finish(true);
            }}
          >
            <IconButton
              label={t("format.sample.restore")}
              size="sm"
              disabled={!isCustom}
              onClick={() => {
                finish(false);
                onReset();
              }}
            >
              <RotateCcw size={13} aria-hidden="true" />
            </IconButton>
            <PillButton size="sm" variant="action" onClick={() => finish(true)}>
              {t("format.sample.save")}
            </PillButton>
          </div>
        ) : (
          <IconButton
            ref={editButtonRef}
            label={t("format.sample.edit")}
            size="sm"
            onClick={() => {
              setDraft(text);
              closed.current = false;
              setEditing(true);
            }}
          >
            <Pencil size={13} aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {/* The caption alone is centred; the dots hang just under it without moving it. */}
      <div className="flex min-h-[140px] flex-col items-center justify-center px-4 py-6">
        <div className="relative flex w-full justify-center">
          {editing ? (
            <Textarea
              ref={textareaRef}
              value={draft}
              rows={2}
              dir="auto"
              aria-label={t("format.sample.edit")}
              placeholder={t("format.sample.placeholder")}
              onValueChange={setDraft}
              // Clicking outside saves, like Save.
              onBlur={(e) => {
                if (leavingEditor(e.relatedTarget)) finish(true);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key !== "Escape" && (e.key !== "Enter" || e.shiftKey)) return;
                e.preventDefault();
                e.stopPropagation();
                finish(e.key === "Enter");
              }}
              className="h-[72px] max-w-xl !resize-none !text-[16px] leading-snug"
            />
          ) : (
            <p
              dir="auto"
              ref={captionRef}
              className={cn(
                "max-w-full text-center font-medium leading-tight tracking-tight",
                fitted ? "overflow-hidden whitespace-pre" : "whitespace-pre-line break-words",
              )}
              style={{ fontSize: fontSize * fit }}
            >
              {lines.join("\n")}
            </p>
          )}
          <div className="absolute inset-x-0 top-full mt-2 flex h-4 items-center justify-center">
            {!editing && more > 0 && (
                // One dot per subtitle; the bright one is shown, and clicking another shows it.
                <div role="group" aria-label={t("format.sample.more", { count: more })} className="flex justify-center">
                  {Array.from({ length: count }, (_, i) => (
                    <button
                      key={i}
                      type="button"
                      aria-label={t("format.sample.page", { n: i + 1, count: cues?.length ?? 0 })}
                      aria-current={i === page ? "true" : undefined}
                      onClick={() => setPage(i)}
                      className="group grid size-4 cursor-pointer place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span
                        className={cn(
                          "size-1.5 rounded-full transition-colors",
                          i === page ? "bg-foreground/70" : "bg-muted-foreground/30 group-hover:bg-muted-foreground/60",
                        )}
                      />
                    </button>
                  ))}
                </div>
            )}
          </div>
        </div>
      </div>
      {footer}
    </>
  );
}
