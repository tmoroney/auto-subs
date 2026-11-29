import * as React from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { reformatSubtitles } from "@/api/formatting-api";
import { getActiveCensorWords } from "@/censor/merge";
import { SAMPLE_TRANSCRIPT } from "@/lib/sample-transcript";
import { useSettingsStore } from "@/stores/settings-store";
import type { Subtitle } from "@/types";

/** Cues shown; the rest are counted so a split into many short cues still reads. */
const VISIBLE_CUES = 3;
/** Wait for the user to stop clicking through options before formatting. */
const DEBOUNCE_MS = 150;

/**
 * Sample subtitles formatted exactly as a real transcript would be: the same
 * formatter, with the current settings. It previews the text (line breaks,
 * cue splits, case, punctuation, censoring), not the caption's visual style.
 */
export function SamplePreview() {
  const { t } = useTranslation();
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
      const custom = settings.textDensity === "custom";
      reformatSubtitles(SAMPLE_TRANSCRIPT, {
        // The sample is English, so format it with the English profile.
        language: "en",
        maxLines: settings.maxLinesPerSubtitle,
        textDensity: settings.textDensity,
        customMaxCharsPerLine:
          custom && settings.customDensityUnit !== "words" ? settings.customMaxCharsPerLine : undefined,
        customMaxWordsPerLine:
          custom && settings.customDensityUnit === "words" ? settings.customMaxWordsPerLine : undefined,
        textCase: settings.textCase,
        removePunctuation: settings.removePunctuation,
        censoredWords: settings.enableCensor ? getActiveCensorWords(settings) : [],
        censorStyle: settings.censorStyle,
      })
        .then((result) => {
          if (!cancelled) setCues(result);
        })
        .catch((error) => {
          // A preview is not worth an error dialog; keep the last good one.
          console.error("Sample preview failed:", error);
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [settings]);

  const visible = cues?.slice(0, VISIBLE_CUES) ?? [];
  const hiddenCount = cues ? Math.max(0, cues.length - VISIBLE_CUES) : 0;

  return (
    <section aria-label={t("workspace.sampleText")} className="flex flex-col gap-1.5">
      <h3 className="px-1 text-xs font-medium text-muted-foreground">
        {t("workspace.sampleText")}
      </h3>
      <div className="flex min-h-[7.5rem] flex-col gap-1.5 rounded-2xl border bg-muted/30 p-2">
        {visible.map((cue) => (
          <div
            key={cue.id}
            className="rounded-lg bg-background px-3 py-1.5 text-center text-sm leading-snug shadow-sm"
          >
            {cue.text.split("\n").map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </div>
        ))}
        {hiddenCount > 0 && (
          <p className="text-center text-xs text-muted-foreground">
            {t("workspace.moreCues", { count: hiddenCount })}
          </p>
        )}
      </div>
    </section>
  );
}
