import assert from "node:assert/strict";
import test from "node:test";
import {
  CAPTION_STYLE_IDS,
  captionStyleSettings,
  matchCaptionStyle,
  type CaptionStyleLayout,
} from "../src/lib/format-presets.ts";

const base: CaptionStyleLayout = {
  maxLinesPerSubtitle: 1,
  textDensity: "standard",
  customDensityUnit: "chars",
  customMaxCharsPerLine: 38,
  customMaxWordsPerLine: 3,
};

test("each style's settings match that style", () => {
  for (const id of CAPTION_STYLE_IDS) {
    assert.equal(matchCaptionStyle({ ...base, ...captionStyleSettings(id) }), id);
  }
});

test("a style keeps the other unit's saved value", () => {
  const settings = { ...base, customMaxWordsPerLine: 5, ...captionStyleSettings("broadcast") };
  assert.equal(settings.customMaxWordsPerLine, 5);
  assert.equal(settings.customMaxCharsPerLine, 37);
});

test("presets and near misses match no style", () => {
  assert.equal(matchCaptionStyle(base), null);
  const broadcast = { ...base, ...captionStyleSettings("broadcast") };
  assert.equal(matchCaptionStyle({ ...broadcast, customMaxCharsPerLine: 38 }), null);
  assert.equal(matchCaptionStyle({ ...broadcast, maxLinesPerSubtitle: 1 }), null);
  assert.equal(matchCaptionStyle({ ...broadcast, customDensityUnit: "words" }), null);
});
