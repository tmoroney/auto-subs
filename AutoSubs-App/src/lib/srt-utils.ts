import type { Speaker, Subtitle } from "../types";
import { speakerCueColor, speakerIdBase, srtCueSpeakerLabel } from "./speaker-label.ts";

export interface GenerateSrtOptions {
    /** When true, prefix each cue that has an identified speaker. Defaults to plain text. */
    includeSpeakerLabels?: boolean;
    /** When true, wrap each cue in `<font color>` with its speaker's colour. */
    colorBySpeaker?: boolean;
    speakers?: Speaker[];
    mediaEnd?: number;
}

const MIN_DURATION = 0.4; // 400ms minimum duration for readability

function srtMilliseconds(seconds: number, origin = 0, round = Math.floor): number {
    const milliseconds = (seconds - origin) * 1000;
    // Subtracting a negative timeline offset can lose precision even near zero.
    const tolerance = Number.EPSILON * (Math.abs(milliseconds) + Math.abs(origin) * 1000);
    return round(milliseconds + tolerance);
}

function recordingLimits(cues: Subtitle[], mediaEnd: number, origin: number): number[] {
    const eof = srtMilliseconds(mediaEnd, origin);
    const roundedEnd = srtMilliseconds(mediaEnd, origin, Math.round);
    const limits = new Array<number>(cues.length);
    let next = Infinity;
    for (let i = cues.length - 1; i >= 0; i--) {
        const end = srtMilliseconds(Number(cues[i].end), origin);
        // The engine rounds to the nearest millisecond. Preserve later manual edits.
        const limit = end > roundedEnd ? end : eof;
        // Reserve one printable millisecond for each following cue, even in a run of overlaps.
        next = Math.min(limit, next - 1);
        limits[i] = next;
    }
    return limits;
}

function overlapAdjustedEndMs(startMs: number, endMs: number, limitMs: number, next?: Subtitle): number {
    if (endMs > startMs) return endMs;

    // Restore readability after an overlap consumes the whole cue.
    const nextStartMs = next ? srtMilliseconds(Number(next.start)) : Infinity;
    const paddedEndMs = Math.min(startMs + srtMilliseconds(MIN_DURATION), nextStartMs, limitMs);
    return paddedEndMs > startMs ? paddedEndMs : startMs + 1;
}

export function formatTimecode(seconds: number): string {
    const safeSeconds = typeof seconds === "number" && !isNaN(seconds) ? Math.max(0, seconds) : 0;
    const totalMs = srtMilliseconds(safeSeconds);
    const ms = totalMs % 1000;
    const total = Math.floor(totalMs / 1000);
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
    const sanitized = (JSON.parse(JSON.stringify(subtitles)) as any[]).filter(
        sub => sub && typeof sub === 'object' && 'start' in sub && 'end' in sub
    ) as Subtitle[];

    // Guard against negative timeline offsets: if any cue starts before 0, shift the
    // whole set so the earliest start becomes 0. This keeps SRT valid while preserving
    // relative timing. SRT cannot represent negative timecodes.
    const numericStarts = sanitized.map(sub => Number(sub.start)).filter(v => !isNaN(v));
    const minStart = numericStarts.length > 0 ? Math.min(0, ...numericStarts) : 0;
    const limits = typeof options?.mediaEnd === 'number' && Number.isFinite(options.mediaEnd)
        ? recordingLimits(sanitized, options.mediaEnd, minStart)
        : undefined;
    if (minStart < 0) {
        for (const sub of sanitized) {
            sub.start = srtMilliseconds(Number(sub.start), minStart) / 1000;
            sub.end = srtMilliseconds(Number(sub.end), minStart) / 1000;
        }
    }

    // 1. Enforce minimum duration and fix overlaps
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

        const previous = sanitized[i - 1];
        if (limits) {
            const previousMs = previous ? srtMilliseconds(Number(previous.end)) : -1;
            const endMs = Math.min(srtMilliseconds(end), limits[i]);
            // Prefer a gap for Premiere, but never spend the cue's last millisecond on it.
            const earliest = previousMs + (previousMs + 1 < endMs ? 1 : 0);
            const startMs = Math.min(Math.max(srtMilliseconds(start), earliest), limits[i] - 1);
            start = startMs / 1000;
            end = overlapAdjustedEndMs(startMs, endMs, limits[i], sanitized[i + 1]) / 1000;
        } else if (previous && start <= Number(previous.end)) {
            start = Number(previous.end) + 0.001;
            if (end < start) end = start + MIN_DURATION;
        }

        sanitized[i].start = start;
        sanitized[i].end = end;
    }

    const includeSpeakerLabels = options?.includeSpeakerLabels === true;
    const colorBySpeaker = options?.colorBySpeaker === true;
    const speakers = options?.speakers ?? [];
    const idBase = speakerIdBase(sanitized);

    return sanitized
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

            return `${i + 1}\n${formatTimecode(start)} --> ${formatTimecode(end)}\n${text}\n`;
        })
        .filter(Boolean) // Remove any empty strings from invalid entries
        .join("\n");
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
