import type { FormatStyleId, Settings } from "@/types";

/**
 * Caption styles: named bundles of layout and timing. A style sets how many
 * lines a subtitle has, how long each line is, how fast it may read, how long
 * it stays on screen and the gap before the next; case, punctuation and
 * censoring stay as the user set them.
 *
 * The formatter owns the values, so they live in one place: it picks a
 * style's values for the script of the text (Japanese gets 16 characters a
 * line at 7 a second, for example), so a transcript gets them even when the
 * app doesn't know its language. The app asks the formatter what each style
 * means for the output language to show the numbers (`getCaptionStyles`,
 * `caption_styles` in Rust) and keeps no copy of them.
 */
export type CaptionStyleId = FormatStyleId;

export const CAPTION_STYLE_IDS: readonly CaptionStyleId[] = ["youtube", "social", "broadcast", "film"];

/** Whose guideline each style follows, shown as "<name>-style". Proper names, so not translated. */
export const CAPTION_STYLE_REFERENCES: Partial<Record<CaptionStyleId, string>> = {
  broadcast: "BBC",
  film: "Netflix",
};

/** What a style resolves to for one language, named as the settings name them. */
export type CaptionStyleValues = Pick<
  Settings,
  "maxLinesPerSubtitle" | "customDensityUnit" | "readingSpeed" | "minCueDuration" | "maxCueDuration" | "minCueGap"
> & {
  /** Characters or words a line, in `customDensityUnit`. */
  amount: number;
};

export type CaptionStyles = Record<CaptionStyleId, CaptionStyleValues>;

export type TimingSettings = Pick<Settings, "readingSpeed" | "minCueDuration" | "maxCueDuration" | "minCueGap">;

/** A style's timing, as the timing settings name it. */
export function styleTiming(values: CaptionStyleValues): TimingSettings {
  const { readingSpeed, minCueDuration, maxCueDuration, minCueGap } = values;
  return { readingSpeed, minCueDuration, maxCueDuration, minCueGap };
}
