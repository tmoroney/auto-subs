import type { Speaker } from "../types";

/** Engine ids are 1-based unless a cue is explicitly numbered from 0. */
export function speakerIdBase(
  subtitles: ReadonlyArray<{ speaker_id?: string | null }>,
): number {
  return subtitles.some((subtitle) => subtitle.speaker_id?.trim() === "0") ? 0 : 1;
}

/**
 * Display name for a speaker id. Custom names win. Otherwise the label is
 * `Speaker N`, matching the plain-text transcript export.
 */
export function resolveSpeakerLabel(
  speakerId: string,
  speakers: Speaker[],
  idBase: number,
): string {
  const numericSpeakerId = Number(speakerId);
  const speakerIndex = Number.isFinite(numericSpeakerId)
    ? numericSpeakerId - idBase
    : -1;
  // Renamed speakers are user input: collapse embedded whitespace so a name
  // cannot inject extra lines into SRT cues or transcript blocks.
  const speakerName =
    speakerIndex >= 0
      ? speakers[speakerIndex]?.name?.replace(/\s+/g, " ").trim()
      : "";

  if (speakerName) {
    return speakerName;
  }

  if (Number.isFinite(numericSpeakerId)) {
    return `Speaker ${numericSpeakerId}`;
  }

  return `Speaker ${speakerId.replace(/\s+/g, " ").trim()}`;
}

/**
 * Text colour for a cue's speaker, or null when the speaker is unknown, has
 * style "None", or has no valid `#RRGGBB` colour.
 */
export function speakerCueColor(
  speakerId: string | undefined,
  speakers: Speaker[],
  idBase: number,
): string | null {
  const id = speakerId?.trim();
  if (!id || id === "?") return null;
  const index = Number(id) - idBase;
  const speaker = Number.isInteger(index) && index >= 0 ? speakers[index] : undefined;
  if (!speaker || (speaker.style !== "Fill" && speaker.style !== "Outline")) return null;
  const color = speaker.color?.trim() ?? "";
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toUpperCase() : null;
}

/**
 * Speaker prefix for one SRT cue. Missing and unknown (`?`) speakers stay
 * unlabeled so a caption file is not filled with placeholder names.
 */
export function srtCueSpeakerLabel(
  speakerId: string | undefined,
  speakers: Speaker[],
  idBase: number,
): string | null {
  const id = speakerId?.trim();
  if (!id || id === "?") return null;
  return resolveSpeakerLabel(id, speakers, idBase);
}

/**
 * Which entry of the speakers list a cue's speaker id refers to. Ids are
 * numbered from `idBase`; mixed or legacy transcripts fall back to the other
 * numbering, then to the first speaker.
 */
export function speakerIndexOf(
  speakerId: string | null | undefined,
  speakerCount: number,
  idBase: number,
): number {
  if (!speakerId) return 0;
  const n = Number(speakerId);
  if (!Number.isFinite(n)) return 0;
  const index = n - idBase;
  if (index >= 0 && index < speakerCount) return index;
  if (n >= 0 && n < speakerCount) return n;
  if (n - 1 >= 0 && n - 1 < speakerCount) return n - 1;
  return 0;
}
