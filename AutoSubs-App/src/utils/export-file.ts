import type { Speaker, Subtitle } from "../types";
import { generateSrt } from "./srt-utils.ts";
import { generateTranscriptTxt } from "./transcript-txt.ts";

/** Export formats offered by the subtitle export menu. */
export type SubtitleExportFormat = "srt" | "srt-speakers" | "srt-colors" | "txt" | "json";

/**
 * Formats whose file body is built straight from cues and speakers. `json`
 * also needs the saved document, so it is written by
 * `writeJsonTranscriptExport` in `./subtitle-export.ts` instead.
 */
export type SubtitleExportTextFormat = Exclude<SubtitleExportFormat, "json">;

export interface SubtitleExportDialogOptions {
  defaultPath: string;
  filters: { name: string; extensions: string[] }[];
}

/** Save-dialog options for one export format. */
export function subtitleExportDialogOptions(
  format: SubtitleExportFormat,
  baseName: string,
): SubtitleExportDialogOptions {
  switch (format) {
    case "srt":
    case "srt-speakers":
    case "srt-colors":
      return {
        defaultPath: `${baseName}.srt`,
        filters: [{ name: "SRT Files", extensions: ["srt"] }],
      };
    case "txt":
      return {
        defaultPath: `${baseName}.txt`,
        filters: [{ name: "Text Files", extensions: ["txt"] }],
      };
    case "json":
      return {
        defaultPath: `${baseName}.json`,
        filters: [{ name: "JSON Files", extensions: ["json"] }],
      };
  }
}

/**
 * Builds the file body for an srt or txt export. Only `srt-speakers` prefixes
 * cues with speaker names and only `srt-colors` wraps them in the speaker's
 * `<font color>` (which Resolve imports as per-subtitle styling); plain `srt`
 * stays caption text only, and `txt` is the speaker-grouped transcript.
 */
export function buildSubtitleExportContent(
  format: SubtitleExportTextFormat,
  subtitles: Subtitle[],
  speakers: Speaker[],
  continuousCaptions = false,
): string {
  return format === "txt"
    ? generateTranscriptTxt(subtitles, speakers)
    : generateSrt(subtitles, {
        includeSpeakerLabels: format === "srt-speakers",
        colorBySpeaker: format === "srt-colors",
        speakers,
        continuousCaptions,
      });
}

/** Build the same plain SRT used by file export and choose Adobe's import path. */
export async function buildAdobeSrtExport(
  documentPath: string,
  subtitles: Subtitle[],
  { continuousCaptions, premiere }: { continuousCaptions: boolean; premiere: boolean },
): Promise<{ path: string; content: string }> {
  const content = buildSubtitleExportContent("srt", subtitles, [], continuousCaptions);
  let suffix = ".srt";
  if (continuousCaptions && premiere) {
    // Premiere may reuse a project item by filename. A new revision needs its
    // own path so reformatting cannot change media from an earlier send.
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
    const revision = Array.from(new Uint8Array(digest, 0, 8), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    suffix = `-${revision}.srt`;
  }
  return { path: documentPath.replace(/\.json$/, suffix), content };
}
