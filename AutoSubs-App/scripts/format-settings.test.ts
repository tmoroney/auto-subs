import assert from "node:assert/strict";
import test from "node:test";
import {
  formatSettingsEqual,
  pickFormatSettings,
  readStoredFormatSettings,
  type FormatSettings,
} from "../src/lib/format-settings.ts";

const format = (overrides: Partial<FormatSettings> = {}): FormatSettings => ({
  textDensity: "standard",
  customMaxCharsPerLine: 38,
  customMaxWordsPerLine: 3,
  customDensityUnit: "words",
  maxLinesPerSubtitle: 2,
  textCase: "none",
  removePunctuation: false,
  enableCensor: true,
  censoredWords: ["heck"],
  activeCensorLists: ["builtin:en-profanity"],
  censorStyle: "middle",
  readingSpeed: 0,
  minCueDuration: 1,
  maxCueDuration: 6,
  minCueGap: 0,
  formatStyle: "custom",
  customTiming: true,
  ...overrides,
});

test("picking keeps only the Format settings and copies their lists", () => {
  const source = { ...format(), model: 3, language: "en" } as FormatSettings & { model: number };
  const picked = pickFormatSettings(source);
  assert.equal("model" in picked, false);
  assert.deepEqual(picked, format());
  assert.notEqual(picked.censoredWords, source.censoredWords);
});

test("equal formats compare equal even when their lists are different arrays", () => {
  assert.ok(formatSettingsEqual(format(), format({ censoredWords: ["heck"] })));
});

test("any changed setting, including list contents and order, makes formats differ", () => {
  assert.ok(!formatSettingsEqual(format(), format({ maxLinesPerSubtitle: 1 })));
  assert.ok(!formatSettingsEqual(format(), format({ censoredWords: ["heck", "dang"] })));
  assert.ok(!formatSettingsEqual(format({ censoredWords: ["a", "b"] }), format({ censoredWords: ["b", "a"] })));
});

test("a stored format reads back as the same format", () => {
  const stored = JSON.parse(JSON.stringify(format({ textCase: "uppercase" })));
  assert.deepEqual(readStoredFormatSettings(stored), format({ textCase: "uppercase" }));
});

test("transcripts without a usable stored format read as unknown", () => {
  assert.equal(readStoredFormatSettings(undefined), null);
  assert.equal(readStoredFormatSettings("standard"), null);
  const { censorStyle: _missing, ...partial } = format();
  assert.equal(readStoredFormatSettings(partial), null);
});

test("a format stored before timing keeps the timing it was made with", () => {
  const { readingSpeed: _a, minCueDuration: _b, maxCueDuration: _c, minCueGap: _d, formatStyle: _e, customTiming: _f, ...older } = format();
  assert.deepEqual(readStoredFormatSettings(older), format());
});

test("stored timing is kept", () => {
  const stored = format({ readingSpeed: 15, minCueGap: 0.08 });
  assert.deepEqual(readStoredFormatSettings(JSON.parse(JSON.stringify(stored))), stored);
});

test("a stored style is kept", () => {
  const stored = format({ formatStyle: "film" });
  assert.deepEqual(readStoredFormatSettings(JSON.parse(JSON.stringify(stored))), stored);
});
