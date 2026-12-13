/// <reference lib="es2022.intl" />
import type { Subtitle, Word } from '../types';

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

// Match unchanged words inside a correction, including repeated words. This
// keeps corrections on both sides of a word from baking its display formatting
// into the editable source.
function matchWords(before: string[], after: string[]): Map<number, number> {
    const lengths = Array.from({ length: before.length + 1 }, () => new Uint32Array(after.length + 1));
    for (let i = before.length - 1; i >= 0; i--) {
        for (let j = after.length - 1; j >= 0; j--) {
            lengths[i][j] = before[i] === after[j]
                ? lengths[i + 1][j + 1] + 1
                : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
        }
    }
    const matches = new Map<number, number>();
    let i = 0;
    let j = 0;
    while (i < before.length && j < after.length) {
        if (before[i] === after[j]) {
            matches.set(j++, i++);
        } else if (lengths[i + 1][j] > lengths[i][j + 1]) {
            i++;
        } else {
            j++;
        }
    }
    return matches;
}

/** Whether the formatter separates this transcript's words with spaces. */
export function usesWordSpaces(source: Subtitle[], language = 'en'): boolean {
    const primaryLanguage = language.toLowerCase().split(/[-_]/)[0];
    const renderedWithSpaces = source.some(cue =>
        normalize(cue.text) !== cue.words.map(word => word.word.trim()).join(''),
    );
    // Explicit languages follow the formatter's spacing profile. In auto mode,
    // use its rendered source rather than guessing from the edited text.
    return primaryLanguage === 'auto'
        ? renderedWithSpaces || !source.some(cue => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(cue.text))
        : primaryLanguage !== 'zh' && primaryLanguage !== 'ja';
}

/** Apply edits against the displayed word tokens, keeping the unformatted
 * source of unchanged words. Both inputs have been normalized by the Rust
 * formatter, so their flattened word order is independent of cue density. */
