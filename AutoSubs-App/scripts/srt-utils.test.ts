import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSrt, generateSrt } from "../src/lib/srt-utils.ts";
import {
  buildSubtitleExportContent,
  subtitleExportDialogOptions,
} from "../src/lib/export-file.ts";
import { speakerCueColor } from "../src/lib/speaker-label.ts";
import { subtitleToBackendSegment } from "../src/api/formatting-api.ts";
import type { Speaker, Subtitle } from "../src/types.ts";

const lfSrt = `1
00:00:00,000 --> 00:00:02,000
Hello

2
00:00:03,000 --> 00:00:05,000
This is a test.
`;

const crlfTwoLineSrt = [
  "1",
  "00:00:00,000 --> 00:00:02,000",
  "Hello",
  "world",
  "",
  "2",
  "00:00:03,000 --> 00:00:05,000",
  "Second cue",
  "",
].join("\r\n");

const lfCues = parseSrt(lfSrt);
assert.equal(lfCues.length, 2, "LF SRT should parse two cues");
assert.equal(lfCues[0].text, "Hello");
assert.equal(lfCues[1].text, "This is a test.");
assert.equal(lfCues[0].start, 0);
assert.equal(lfCues[1].start, 3);

const crlfCues = parseSrt(crlfTwoLineSrt);
assert.equal(crlfCues.length, 2, "CRLF SRT should parse two cues");
assert.equal(crlfCues[0].text, "Hello\nworld", "in-cue line breaks should be preserved");
assert.equal(crlfCues[1].text, "Second cue");

const bomCues = parseSrt(`\uFEFF${lfSrt}`);
assert.equal(bomCues.length, 2, "UTF-8 BOM should not break parsing");

const roundTrip = parseSrt(generateSrt([
  { id: 0, start: 0, end: 2, text: "Hello\nworld", words: [] },
  { id: 1, start: 3, end: 5, text: "Second cue", words: [] },
]));
assert.equal(roundTrip.length, 2);
assert.equal(roundTrip[0].text, "Hello\nworld");

// Documents imported before the timing fix contain string-valued word times.
// Reformat must convert them before Tauri serializes the Rust command payload.
const legacySubtitle = {
  id: 0,
  start: 0,
  end: 2,
  text: "Hello\nworld",
  words: [
    { word: "Hello", start: "0.000", end: "1.000", line_number: 0 },
    { word: "\nworld", start: "1.000", end: "2.000", line_number: 1 },
  ],
} as unknown as Subtitle;
const backendSegment = subtitleToBackendSegment(legacySubtitle);
assert.deepEqual(backendSegment.words?.map(({ start, end }) => [start, end]), [
  [0, 1],
  [1, 2],
]);
assert.equal(backendSegment.text, "Hello\nworld");

const speaker = (name: string): Speaker => ({
  name,
  style: "None",
  color: "#ffffff",
  sample: { start: 0, end: 1 },
});

const spoken: Subtitle[] = [
  { id: 0, start: 0, end: 2, text: "Hello\nworld", words: [], speaker_id: "1" },
  { id: 1, start: 3, end: 5, text: "Second cue", words: [], speaker_id: "2" },
];

const plainSrt = generateSrt(spoken, {
  speakers: [speaker("Alex"), speaker("Blair")],
});
assert.equal(plainSrt.includes("Alex"), false, "plain SRT stays unlabeled");
assert.equal(plainSrt.includes("Speaker"), false);
assert.match(plainSrt, /Hello\nworld/);

const namedSrt = generateSrt(spoken, {
  includeSpeakerLabels: true,
  speakers: [speaker("Alex"), speaker("Blair")],
});
assert.match(namedSrt, /Alex: Hello\nworld/);
assert.match(namedSrt, /Blair: Second cue/);
assert.equal(namedSrt.includes("[Alex]"), false);

const fallbackSrt = generateSrt(spoken, { includeSpeakerLabels: true });
assert.match(fallbackSrt, /Speaker 1: Hello\nworld/);
assert.match(fallbackSrt, /Speaker 2: Second cue/);

const blankNameSrt = generateSrt(
  [{ id: 0, start: 0, end: 1, text: "Hi", words: [], speaker_id: "1" }],
  { includeSpeakerLabels: true, speakers: [speaker("  ")] },
);
assert.match(blankNameSrt, /Speaker 1: Hi/);

const zeroBasedSrt = generateSrt(
  [
    { id: 0, start: 0, end: 1, text: "A", words: [], speaker_id: "0" },
    { id: 1, start: 2, end: 3, text: "B", words: [], speaker_id: "1" },
  ],
  { includeSpeakerLabels: true, speakers: [speaker("Alex"), speaker("Blair")] },
);
assert.match(zeroBasedSrt, /Alex: A/);
assert.match(zeroBasedSrt, /Blair: B/);

