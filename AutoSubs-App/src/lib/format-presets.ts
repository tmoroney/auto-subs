import type { Settings } from "@/types";

/**
 * Caption styles: named bundles of line layout settings. A style sets how many
 * lines a subtitle has and how long each line is; case, punctuation and
 * censoring stay as the user set them.
 *
 * Lengths follow common subtitling guidelines for Latin-script text:
 * broadcast at 37 characters a line (as the BBC), film and TV at 42 (as
 * Netflix), social at a few words. Reading speed and on-screen duration
 * aren't part of a style yet.
 */
export type CaptionStyleId = "social" | "broadcast" | "film";

export type CaptionStyleLayout = Pick<
  Settings,
  "maxLinesPerSubtitle" | "textDensity" | "customDensityUnit" | "customMaxCharsPerLine" | "customMaxWordsPerLine"
>;

type StyleSpec = {
  lines: number;
  unit: "chars" | "words";
  amount: number;
  /** Whose guideline the style follows, shown as "<name>-style". A proper name, so not translated. */
  reference?: string;
};

const STYLES: Record<CaptionStyleId, StyleSpec> = {
  social: { lines: 1, unit: "words", amount: 3 },
  broadcast: { lines: 2, unit: "chars", amount: 37, reference: "BBC" },
  film: { lines: 2, unit: "chars", amount: 42, reference: "Netflix" },
};

export const CAPTION_STYLE_IDS = Object.keys(STYLES) as CaptionStyleId[];

export function captionStyleSpec(id: CaptionStyleId): StyleSpec {
  return STYLES[id];
}

/**
 * The settings to apply for a style. Only the custom value for the style's
 * own unit changes, so the other unit keeps the user's last value.
 */
export function captionStyleSettings(id: CaptionStyleId): Partial<CaptionStyleLayout> {
  const { lines, unit, amount } = STYLES[id];
  return {
    maxLinesPerSubtitle: lines,
    textDensity: "custom",
    customDensityUnit: unit,
    ...(unit === "chars" ? { customMaxCharsPerLine: amount } : { customMaxWordsPerLine: amount }),
  };
}

/** The style the current settings match exactly, or null when they match none. */
export function matchCaptionStyle(settings: CaptionStyleLayout): CaptionStyleId | null {
  if (settings.textDensity !== "custom") return null;
  return (
    CAPTION_STYLE_IDS.find((id) => {
      const { lines, unit, amount } = STYLES[id];
      const current = unit === "chars" ? settings.customMaxCharsPerLine : settings.customMaxWordsPerLine;
      return settings.maxLinesPerSubtitle === lines && settings.customDensityUnit === unit && current === amount;
    }) ?? null
  );
}
