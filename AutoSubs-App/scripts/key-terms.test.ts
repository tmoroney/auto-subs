import assert from "node:assert/strict";
import test from "node:test";
import { appendKeyTerms, buildVocabularyPrompt } from "../src/lib/key-terms.ts";

test("adds pasted phrases without splitting names or adding duplicates", () => {
  const existing = ["OpenAI"];
  const pasted = " openai, DaVinci  Resolve\r\n字幕編集、Premiere Pro，DAVINCI RESOLVE, ";
  assert.deepEqual(appendKeyTerms(existing, pasted), [
    "OpenAI", "DaVinci Resolve", "字幕編集", "Premiere Pro",
  ]);
  assert.deepEqual(existing, ["OpenAI"]);
});

test("keeps previously saved prose intact when adding or clearing key terms", () => {
  const context = "This is a tutorial on subtitle editing, including timing.\nUse British spelling.";
  assert.equal(buildVocabularyPrompt(["OpenAI", "DaVinci Resolve"], context),
    `${context}\nOpenAI, DaVinci Resolve`);
  assert.equal(buildVocabularyPrompt([], context), context);
  assert.equal(buildVocabularyPrompt(["DaVinci Resolve"], ""), "DaVinci Resolve");
  assert.equal(buildVocabularyPrompt([], ""), undefined);
});
