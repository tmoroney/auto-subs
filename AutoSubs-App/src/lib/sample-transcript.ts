import type { Subtitle } from "@/types";

/** Seconds per word: a comfortable speaking pace. */
const WORD_SECONDS = 0.32;
/** Scripts written without spaces get one token per character, at this pace. */
const CHAR_SECONDS = 0.18;
/** Pause between sentences, long enough that the formatter may split there. */
const SENTENCE_GAP = 0.6;

const SENTENCE_END = /(?<=[.!?。！？])\s*/u;

function tokens(sentence: string): { text: string; seconds: number }[] {
  const words = sentence.trim().split(/\s+/u).filter(Boolean);
  // Chinese and Japanese text has no spaces, so one "word" would be the whole
  // sentence and no line break could ever happen.
  if (words.length === 1 && [...words[0]].length > 6) {
    return [...words[0]].map((char) => ({ text: char, seconds: CHAR_SECONDS }));
  }
  return words.map((word, i) => ({ text: i === 0 ? word : ` ${word}`, seconds: WORD_SECONDS }));
}

/**
 * Turns typed text into the shape the formatter takes: one subtitle per
 * sentence, with timed word tokens like the engine produces.
 */
export function buildSampleTranscript(text: string): Subtitle[] {
  let time = 0;
  return text
    .split(SENTENCE_END)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .map((sentence, id) => {
      const start = time;
      const words = tokens(sentence).map((token) => {
        const wordStart = time;
        time += token.seconds;
        return {
          word: token.text,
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
