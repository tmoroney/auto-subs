import type { Speaker, Subtitle } from "../types";
import { speakerCueColor, speakerIdBase, srtCueSpeakerLabel } from "./speaker-label.ts";

export interface GenerateSrtOptions {
    /** When true, prefix each cue that has an identified speaker. Defaults to plain text. */
    includeSpeakerLabels?: boolean;
    /** When true, wrap each cue in `<font color>` with its speaker's colour. */
    colorBySpeaker?: boolean;
    speakers?: Speaker[];
    /** Extend finished cues to the next start without changing the saved timings. */
    continuousCaptions?: boolean;
}

export function formatTimecode(seconds: number, roundMilliseconds = false): string {
    const safeSeconds = typeof seconds === "number" && !isNaN(seconds) ? Math.max(0, seconds) : 0;
    const rounded = Math.round(safeSeconds * 1000);
    const ms = roundMilliseconds ? rounded % 1000 : Math.floor((safeSeconds % 1) * 1000);
    const total = roundMilliseconds ? Math.floor(rounded / 1000) : Math.floor(safeSeconds);
    const s = total % 60;
    const m = Math.floor((total / 60) % 60);
    const h = Math.floor(total / 3600);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function generateSrt(subtitles: Subtitle[], options?: GenerateSrtOptions): string {
    console.log('Generating SRT from subtitles:', subtitles);

    if (!subtitles || !Array.isArray(subtitles)) {
        console.error('Invalid subtitles input:', subtitles);
        throw new Error('Subtitles must be an array');
    }

    // Deep clone and filter out invalid/malformed entries upfront
    const copied = (JSON.parse(JSON.stringify(subtitles)) as any[]).filter(
        sub => sub && typeof sub === 'object' && 'start' in sub && 'end' in sub
    ) as Subtitle[];
    const idBase = speakerIdBase(copied);
    const continuousCaptions = options?.continuousCaptions === true;
    // Measure gaps between exportable cues so an empty cue cannot hide a gap.
    const sanitized = continuousCaptions ? copied.filter(sub => {
        const start = Number(sub.start);
        const end = Number(sub.end);
        return sub.start != null && sub.end != null && !!String(sub.text ?? '').trim() &&
            Number.isFinite(start) && Number.isFinite(end) && end >= start;
    }) : copied;

    // Guard against negative timeline offsets: if any cue starts before 0, shift the
    // whole set so the earliest start becomes 0. This keeps SRT valid while preserving
    // relative timing. SRT cannot represent negative timecodes.
    const numericStarts = sanitized.map(sub => Number(sub.start)).filter(v => !isNaN(v));
    const minStart = numericStarts.length > 0 ? Math.min(0, ...numericStarts) : 0;
    if (minStart < 0) {
        for (const sub of sanitized) {
            sub.start = Number(sub.start) - minStart;
            sub.end = Number(sub.end) - minStart;
        }
    }

    if (continuousCaptions) {
        applyContinuousTiming(sanitized);
    } else {
        applyDefaultSrtTiming(sanitized);
    }

    // A duplicate or out-of-order start can leave a cue with no display time.
    // SRT cannot represent that cue without moving a speech-aligned start.
    const exportable = continuousCaptions ? sanitized.filter(sub =>
        Math.round(Number(sub.end) * 1000) > Math.round(Number(sub.start) * 1000)
    ) : sanitized;
    const includeSpeakerLabels = options?.includeSpeakerLabels === true;
    const colorBySpeaker = options?.colorBySpeaker === true;
    const speakers = options?.speakers ?? [];

    return exportable
        .map((sub, i) => {
            const start = Number(sub.start);
            const end = Number(sub.end);
            let text = sub.text !== undefined ? String(sub.text).trim() : '';

            if (includeSpeakerLabels && text) {
                const label = srtCueSpeakerLabel(sub.speaker_id, speakers, idBase);
                if (label) {
                    text = `${label}: ${text}`;
                }
            }

            if (isNaN(start) || isNaN(end) || !text) {
                return ''; // Skip invalid or empty entries
            }

            const color = colorBySpeaker ? speakerCueColor(sub.speaker_id, speakers, idBase) : null;
            if (color) {
                text = `<font color="${color}">${text}</font>`;
            }

            return `${i + 1}\n${formatTimecode(start, continuousCaptions)} --> ${formatTimecode(end, continuousCaptions)}\n${text}\n`;
        })
        .filter(Boolean) // Remove any empty strings from invalid entries
        .join("\n");
}

function applyContinuousTiming(subtitles: Subtitle[]): void {
    if (subtitles.length < 2) return;

    let nextStart = Number(subtitles[subtitles.length - 1].start);
    for (let i = subtitles.length - 2; i >= 0; i--) {
        const cue = subtitles[i];
        const start = Number(cue.start);
        cue.end = Math.max(start, nextStart);
        // An imported cue can be out of order. Use the earliest following
        // start to avoid overlapping any later cue in the document.
        nextStart = Math.min(nextStart, start);
    }
}

function applyDefaultSrtTiming(sanitized: Subtitle[]): void {
    const MIN_DURATION = 0.4; // 400ms minimum duration for readability

    for (let i = 0; i < sanitized.length; i++) {
        let current = sanitized[i];
        let start = Number(current.start);
        let end = Number(current.end);

        if (isNaN(start) || isNaN(end)) continue;

        // Enforce minimum duration
        if (end - start < MIN_DURATION) {
            let needed = MIN_DURATION - (end - start);

            // Try to expand backward into previous gap
            let prevEnd = i > 0 ? Number(sanitized[i - 1].end) : 0;
            let availableBackward = start - prevEnd;
            if (availableBackward > 0) {
                let expandBackward = Math.min(needed, availableBackward);
                start -= expandBackward;
                needed -= expandBackward;
            }

            // Try to expand forward into next gap
            if (needed > 0) {
                let nextStart = i < sanitized.length - 1 ? Number(sanitized[i + 1].start) : end + needed;
                let availableForward = nextStart - end;
                if (availableForward > 0) {
                    let expandForward = Math.min(needed, availableForward);
                    end += expandForward;
                }
            }
        }

        // Prevent exact overlaps (SRT importers like Premiere prefer a small gap)
        if (i > 0) {
            let prevEnd = Number(sanitized[i - 1].end);
            if (start <= prevEnd) {
                start = prevEnd + 0.001; // Push it forward to create a 1ms gap
                if (end < start) end = start + MIN_DURATION; // Ensure valid duration
            }
        }

        sanitized[i].start = start;
        sanitized[i].end = end;
    }
}

const SRT_TIMESTAMP =
    /^(\d{2}:\d{2}:\d{2},\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2},\d{3})$/;

