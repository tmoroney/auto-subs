import * as React from "react";
import { Pencil, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { Chip, Divider, IconButton, Label, Segmented, Slab, Textarea, TickField } from "@/components/kit";
import { getDensityCharLimits, reformatSubtitles } from "@/api/formatting-api";
import { getActiveCensorWords } from "@/censor/merge";
import { toFormattingOptions } from "@/lib/format-options";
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
/** Density slider range in characters per line; its lowest value means one word per line. */
const SINGLE_WORD = 8;
const MAX_CHARS = 60;
const clampChars = (chars: number) => Math.min(MAX_CHARS, Math.max(SINGLE_WORD + 1, Math.round(chars)));
/**
 * Minimum gap between preview runs. A change after a quiet spell formats at
 * once; a burst (such as dragging the density slider) is coalesced into one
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

  // Density is one slider in characters per line. The far left is a single
  // word; landing on a preset's length picks the preset; anywhere else is a
  // custom length.
  const presetAt = (chars: number) => PRESETS.find((p) => Math.abs(limits[p] - chars) <= 1);
  const storedChars =
    textDensity === "single"
      ? SINGLE_WORD
      : textDensity === "custom"
        ? customDensityUnit === "words"
          ? clampChars(customMaxWordsPerLine * 6)
          : clampChars(customMaxCharsPerLine)
        : limits[textDensity];
  const densityLabel = (chars: number) => {
    if (chars <= SINGLE_WORD) return t("actionBar.format.textDensity.single");
    if (chars === storedChars && textDensity === "custom" && customDensityUnit === "words")
      return t("actionBar.density.wordsShort", { count: customMaxWordsPerLine });
    const preset = presetAt(chars);
    const count = t("actionBar.density.charsShort", { count: preset ? limits[preset] : chars });
    return preset ? `${t(`actionBar.format.textDensity.${preset}`)} · ${count}` : count;
  };
  const commitDensity = (chars: number) => {
    if (chars <= SINGLE_WORD) return updateSetting("textDensity", "single");
    const preset = presetAt(chars);
    if (preset) return updateSetting("textDensity", preset);
    updateSetting("customDensityUnit", "chars");
    updateSetting("customMaxCharsPerLine", chars);
    updateSetting("textDensity", "custom");
  };

  return (
    <Slab id={FORMAT_SECTION_ID} data-region="setup-format" className="flex shrink-0 scroll-mt-3 flex-col overflow-hidden">
      <SamplePreview
        key={outputLanguage}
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

        <TickField
          label={t("actionBar.format.textDensityTitle")}
          aria-label={t("actionBar.format.textDensityTitle")}
          value={storedChars}
          onValueCommit={commitDensity}
          min={SINGLE_WORD}
          max={MAX_CHARS}
          marks={PRESETS.map((p) => limits[p])}
          valueText={densityLabel}
          startLabel={t("actionBar.format.textDensity.fewerWords")}
          endLabel={t("actionBar.format.textDensity.moreWords")}
        />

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
  text,
  cues,
  lineCount,
  isCustom,
  onSave,
  onReset,
}: {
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
        <Label dot="signal" className="ml-1">{t("format.sample.label")}</Label>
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
      <div className="flex min-h-[140px] flex-col items-center justify-center gap-1 px-4 pb-3 pt-1">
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
        <span id={hintId} className="k-label min-h-4 text-center">
          {editing ? t("format.sample.editingHint") : more > 0 ? t("format.sample.more", { count: more }) : null}
        </span>
      </div>
    </>
  );
}
