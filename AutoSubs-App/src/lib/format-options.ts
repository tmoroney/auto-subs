import { getActiveCensorWords } from "@/censor/merge";
import type { FormattingOptions } from "@/types";
import type { FormatSettings } from "./format-settings";

/** What the formatter needs for these settings. */
export function toFormattingOptions(
  format: FormatSettings,
  context: { language?: string; mediaEnd?: number },
): FormattingOptions {
  const custom = format.textDensity === "custom";
  return {
    language: context.language,
    mediaEnd: context.mediaEnd,
    maxLines: Math.max(1, Math.floor(format.maxLinesPerSubtitle ?? 1)),
    textDensity: format.textDensity,
    customMaxCharsPerLine:
      custom && format.customDensityUnit !== "words" ? format.customMaxCharsPerLine : undefined,
    customMaxWordsPerLine:
      custom && format.customDensityUnit === "words" ? format.customMaxWordsPerLine : undefined,
    textCase: format.textCase,
    removePunctuation: format.removePunctuation,
    censoredWords: format.enableCensor ? getActiveCensorWords(format) : [],
    censorStyle: format.censorStyle,
  };
}
