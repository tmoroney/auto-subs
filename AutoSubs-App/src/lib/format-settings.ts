import type { Settings } from "../types";

/**
 * The formatter's timing when no limits are set, which transcripts were
 * formatted with before timing was a setting. A transcript saved then keeps
 * it, so reopening it doesn't change it.
 */
export const LEGACY_CUE_TIMING = {
  readingSpeed: 0,
  minCueDuration: 1,
  maxCueDuration: 6,
  minCueGap: 0,
} as const satisfies Partial<Settings>;


/**
 * The settings that decide how a transcript's text is laid out: the Format
 * section. Stored with each transcript, so reopening it shows the format it
 * has, and changing them reformats the open transcript.
 */
export const FORMAT_SETTING_KEYS = [
  "textDensity",
  "customMaxCharsPerLine",
  "customMaxWordsPerLine",
  "customDensityUnit",
  "maxLinesPerSubtitle",
  "textCase",
  "removePunctuation",
  "enableCensor",
  "censoredWords",
  "activeCensorLists",
  "censorStyle",
  "readingSpeed",
  "minCueDuration",
  "maxCueDuration",
  "minCueGap",
  "formatStyle",
  "customTiming",
] as const satisfies readonly (keyof Settings)[];

export type FormatSettingKey = (typeof FORMAT_SETTING_KEYS)[number];
export type FormatSettings = Pick<Settings, FormatSettingKey>;

export function pickFormatSettings(settings: FormatSettings): FormatSettings {
  const picked = {} as Record<FormatSettingKey, unknown>;
  for (const key of FORMAT_SETTING_KEYS) {
    const value = settings[key];
    picked[key] = Array.isArray(value) ? [...value] : value;
  }
  return picked as FormatSettings;
}

export function formatSettingsEqual(a: FormatSettings, b: FormatSettings): boolean {
  return FORMAT_SETTING_KEYS.every((key) => {
    const x = a[key];
    const y = b[key];
    if (Array.isArray(x) || Array.isArray(y)) {
      const xs = (x ?? []) as unknown[];
      const ys = (y ?? []) as unknown[];
      return xs.length === ys.length && xs.every((v, i) => v === ys[i]);
    }
    return x === y;
  });
}

/**
 * A stored transcript's format, or null when it predates format being stored
 * (or the file was edited by hand into something unusable). Timing came
 * later, so a format without it reads with the timing it was made with, and
 * as Custom, since its settings are what it was made with.
 */
export function readStoredFormatSettings(value: unknown): FormatSettings | null {
  if (!value || typeof value !== "object") return null;
  const record = { ...LEGACY_CUE_TIMING, formatStyle: "custom", customTiming: true, ...(value as Record<string, unknown>) };
  return FORMAT_SETTING_KEYS.every((key) => key in record)
    ? pickFormatSettings(record as unknown as FormatSettings)
    : null;
}
