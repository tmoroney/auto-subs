import assert from "node:assert/strict";
import { test } from "node:test";
import type { Speaker, Subtitle } from "../src/types";
import { buildAdobeSrtExport, buildSubtitleExportContent } from "../src/utils/export-file.ts";
import { generateSrt, parseSrt } from "../src/utils/srt-utils.ts";

const continuous = { continuousCaptions: true };

function cue(id: number, start: number, end: number, text: string): Subtitle {
  return { id, start, end, text, words: [] };
}

function timings(srt: string) {
  return parseSrt(srt).map(({ start, end, text }) => [start, end, text]);
}

test("extends each cue to the next start and leaves stored timings intact", () => {
  const subtitles = [
    { ...cue(0, 1, 2.5, "First caption"), words: [{ word: "First", start: 1, end: 1.4, line_number: 0 }] },
    cue(1, 3.2, 4.8, "Second caption"),
    cue(2, 5.1, 6.5, "Last caption"),
  ];
  const original = structuredClone(subtitles);

  assert.deepEqual(timings(generateSrt(subtitles, continuous)), [
    [1, 3.2, "First caption"],
    [3.2, 5.1, "Second caption"],
    [5.1, 6.5, "Last caption"],
  ]);
  assert.deepEqual(subtitles, original);
  assert.match(generateSrt(subtitles, { continuousCaptions: false }), /00:00:01,000 --> 00:00:02,500/);
});

test("accepts an empty transcript and keeps a single short cue's duration", () => {
  const subtitles = [cue(0, 1.125, 1.25, "Single caption")];
  assert.equal(generateSrt([], continuous), "");
  assert.deepEqual(timings(generateSrt(subtitles, continuous)), [[1.125, 1.25, "Single caption"]]);
  assert.equal(generateSrt(subtitles, { continuousCaptions: false }), generateSrt(subtitles));
  assert.deepEqual(timings(generateSrt(subtitles)), [[0.85, 1.25, "Single caption"]]);
});

test("clips a legacy overlap and keeps boundaries that already touch", () => {
  const subtitles = [
    cue(0, 1, 4, "One"),
    cue(1, 3, 5, "Two"),
    cue(2, 5, 6, "Three"),
  ];
  assert.deepEqual(timings(generateSrt(subtitles, continuous)), [
    [1, 3, "One"],
    [3, 5, "Two"],
    [5, 6, "Three"],
  ]);
});

test("keeps outgoing intervals positive when starts are out of order or round to the same millisecond", () => {
  const subtitles = [
    cue(0, 1, 2, "One"),
    cue(1, 4, 6, "Out of order"),
    cue(2, 3.0004, 7, "Too short to display"),
    cue(3, 3.00049, 4, "Two"),
    cue(4, 8, 9, "Three"),
  ];
  assert.deepEqual(timings(generateSrt(subtitles, continuous)), [
    [1, 3, "One"],
    [3, 8, "Two"],
    [8, 9, "Three"],
  ]);
});

test("uses visible cues when closing gaps and preserves the existing SRT offset handling", () => {
  const subtitles = [
    cue(0, -1, 0.25, "One"),
    cue(1, 1, 2, " "),
    cue(2, 3, 4, "Two"),
  ];
  assert.deepEqual(timings(generateSrt(subtitles, continuous)), [[0, 4, "One"], [4, 5, "Two"]]);
});

test("keeps speaker labels and colors available in continuous SRT exports", () => {
  const subtitles = [{ ...cue(0, 1, 2, "One"), speaker_id: "1" }, cue(1, 3, 4, "Two")];
  const speakers: Speaker[] = [
    { name: "Host", style: "Fill", color: "#123456", sample: { start: 1, end: 2 } },
  ];
  const named = buildSubtitleExportContent("srt-speakers", subtitles, speakers, true);
  const colored = buildSubtitleExportContent("srt-colors", subtitles, speakers, true);

  assert.deepEqual(timings(named), [[1, 3, "Host: One"], [3, 4, "Two"]]);
  assert.deepEqual(timings(colored), [[1, 3, '<font color="#123456">One</font>'], [3, 4, "Two"]]);
  assert.equal(
    buildSubtitleExportContent("txt", subtitles, speakers, true),
    buildSubtitleExportContent("txt", subtitles, speakers),
  );
});

test("Premiere receives the same continuous SRT as file export and a new path only when its content changes", async () => {
  const subtitles = [cue(0, 1, 2, "One"), cue(1, 3, 4, "Two")];
  const options = { ...continuous, premiere: true };
  const first = await buildAdobeSrtExport("/tmp/timeline.json", subtitles, options);
  const repeated = await buildAdobeSrtExport("/tmp/timeline.json", subtitles, options);
  const reformatted = await buildAdobeSrtExport(
    "/tmp/timeline.json",
    [subtitles[0], cue(1, 3.5, 4, "Two")],
    options,
  );
  const disabled = await buildAdobeSrtExport(
    "/tmp/timeline.json",
    subtitles,
    { continuousCaptions: false, premiere: true },
  );

  assert.equal(first.content, buildSubtitleExportContent("srt", subtitles, [], true));
  assert.deepEqual(repeated, first);
  assert.notEqual(reformatted.path, first.path);
  assert.equal(disabled.path, "/tmp/timeline.srt");
  assert.deepEqual(timings(disabled.content), [[1, 2, "One"], [3, 4, "Two"]]);
});