const unlabeledSrt = generateSrt(
  [
    { id: 0, start: 0, end: 1, text: "Hi", words: [], speaker_id: "?" },
    { id: 1, start: 2, end: 3, text: "There", words: [], speaker_id: "  " },
    { id: 2, start: 4, end: 5, text: "Host", words: [], speaker_id: "host" },
  ],
  { includeSpeakerLabels: true, speakers: [speaker("Alex")] },
);
assert.match(unlabeledSrt, /Hi/);
assert.equal(unlabeledSrt.includes("Alex"), false);
assert.equal(unlabeledSrt.includes("Speaker ?"), false);
assert.match(unlabeledSrt, /Speaker host: Host/);

const paddedIdSrt = generateSrt(
  [{ id: 0, start: 0, end: 1, text: "Hi", words: [], speaker_id: " 1 " }],
  { includeSpeakerLabels: true, speakers: [speaker("Alex")] },
);
assert.match(paddedIdSrt, /Alex: Hi/);

// An empty cue for speaker 0 must not stop the transcript from being detected
// as zero-based: speaker 1 is Blair, not whatever sits at index 0.
const emptyCueSrt = generateSrt(
  [
    { id: 0, start: 0, end: 1, text: "  ", words: [], speaker_id: "0" },
    { id: 1, start: 2, end: 3, text: "Hi", words: [], speaker_id: "1" },
  ],
  { includeSpeakerLabels: true, speakers: [speaker("Alex"), speaker("Blair")] },
);
assert.match(emptyCueSrt, /Blair: Hi/);
assert.equal(emptyCueSrt.includes("Alex"), false);
assert.equal(emptyCueSrt.includes("Speaker 0"), false);

// A renamed speaker with embedded line breaks must not inject extra cues into
// the exported file: whitespace collapses to a single-line label.
const multilineNameSrt = generateSrt(
  [{ id: 0, start: 0, end: 1, text: "Hi", words: [], speaker_id: "1" }],
  { includeSpeakerLabels: true, speakers: [speaker("Host\n\nDJ")] },
);
assert.match(multilineNameSrt, /Host DJ: Hi/);
const multilineCues = parseSrt(multilineNameSrt);
assert.equal(multilineCues.length, 1, "label line breaks must not split the cue");
assert.equal(multilineCues[0].text, "Host DJ: Hi");

// The export menu's "SRT with speakers" entry must reach the provider as a
// labeled .srt, while plain "Subtitles (.srt)" stays unlabeled.
const speakerOptions = subtitleExportDialogOptions("srt-speakers", "clip");
assert.equal(speakerOptions.defaultPath, "clip.srt");
assert.deepEqual(speakerOptions.filters, [
  { name: "SRT Files", extensions: ["srt"] },
]);
const speakerContent = buildSubtitleExportContent(
  "srt-speakers",
  spoken,
  [speaker("Alex"), speaker("Blair")],
);
assert.match(speakerContent, /Alex: Hello\nworld/);
assert.match(speakerContent, /Blair: Second cue/);

const plainOptions = subtitleExportDialogOptions("srt", "clip");
assert.equal(plainOptions.defaultPath, "clip.srt");
const plainContent = buildSubtitleExportContent(
  "srt",
  spoken,
  [speaker("Alex"), speaker("Blair")],
);
assert.equal(plainContent.includes("Alex"), false);

// "SRT speaker colours" wraps each whole cue in its speaker's colour, which
// Resolve imports as per-subtitle styling. Speakers styled "None" stay plain.
assert.equal(subtitleExportDialogOptions("srt-colors", "clip").defaultPath, "clip.srt");
const colorContent = buildSubtitleExportContent("srt-colors", spoken, [
  { ...speaker("Alex"), style: "Fill", color: "#ff0000" },
  speaker("Blair"),
]);
assert.match(colorContent, /<font color="#FF0000">Hello\nworld<\/font>/);
assert.match(colorContent, /\nSecond cue\n/);
assert.equal(colorContent.includes("Alex"), false, "colour export adds no labels");
assert.equal(plainContent.includes("<font"), false, "plain SRT stays uncoloured");

// A blank or "?" speaker is unknown, even in a zero-based transcript where
// Number("") would otherwise pick speaker 0.
const red = [{ ...speaker("Alex"), style: "Fill", color: "#ff0000" }] as Speaker[];
assert.equal(speakerCueColor("0", red, 0), "#FF0000");
assert.equal(speakerCueColor("", red, 0), null);
assert.equal(speakerCueColor("  ", red, 0), null);
assert.equal(speakerCueColor("?", red, 0), null);
assert.equal(speakerCueColor(undefined, red, 0), null);

