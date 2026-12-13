import { getActiveCensorWords } from "@/censor/merge";
import type { FormattingOptions } from "@/types";
import type { FormatSettings } from "./format-settings";
import { toLayoutOptions } from "./layout-options";

/** What the formatter needs for these settings. */
export function toFormattingOptions(
  format: FormatSettings,
  context: { language?: string; mediaEnd?: number },
): FormattingOptions {
  return {
    language: context.language,
    mediaEnd: context.mediaEnd,
    ...toLayoutOptions(format),
    textCase: format.textCase,
    removePunctuation: format.removePunctuation,
    censoredWords: format.enableCensor ? getActiveCensorWords(format) : [],
    censorStyle: format.censorStyle,
  };
}