// Normalize Windows (CRLF) and old-Mac (CR) line endings so cue boundaries
// and in-cue line breaks parse the same way on every platform.
export function normalizeSrtLineEndings(srtData: string): string {
    return srtData.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

// --- Helper function for robust SRT parsing ---
export function parseSrt(srtData: string) {
    const normalized = normalizeSrtLineEndings(srtData).trim();
    if (!normalized) {
        return [];
    }

    const blocks = normalized.split(/\n{2,}/);
    const segments: { id: string; start: number; end: number; text: string }[] = [];
    let idx = 0;

    for (const block of blocks) {
        const lines = block.split("\n");
        if (lines.length === 0) continue;

        let lineIndex = 0;
        // Cue index is optional; some exporters omit it or put the timestamp first.
        if (/^\d+$/.test(lines[0].trim())) {
            lineIndex = 1;
        }

        const timestampLine = lines[lineIndex]?.trim() ?? "";
        const match = timestampLine.match(SRT_TIMESTAMP);
        if (!match) continue;

        const text = lines
            .slice(lineIndex + 1)
            .map((line) => line.trimEnd())
            .join("\n")
            .trim();
        if (!text) continue;
        segments.push({
            id: idx.toString(),
            start: srtTimeToSeconds(match[1]),
            end: srtTimeToSeconds(match[2]),
            text,
        });
        idx++;
    }

    return segments;
}

function srtTimeToSeconds(time: string) {
    const [h, m, sMs] = time.split(':');
    const [s, ms] = sMs.split(',');
    return (
        parseInt(h) * 3600 +
        parseInt(m) * 60 +
        parseInt(s) +
        parseInt(ms) / 1000
    );
}
