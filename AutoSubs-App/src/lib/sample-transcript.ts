import type { Subtitle } from "@/types";

/**
 * A short made-up transcript for the format preview. It is run through the
 * real formatter, so it needs what the engine produces: word tokens with a
 * leading space and timings. It includes punctuation, a mid-sentence capital
 * and a word on the built-in profanity list, so every format setting shows.
 */
const SAMPLE_SENTENCES = [
  "Welcome back to the channel.",
  "Today we're trying out a new microphone, and honestly, it sounds damn good.",
];

/** Seconds per word: a comfortable speaking pace. */
const WORD_SECONDS = 0.32;
/** Pause between sentences, long enough that the formatter may split there. */
const SENTENCE_GAP = 0.6;

function buildSample(): Subtitle[] {
  let time = 0;
  return SAMPLE_SENTENCES.map((sentence, id) => {
    const start = time;
    const words = sentence.split(" ").map((word, i) => {
      const wordStart = time;
      time += WORD_SECONDS;
      return {
        word: i === 0 ? word : ` ${word}`,
        start: Math.round(wordStart * 1000) / 1000,
        end: Math.round((time - 0.04) * 1000) / 1000,
        line_number: 0,
      };
    });
    const end = time;
    time += SENTENCE_GAP;
    return { id, start, end, text: sentence, words };
  });
}

export const SAMPLE_TRANSCRIPT: Subtitle[] = buildSample();
