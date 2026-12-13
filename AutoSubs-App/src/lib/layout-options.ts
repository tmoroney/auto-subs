import type { FormatSettings } from "./format-settings";

type LayoutSettings = Pick<
  FormatSettings,
  | "formatStyle"
  | "maxLinesPerSubtitle"
  | "textDensity"
  | "customDensityUnit"
  | "customMaxCharsPerLine"
  | "customMaxWordsPerLine"
  | "customTiming"
  | "readingSpeed"
  | "minCueDuration"
  | "maxCueDuration"
  | "minCueGap"
>;

/**
 * The layout part of the formatter's options, shared by transcribing and
 * reformatting. The style sets the line length and timing for the text's
 * script; a line limit or edited timing is sent only when the user set one,
 * and replaces the style's value.
 */
export function toLayoutOptions(format: LayoutSettings) {
  const style = format.formatStyle === "custom" ? undefined : format.formatStyle;
  const density = format.textDensity === "auto" ? (style ? undefined : "standard") : format.textDensity;
  const sendTiming = !style || format.customTiming;
  return {
    captionStyle: style,
    maxLines: Math.max(1, Math.floor(format.maxLinesPerSubtitle ?? 1)),
    textDensity: density,
    // A limit sends only its unit's value; the backend prefers words for
    // space-separated scripts.
    customMaxCharsPerLine:
      density === "custom" && format.customDensityUnit !== "words"
        ? Math.max(1, Math.floor(format.customMaxCharsPerLine ?? 1))
        : undefined,
    customMaxWordsPerLine:
      density === "custom" && format.customDensityUnit === "words"
        ? Math.max(1, Math.floor(format.customMaxWordsPerLine ?? 1))
        : undefined,
    maxCharsPerSecond: sendTiming ? format.readingSpeed : undefined,
    minCueDuration: sendTiming ? format.minCueDuration : undefined,
    maxCueDuration: sendTiming ? format.maxCueDuration : undefined,
    minCueGap: sendTiming ? format.minCueGap : undefined,
  };
}
