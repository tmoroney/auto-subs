import { join } from "@tauri-apps/api/path";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { buildSubtitleExportContent, subtitleExportDialogOptions, type SubtitleExportFormat } from "./export-file";
import { readSubtitleDocument } from "./file-utils";
import { uniqueExportName } from "./export-names";
import {
  canExportSubtitles,
  serializeRawTranscriptExport,
  subtitleDocumentSourceName,
  subtitleExportBaseName,
} from "./subtitle-export";

/**
 * Export several saved transcripts into one folder, each named after its
 * source file. Transcripts that can't be read or have no subtitles are
 * skipped. Returns how many files were written.
 */
export async function exportTranscriptsToFolder(
  format: SubtitleExportFormat,
  filenames: string[],
  folder: string,
): Promise<number> {
  const taken = new Set<string>();
  let written = 0;
  for (const filename of filenames) {
    const document = await readSubtitleDocument(filename);
    const subtitles = document?.segments ?? [];
    if (!document || !canExportSubtitles(subtitles)) continue;
    const speakers = document.speakers ?? [];

    const baseName = subtitleExportBaseName(subtitleDocumentSourceName(document), filename);
    const extension = subtitleExportDialogOptions(format, baseName).filters[0]?.extensions[0] ?? "txt";
    const content =
      format === "json"
        ? serializeRawTranscriptExport({ subtitles, speakers, document })
        : buildSubtitleExportContent(format, subtitles, speakers, document.mediaEnd);

    await writeTextFile(await join(folder, uniqueExportName(baseName, extension, taken)), content);
    written++;
  }
  return written;
}
