import * as React from "react";
import { Filter, FilterX } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Divider, IconButton, Label, Readout, Slab } from "@/components/kit";
import { useActiveEditor } from "@/components/shared/editor-picker";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { useTranscriptionRun } from "@/contexts/TranscriptionRunContext";
import { speakerIdBase, speakerIndexOf } from "@/utils/speaker-label";
import { speakerRowId, useWorkspaceStore } from "@/stores/workspace-store";
import type { Speaker } from "@/types";
import { SpeakerEditor } from "@/components/shared/speaker-editor";

function formatTime(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Black or white, whichever reads better on a caption fill colour. */
function textOn(hex: string) {
  const n = Number.parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#161616" : "#ffffff";
}

/** A speaker's line as their captions will look: plain, filled or outlined. */
function StyledLine({ speaker, text }: { speaker: Speaker; text: string }) {
  const color = speaker.color || "#ffffff";
  const style: React.CSSProperties =
    speaker.style === "Fill"
      ? { background: color, color: textOn(color), padding: "4px 14px", borderRadius: 10 }
      : speaker.style === "Outline"
        ? { color: "hsl(var(--slab))", WebkitTextStroke: `1.5px ${color}`, paintOrder: "stroke fill" }
        : {};
  return (
    <span
      className="text-center text-[20px] font-medium leading-snug tracking-tight"
      style={{ ...style, boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" }}
    >
      {text}
    </span>
  );
}

/**
 * The open transcript's speakers. The card on top previews and edits one
 * speaker's caption style on their first line; the cards underneath pick
 * which speaker, show how many subtitles each has, and filter the list.
 */
export function SpeakersSection() {
  const { t } = useTranslation();
  const { speakers, subtitles, updateSpeakers } = useSubtitleDocument();
  const { timelineInfo } = useTranscriptionRun();
  const { active: activeEditor } = useActiveEditor();
  const speakerFilter = useWorkspaceStore((s) => s.speakerFilter);
  const setSpeakerFilter = useWorkspaceStore((s) => s.setSpeakerFilter);
  const expandedRow = useWorkspaceStore((s) => s.expandedRow);
  const revealSpeaker = useWorkspaceStore((s) => s.revealSpeaker);

  // A speaker's track only matters when there is a timeline to send to.
  const tracks = activeEditor?.connected ? timelineInfo?.outputTracks : undefined;

  const { counts, firstLines } = React.useMemo(() => {
    const base = speakerIdBase(subtitles);
    const counts = new Array<number>(speakers.length).fill(0);
    const firstLines: ({ text: string; start: number } | undefined)[] = new Array(speakers.length);
    for (const subtitle of subtitles) {
      if (!subtitle.speaker_id) continue;
      const index = speakerIndexOf(subtitle.speaker_id, speakers.length, base);
      counts[index]++;
      if (!firstLines[index]) firstLines[index] = { text: subtitle.text, start: subtitle.start };
    }
    return { counts, firstLines };
  }, [subtitles, speakers.length]);

  // A speaker opened from elsewhere (its dot in the subtitle list) arrives as
  // the pane's open row.
  const openIndex = speakers.findIndex((_, index) => expandedRow === speakerRowId(index));
  const selected = openIndex >= 0 ? openIndex : 0;
  const speaker = speakers[selected];
  if (!speaker) return null;

  const nameOf = (index: number) => speakers[index].name || t("subtitles.speakerLabel", { number: index + 1 });
  const first = firstLines[selected];
  const isFiltered = speakerFilter === selected;
  const filterLabel = isFiltered ? t("workspace.speakers.showAll") : t("workspace.speakers.showOnly");

  const handleChange = (updated: Speaker) => {
    const next = [...speakers];
    next[selected] = updated;
    void updateSpeakers(next);
  };

  return (
    <>
      <Slab data-region="setup-speakers" className="flex shrink-0 flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-3 pl-4 pr-3 pt-3">
          <Label dotColor={speaker.color || undefined} dot={speaker.color ? undefined : "off"} className="min-w-0">
            <span className="truncate">
              {nameOf(selected)}
              {first && ` · ${formatTime(first.start)}`}
            </span>
          </Label>
          <IconButton
            label={`${filterLabel}: ${nameOf(selected)}`}
            size="sm"
            aria-pressed={isFiltered}
            variant={isFiltered ? "ink" : "default"}
            onClick={() => setSpeakerFilter(isFiltered ? null : selected)}
          >
            {isFiltered ? <FilterX size={13} aria-hidden="true" /> : <Filter size={13} aria-hidden="true" />}
          </IconButton>
        </div>
        <div className="flex min-h-[120px] items-center justify-center px-5 py-3">
          <StyledLine speaker={speaker} text={first?.text ?? nameOf(selected)} />
        </div>
        <Divider />
        <div className="p-4">
          <SpeakerEditor speaker={speaker} onChange={handleChange} tracks={tracks} />
        </div>
      </Slab>

      <div className="grid shrink-0 grid-cols-2 gap-2">
        {speakers.map((item, index) => (
          <button
            key={index}
            type="button"
            aria-current={index === selected || undefined}
            onClick={() => revealSpeaker(index)}
            className="k-slab flex flex-col gap-3 rounded-[18px] p-3.5 text-left transition-colors hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))]"
          >
            <Label
              strong
              dotColor={item.color || undefined}
              dot={item.color ? undefined : "off"}
              className="min-w-0"
            >
              <span className="truncate">{nameOf(index)}</span>
            </Label>
            <span className="flex items-baseline gap-2">
              <Readout size={28} aria-hidden="true">
                {counts[index] ?? 0}
              </Readout>
              <span className="sr-only">{t("workspace.speakers.cueCount", { count: counts[index] ?? 0 })}</span>
              {speakerFilter === index && <Filter size={13} aria-hidden="true" className="text-muted-foreground" />}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
