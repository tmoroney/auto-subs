import assert from "node:assert/strict";
import test from "node:test";
import { uniqueExportName } from "../src/utils/export-names.ts";

test("distinct names are kept as they are", () => {
  const taken = new Set<string>();
  assert.equal(uniqueExportName("interview", "srt", taken), "interview.srt");
  assert.equal(uniqueExportName("podcast", "srt", taken), "podcast.srt");
});

test("files with the same name from different folders don't overwrite each other", () => {
  const taken = new Set<string>();
  assert.equal(uniqueExportName("take", "srt", taken), "take.srt");
  assert.equal(uniqueExportName("take", "srt", taken), "take (2).srt");
  assert.equal(uniqueExportName("take", "srt", taken), "take (3).srt");
});

test("names that differ only in case still count as the same file", () => {
  const taken = new Set<string>();
  uniqueExportName("Intro", "txt", taken);
  assert.equal(uniqueExportName("intro", "txt", taken), "intro (2).txt");
});