export function preserveSubtitleEdits(
    source: Subtitle[],
    displayed: Subtitle[],
    language = 'en',
): { segments: Subtitle[]; changed: boolean } {
    const sourceWords = source.flatMap((cue, group) =>
        (cue.words ?? []).map(word => ({ word, group, speaker: cue.speaker_id })),
    );
    const usesSpaces = usesWordSpaces(source, language);

    const tokenize = (text: string) => usesSpaces
        ? text.split(/\s+/).filter(Boolean)
        : Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), part => part.segment)
            .filter(token => token.trim());

    // Flatten the displayed words and find which cues the user edited. A cue
    // renders its tokens the same way the formatter does; any difference is an
    // edit, and a word move shows up as a pair of adjacent edited cues.
    const displayCues = displayed.map((cue, cueIndex) => {
        const words = cue.words ?? [];
        let rendered = '';
        const tokens = words.map((word, index) => {
            const token = word.word.trim();
            if (rendered && token && usesSpaces &&
                (/^\s/.test(word.word) || word.line_number !== words[index - 1].line_number)) {
                rendered += ' ';
            }
            rendered += token;
            return token;
        });
        return { cueIndex, cue, words, tokens, from: 0, to: 0, changed: rendered !== normalize(cue.text) };
    });
    let flat = 0;
    for (const entry of displayCues) {
        entry.from = flat;
        flat += entry.tokens.length;
        entry.to = flat;
    }
    const aligned = sourceWords.length === flat;

    // Older transcripts can store words differently from how the captions show
    // them, so the counts differ. An unedited caption still spells the same
    // characters as its source words, so match captions to source words by
    // text, from both ends up to the first edited caption. Time cannot be used
    // for these, since the caption may have been retimed.
    const textOwner: number[] = sourceWords.map(() => -1);
    if (!aligned) {
        const chars = (text: string) => text.replace(/\s+/g, '');
        const claim = (entries: typeof displayCues, step: 1 | -1, limit: number) => {
            let index = step > 0 ? 0 : sourceWords.length - 1;
            for (const entry of entries) {
                if (entry.changed) break;
                const need = chars(entry.tokens.join(''));
                const first = index;
                let got = '';
                while (got.length < need.length && (step > 0 ? index < limit : index > limit)) {
                    const word = chars(sourceWords[index].word.word);
                    got = step > 0 ? got + word : word + got;
                    index += step;
                }
                if (got !== need) return first;
                for (let claimed = first; claimed !== index; claimed += step) textOwner[claimed] = entry.cueIndex;
            }
            return index;
        };
        const head = claim(displayCues, 1, sourceWords.length);
        claim([...displayCues].reverse(), -1, head - 1);
    }

    // A caption retimed by hand carries word timings the formatter would not
    // produce from the source. The formatter only clamps word ends to a
    // caption end it cut short at the next caption's start. Retimed timings
    // become the source, so Reformat keeps the new times. The text is not
    // re-read, so a timing-only edit keeps the source words as they are.
    let retimed = false;
    if (aligned) {
        for (const entry of displayCues) {
            const cueEnd = Number(entry.cue.end);
            const nextStart = Number(displayed[entry.cueIndex + 1]?.start);
            const clampTo = Math.abs(cueEnd - nextStart) <= 0.001 ? cueEnd : Infinity;
            const moved = entry.words.some((word, offset) => {
                const source = sourceWords[entry.from + offset].word;
                const end = Math.min(Number(source.end), clampTo);
                const start = Math.min(Number(source.start), end);
                return Math.abs(Number(word.start) - start) > 0.001 || Math.abs(Number(word.end) - end) > 0.001;
            });
            if (!moved) continue;
            retimed = true;
            entry.words.forEach((word, offset) => {
                const source = sourceWords[entry.from + offset];
                sourceWords[entry.from + offset] = { ...source, word: { ...source.word, start: word.start, end: word.end } };
            });
        }
    } else {
        // Without a word-for-word match, move the caption's source words onto
        // its new range, keeping their spacing relative to each other.
        for (const entry of displayCues) {
            const owned = sourceWords.map((_, index) => index).filter(index => textOwner[index] === entry.cueIndex);
            if (!owned.length || !entry.words.length) continue;
            const cueEnd = Number(entry.cue.end);
            const nextStart = Number(displayed[entry.cueIndex + 1]?.start);
            const clampTo = Math.abs(cueEnd - nextStart) <= 0.001 ? cueEnd : Infinity;
            const from = Number(sourceWords[owned[0]].word.start);
            const to = Math.max(from, Math.min(Number(sourceWords[owned[owned.length - 1]].word.end), clampTo));
            const start = Number(entry.words[0].start);
            const end = Number(entry.words[entry.words.length - 1].end);
            // A retime moves the caption and its words together. Older formatters
            // let a word overrun its caption, or held a caption past its last
            // word, and neither of those alone is an edit.
            const differs = (a: number, b: number) => Math.abs(a - from) > 0.001 || Math.abs(b - to) > 0.001;
            if (!differs(start, end) || !differs(Number(entry.cue.start), cueEnd)) continue;
            retimed = true;
            const place = (time: number) => start + (Math.min(Math.max(time, from), to) - from) * (end - start) / (to - from);
            owned.forEach((index, offset) => {
                const word = sourceWords[index].word;
                const span = to > from
                    ? { start: place(Number(word.start)), end: place(Number(word.end)) }
                    : {
                        start: start + (end - start) * offset / owned.length,
                        end: start + (end - start) * (offset + 1) / owned.length,
                    };
                sourceWords[index] = { ...sourceWords[index], word: { ...word, ...span } };
            });
        }
    }

    const cueStart = (entry: typeof displayCues[number]) =>
        entry.words.length ? Number(entry.words[0].start) : Number(entry.cue.start);
    const cueEnd = (entry: typeof displayCues[number]) =>
        entry.words.length ? Number(entry.words[entry.words.length - 1].end) : Number(entry.cue.end);
    // Each source word belongs to the display caption that covers the most of
    // it. An equal split goes to the later caption. One rule covers a word that
    // runs past a caption, one that starts early, and an overlap in either
    // direction, so a caption edit cannot take a neighbor's word or leave its own.
    const bounds = displayCues.map(entry => ({ from: cueStart(entry), to: cueEnd(entry) }));
    const matchedCues = new Set(textOwner.filter(cueIndex => cueIndex >= 0));
    const owner = aligned ? [] : sourceWords.map((entry, wordIndex) => {
        if (textOwner[wordIndex] >= 0) return textOwner[wordIndex];
        const start = Number(entry.word.start);
        const end = Number(entry.word.end);
        let best = -1;
        let bestOverlap = 0;
        bounds.forEach((bound, index) => {
            if (matchedCues.has(index)) return;
            const overlap = Math.min(end, bound.to) - Math.max(start, bound.from);
            const better = overlap > bestOverlap + 0.0001;
            const tied = overlap > 0.0001 && Math.abs(overlap - bestOverlap) <= 0.0001 && index > best;
            if (better || tied) {
                best = index;
                bestOverlap = Math.max(bestOverlap, overlap);
            }
        });
        return best;
    });
    // Giving one caption to another speaker leaves its text matching its words,
    // so the comparison above misses it. Without this, Reformat rebuilds the
    // caption from the source speaker and the correction is lost. The new
    // speaker is written onto the source words, which keeps their text and
    // timing. Older transcripts whose token counts no longer line up are
    // matched by time.
    let respoken = false;
    for (const entry of displayCues) {
        const speaker = entry.cue.speaker_id;
        if (!speaker || entry.changed) continue;
        sourceWords.forEach((word, index) => {
            const owned = aligned ? index >= entry.from && index < entry.to : owner[index] === entry.cueIndex;
            if (!owned || word.speaker === speaker) return;
            sourceWords[index] = { ...word, speaker };
            respoken = true;
        });
    }

    // A word moved together with its timing leaves text and words in step, so
    // the move shows up as a caption holding words from two source groups.
    // Formatted captions never span groups on their own.
    const groupsOf = (entry: typeof displayCues[number]) =>
        sourceWords.slice(entry.from, entry.to).map(word => word.group);
    if (aligned) {
        for (const entry of displayCues) {
            const groups = groupsOf(entry);
            if (groups.some(group => group !== groups[0])) entry.changed = true;
        }
    }
    // The source group a caption belongs to. For a caption that gained words
    // from its neighbours, that is a group neither neighbour shares.
    const homeGroup = (cueIndex: number) => {
        const groups = groupsOf(displayCues[cueIndex]);
        if (groups.every(group => group === groups[0])) return groups[0];
        const previous = displayCues.slice(0, cueIndex).reverse().find(entry => entry.to > entry.from);
        const following = displayCues.slice(cueIndex + 1).find(entry => entry.to > entry.from);
        const shared = new Set<number>();
        if (previous) shared.add(sourceWords[previous.to - 1].group);
        if (following) shared.add(sourceWords[following.from].group);
        const own = groups.filter(group => !shared.has(group));
        const candidates = own.length ? own : groups;
        const count = (group: number) => candidates.filter(value => value === group).length;
        return candidates.reduce((best, group) => (count(group) > count(best) ? group : best));
    };

    // Maximal runs of consecutive edited cues get patched as one unit so a word
    // moved between cues keeps its timing.
    const runs: typeof displayCues[] = [];
    for (const entry of displayCues) {
        if (!entry.changed) continue;
        const run = runs[runs.length - 1];
        if (run && run[run.length - 1].cueIndex === entry.cueIndex - 1) {
            run.push(entry);
        } else {
            runs.push([entry]);
        }
    }
    if (!runs.length && !retimed && !respoken) return { segments: source, changed: false };

    type Entry = { word: Word; group: number; speaker: string | undefined };
    const patches: { start: number; count: number; words: Entry[] }[] = [];

    for (const run of runs) {
        const a = run[0].from;
        const b = run[run.length - 1].to;
        // Edited tokens remember their displayed cue for the speaker, its
        // destination source group so moved words stay where they were put,
        // and whether they lead it for the spacing rule. The display-to-source
        // index mapping only exists when the token counts align.
        let lastGroup: number | undefined;
        const edited = run.flatMap(entry => {
            const destGroup = aligned
                ? entry.to > entry.from
                    ? homeGroup(entry.cueIndex)
                    : (lastGroup ?? sourceWords[a]?.group ?? sourceWords[a - 1]?.group ?? 0)
                : 0;
            lastGroup = destGroup;
            return tokenize(normalize(entry.cue.text)).map((token, index) => ({
                text: token,
                speaker: entry.cue.speaker_id,
                destGroup,
                firstOfCue: index === 0,
            }));
        });
        const runWords = run.flatMap(entry => entry.words);
        const runFrom = runWords.length ? Number(runWords[0].start) : Number(run[0].cue.start);
        const runTo = runWords.length ? Number(runWords[runWords.length - 1].end) : Number(run[run.length - 1].cue.end);

        if (aligned) {
            const displayTokens = run.flatMap(entry => entry.tokens);
            const matches = matchWords(displayTokens, edited.map(token => token.text));
            const anchors = Array.from(matches, ([next, previous]) => ({ next, previous: a + previous }));
            // When an insertion has no silence available, borrow the neighbouring
            // word's span. Preserve its source spelling, but estimate the new timing.
            for (let index = 0; index <= anchors.length;) {
                const left = anchors[index - 1];
                const right = anchors[index];
                const nextStart = left ? left.next + 1 : 0;
                const nextEnd = right ? right.next : edited.length;
                const from = left ? Number(sourceWords[left.previous].word.end) : runFrom;
                const to = right ? Number(sourceWords[right.previous].word.start) : runTo;
                if (nextEnd > nextStart && to <= from && anchors.length) {
                    anchors.splice(right ? index : index - 1, 1);
                    index = Math.max(0, index - 1);
                } else {
                    index++;
                }
            }
            const replacements: Entry[] = [];
            for (let index = 0; index < edited.length; index++) {
                const token = edited[index];
                const matched = matches.get(index);
                if (matched !== undefined) {
                    const source = sourceWords[a + matched];
                    const word = { ...source.word };
                    if (usesSpaces && !token.firstOfCue && !/^\s/.test(word.word)) {
                        word.word = ` ${word.word}`;
                    }
                    replacements.push({ word, group: token.destGroup, speaker: token.speaker });
                } else {
                    replacements.push({
                        word: { word: `${usesSpaces ? ' ' : ''}${token.text}`, start: runFrom, end: runFrom, line_number: 0 } as Word,
                        group: token.destGroup,
                        speaker: token.speaker,
                    });
                }
            }
            for (let index = 0; index <= anchors.length; index++) {
                const left = anchors[index - 1];
                const right = anchors[index];
                const fromIndex = left ? left.next + 1 : 0;
                const toIndex = right ? right.next : edited.length;
                const fromTime = left ? Number(sourceWords[left.previous].word.end) : runFrom;
                const toTime = right ? Number(sourceWords[right.previous].word.start) : runTo;
                const weight = edited.slice(fromIndex, toIndex).reduce((sum, token) => sum + Array.from(token.text).length, 0);
                let consumed = 0;
                for (let next = fromIndex; next < toIndex; next++) {
                    replacements[next].word.start = fromTime + (toTime - fromTime) * consumed / weight;
                    consumed += Array.from(edited[next].text).length;
                    replacements[next].word.end = fromTime + (toTime - fromTime) * consumed / weight;
                }
                if (right) {
                    const original = sourceWords[right.previous].word;
                    replacements[right.next].word.start = original.start;
                    replacements[right.next].word.end = original.end;
                }
            }
            patches.push({ start: a, count: b - a, words: replacements });
        } else {
            // Older formatter versions may have used a different token count.
            // Replace every source word this run owns, including a later
            // contiguous run, and leave words owned by another caption in place.
            const runCues = new Set(run.map(entry => entry.cueIndex));
            const owned = sourceWords.map((_, index) => index).filter(index => runCues.has(owner[index]));
            const spans: { start: number; end: number }[] = [];
            for (const index of owned) {
                const span = spans[spans.length - 1];
                if (span && span.end === index) span.end = index + 1;
                else spans.push({ start: index, end: index + 1 });
            }
            let start = spans[0]?.start ?? -1;
            let count = spans[0] ? spans[0].end - spans[0].start : 0;
            if (start < 0) {
                const insertAt = sourceWords.findIndex(entry => Number(entry.word.start) >= runFrom);
                start = insertAt >= 0 ? insertAt : sourceWords.length;
            }
            for (const span of spans.slice(1)) {
                patches.push({ start: span.start, count: span.end - span.start, words: [] });
            }
            const group = sourceWords[start]?.group ?? sourceWords[start - 1]?.group ?? 0;
            const weight = edited.reduce((sum, token) => sum + Array.from(token.text).length, 0);
            let consumed = 0;
            const replacements = edited.map(token => {
                const word = {
                    word: `${usesSpaces ? ' ' : ''}${token.text}`,
                    start: weight ? runFrom + (runTo - runFrom) * consumed / weight : runFrom,
                    end: runFrom,
                    line_number: 0,
                } as Word;
                consumed += Array.from(token.text).length;
                word.end = weight ? runFrom + (runTo - runFrom) * consumed / weight : runFrom;
                return { word, group, speaker: token.speaker };
            });
            patches.push({ start, count, words: replacements });
        }
    }

    for (const patch of patches.sort((x, y) => y.start - x.start)) {
        sourceWords.splice(patch.start, patch.count, ...patch.words);
    }
    const segments: Subtitle[] = [];
    let previousGroup: number | undefined;
    let previousSpeaker: string | undefined;
    for (const entry of sourceWords) {
        const previous = segments[segments.length - 1];
        if (previous && entry.group === previousGroup && entry.speaker === previousSpeaker) {
            previous.words.push(entry.word);
            previous.end = entry.word.end;
        } else {
            segments.push({ id: segments.length, start: entry.word.start, end: entry.word.end,
                text: '', words: [entry.word], speaker_id: entry.speaker });
        }
        previousGroup = entry.group;
        previousSpeaker = entry.speaker;
    }
    for (const cue of segments) {
        cue.text = cue.words.map((word, index) =>
            `${index > 0 && usesSpaces && /^\s/.test(word.word) ? ' ' : ''}${word.word.trim()}`,
        ).join('');
    }
    return { segments, changed: true };
}
