/**
 * A name for each export that no other export in the same folder has, so a
 * batch of files with the same name (from different folders) can't overwrite
 * one another: "interview.srt", then "interview (2).srt".
 */
export function uniqueExportName(baseName: string, extension: string, taken: Set<string>): string {
  let candidate = `${baseName}.${extension}`;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    candidate = `${baseName} (${n}).${extension}`;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}
