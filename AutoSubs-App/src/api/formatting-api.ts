import { invoke } from "@tauri-apps/api/core";
import type { Subtitle, FormattingOptions, BackendSegment, CensorStyle } from "@/types";
import type { CaptionStyles } from "@/lib/format-presets";

/**
 * Convert frontend Subtitle format to backend segment format.
 */
export function subtitleToBackendSegment(subtitle: Subtitle): BackendSegment {
    return {
        start: subtitle.start,
        end: subtitle.end,
        text: subtitle.text,
        speaker_id: subtitle.speaker_id,
        words: subtitle.words?.map(w => ({
            word: w.word,
            // Imported SRTs used to persist interpolated timings as strings.
            // Coerce so reformat_subtitles always receives f64 values.
            start: Number(w.start),
            end: Number(w.end),
            probability: w.probability,
        })),
    };
}

/**
 * Convert backend segment format to frontend Subtitle format.
 */
function backendSegmentToSubtitle(segment: BackendSegment, id: number): Subtitle {
    // Compute line_number for each word based on newlines in the segment text.
    // The Rust backend joins multi-line cues with '\n', so we walk the text to
    // figure out which line each word belongs to.
    const lines = segment.text.split('\n');
    const wordLineMap: number[] = [];
    if (segment.words) {
        let wordIdx = 0;
        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
            const lineWords = lines[lineNum].trim().split(/\s+/).filter(Boolean);
            for (let i = 0; i < lineWords.length && wordIdx < segment.words.length; i++) {
                wordLineMap.push(lineNum);
                wordIdx++;
            }
        }
        // If there are remaining words (edge case), assign them to the last line
        while (wordLineMap.length < segment.words.length) {
            wordLineMap.push(lines.length - 1);
        }
    }

    return {
        id,
        start: segment.start,
        end: segment.end,
        text: segment.text,
        speaker_id: segment.speaker_id,
        words: segment.words?.map((w, i) => ({
            word: w.word,
            start: w.start,
            end: w.end,
            probability: w.probability,
            line_number: wordLineMap[i] ?? 0,
        })) ?? [],
    };
}

/**
 * Reformat subtitles using the Rust formatting engine.
 * This allows changing formatting options (CPL, max lines, etc.) without re-transcribing.
 * 
 * @param subtitles - The subtitles to reformat
 * @param options - Formatting options to apply
 * @returns Reformatted subtitles
 */
export async function reformatSubtitles(
    subtitles: Subtitle[],
    options: FormattingOptions
): Promise<Subtitle[]> {
    // Convert to backend format
    const segments: BackendSegment[] = subtitles.map(subtitleToBackendSegment);

    // Call the Rust backend
    const reformatted = await invoke<BackendSegment[]>("reformat_subtitles", {
        segments,
        options,
    });

    // Convert back to frontend format
    return reformatted.map((seg, idx) => backendSegmentToSubtitle(seg, idx));
}

/**
 * Resolved max characters per line for each density preset in a language
 * ("auto" uses the Latin profile), for showing real numbers in the UI.
 */
/**
 * What each caption style resolves to for `lang`. With a transcript's `text`,
 * the formatter finds the script as it does when laying it out, so "auto"
 * gives the values that transcript uses; without text, "auto" gives Latin's.
 */
export async function getCaptionStyles(lang: string | undefined, text?: string): Promise<CaptionStyles> {
    return invoke("caption_styles", { lang, text });
}

export async function getDensityCharLimits(lang: string): Promise<{
    less: number;
    standard: number;
    more: number;
}> {
    return invoke("density_char_limits", { lang });
}

/**
 * Get default formatting options based on current settings.
 */
export function getDefaultFormattingOptions(settings: {
    maxLinesPerSubtitle: number;
    language: string;
    textDensity?: "less" | "standard" | "more" | "single" | "custom";
    customMaxCharsPerLine?: number;
    customMaxWordsPerLine?: number;
    customDensityUnit?: "chars" | "words";
    textCase?: "none" | "uppercase" | "lowercase" | "titlecase";
    removePunctuation?: boolean;
    enableCensor?: boolean;
    censoredWords?: string[];
    censorStyle?: CensorStyle;
}): FormattingOptions {
    const options: FormattingOptions = {
        maxLines: settings.maxLinesPerSubtitle,
        textDensity: settings.textDensity ?? "standard",
        language: settings.language,
        textCase: settings.textCase ?? "none",
        removePunctuation: settings.removePunctuation ?? false,
        censoredWords: settings.enableCensor ? (settings.censoredWords ?? []) : [],
        censorStyle: settings.censorStyle ?? "middle",
    };
    
    // Custom density sends only the active unit's limit.
    if (settings.textDensity === "custom") {
        if (settings.customDensityUnit === "words" && settings.customMaxWordsPerLine !== undefined) {
            options.customMaxWordsPerLine = settings.customMaxWordsPerLine;
        } else if (settings.customMaxCharsPerLine !== undefined) {
            options.customMaxCharsPerLine = settings.customMaxCharsPerLine;
        }
    }
    
    return options;
}