const txtOptions = subtitleExportDialogOptions("txt", "clip");
assert.equal(txtOptions.defaultPath, "clip.txt");
assert.deepEqual(txtOptions.filters, [
  { name: "Text Files", extensions: ["txt"] },
]);
const txtContent = buildSubtitleExportContent(
  "txt",
  spoken,
  [speaker("Alex"), speaker("Blair")],
);
assert.match(txtContent, /Alex:\nHello world/);

const endOfRecordingCues: Subtitle[] = [
  { id: 0, start: 11, end: 11.9, text: "Previous cue", words: [] },
  { id: 1, start: 11.9, end: 12, text: "Final cue", words: [] },
];

test("all SRT export formats pad cues within the recording limits", () => {
  const covered: Subtitle[] = [
    { id: 0, start: 0, end: 5, text: "First cue", words: [] },
    { id: 1, start: 2, end: 3, text: "Covered cue", words: [] },
    { id: 2, start: 7, end: 8, text: "Next cue", words: [] },
  ];
  for (const format of ["srt", "srt-speakers", "srt-colors"] as const) {
    const cues = parseSrt(buildSubtitleExportContent(format, endOfRecordingCues, [], 12));
    assert.equal(cues.length, 2, format);
    assert.equal(cues[1].text, "Final cue", format);
    assert.equal(cues[1].end, 12, format);

    const [first, middle, next] = parseSrt(buildSubtitleExportContent(format, covered, [], 10));
    assert.equal(middle.text, "Covered cue", format);
    assert.equal(Math.round((middle.end - middle.start) * 1000), 400, format);
    assert.ok(first.end <= middle.start && middle.end <= next.start, format);

    const tight = [covered[0], covered[1], { ...covered[2], start: 5.08 }];
    const limited = parseSrt(buildSubtitleExportContent(format, tight, [], 10));
    assert.equal(limited[1].end, 5.08, format);
    const atEnd = parseSrt(buildSubtitleExportContent(format, covered.slice(0, 2), [], 5.08));
    assert.equal(atEnd[1].end, 5.08, format);
  }

  // The native formatter rounds 16,008 samples at 16 kHz to 1.001 seconds.
  const rounded = [{ ...endOfRecordingCues[0], start: 0, end: 1.001 }];
  assert.equal(parseSrt(generateSrt(rounded, { mediaEnd: 1.0005 }))[0].end, 1);
  assert.equal(parseSrt(generateSrt(rounded, { mediaEnd: 0.9 }))[0].end, 1.001);
  const offset = [{ ...rounded[0], start: -37.282, end: -27.282 }];
  assert.equal(parseSrt(generateSrt(offset, { mediaEnd: -27.2825 }))[0].end, 9.999);
});

test("SRT preserves all cues when their durations compete for space at the recording end", () => {
  const overlapping: Subtitle[] = [
    { id: 0, start: 0.994, end: 0.998, text: "First", words: [] },
    { id: 1, start: 0.994, end: 1, text: "Second", words: [] },
    { id: 2, start: 0.995, end: 1, text: "Third", words: [] },
  ];
  const stacked = overlapping.map((cue, i) => ({ ...cue, start: 0, end: i === 0 ? 0.005 : 0.006 }));
  for (const input of [overlapping, stacked]) {
    const mediaEnd = input[2].end;
    const cues = parseSrt(generateSrt(input, { mediaEnd }));
    assert.deepEqual(cues.map(({ text }) => text), ["First", "Second", "Third"]);
    assert.equal(cues[2].end, mediaEnd);
    for (const [index, cue] of cues.entries()) {
      assert.ok(cue.end > cue.start);
      if (index > 0) assert.ok(cues[index - 1].end <= cue.start);
    }
  }
});

test("SRT preserves a one-millisecond cue at the recording end", () => {
  const cues: Subtitle[] = [
    { id: 0, start: 0, end: 1, text: "Previous cue", words: [] },
    { id: 1, start: 1, end: 1.001, text: "Final cue", words: [] },
  ];
  assert.match(generateSrt(cues, { mediaEnd: 1.001 }), /00:00:01,000 --> 00:00:01,001\nFinal cue/);

  const followed = [...cues, { ...cues[0], id: 2, start: 1.001, end: 2 }];
  const middle = parseSrt(generateSrt(followed, { mediaEnd: 2 }))[1];
  assert.deepEqual([middle.start, middle.end], [1, 1.001]);

  const shifted = [
    { ...cues[0], start: -37.001, end: -37 },
    { ...cues[1], start: -37, end: -36.999 },
  ];
  const normalized = parseSrt(generateSrt(shifted, { mediaEnd: -36.999 }));
  assert.deepEqual(normalized.map(({ start, end }) => [start, end]), [[0, 0.001], [0.001, 0.002]]);
});

test("SRT still pads a short final cue when the recording end is unknown", () => {
  const cues = parseSrt(buildSubtitleExportContent("srt", endOfRecordingCues, []));
  assert.equal(cues[1].end, 12.3);
});

console.log("srt-utils tests passed");
