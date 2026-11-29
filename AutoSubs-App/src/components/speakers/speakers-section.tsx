import * as React from "react";
import { Filter, FilterX } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ExpandableRow, SettingsSection } from "@/components/format/setting-rows";
import { useActiveEditor } from "@/components/layout/editor-picker";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { useTranscriptionRun } from "@/contexts/TranscriptionRunContext";
import { cn } from "@/lib/utils";
import { speakerIdBase, speakerIndexOf } from "@/utils/speaker-label";
import { speakerRowId, useWorkspaceStore } from "@/stores/workspace-store";
import type { Speaker } from "@/types";
import { SpeakerEditor, SpeakerSwatch } from "./speaker-editor";

/**
 * The open transcript's speakers. Each opens in place to rename it or change
 * its caption colour, and can narrow the subtitle list to just that speaker.
 */
export function SpeakersSection() {
  const { t } = useTranslation();
  const { speakers, subtitles, updateSpeakers } = useSubtitleDocument();
  const { timelineInfo } = useTranscriptionRun();
  const { active: activeEditor } = useActiveEditor();
  const speakerFilter = useWorkspaceStore((s) => s.speakerFilter);
  const setSpeakerFilter = useWorkspaceStore((s) => s.setSpeakerFilter);

  // A speaker's track only matters when there is a timeline to send to.
  const tracks = activeEditor?.connected ? timelineInfo?.outputTracks : undefined;

  const cueCounts = React.useMemo(() => {
    const base = speakerIdBase(subtitles);
    const counts = new Array<number>(speakers.length).fill(0);
    for (const subtitle of subtitles) {
      if (!subtitle.speaker_id) continue;
      counts[speakerIndexOf(subtitle.speaker_id, speakers.length, base)]++;
    }
    return counts;
  }, [subtitles, speakers.length]);

  const handleChange = (index: number, updated: Speaker) => {
    const next = [...speakers];
    next[index] = updated;
    void updateSpeakers(next);
  };

  return (
    <SettingsSection title={t("subtitles.speakers")}>
      {speakers.map((speaker, index) => {
        const name = speaker.name || t("subtitles.speakerLabel", { number: index + 1 });
        const isFiltered = speakerFilter === index;
        const filterLabel = isFiltered ? t("workspace.speakers.showAll") : t("workspace.speakers.showOnly");
        return (
          <ExpandableRow
            key={index}
            id={speakerRowId(index)}
            label={name}
            leading={<SpeakerSwatch speaker={speaker} />}
            summary={t("workspace.speakers.cueCount", { count: cueCounts[index] ?? 0 })}
            trailing={
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-pressed={isFiltered}
                    aria-label={`${filterLabel}: ${name}`}
                    className={cn("size-7 shrink-0", isFiltered ? "text-primary" : "text-muted-foreground")}
                    onClick={() => setSpeakerFilter(isFiltered ? null : index)}
                  >
                    {isFiltered ? <FilterX className="size-3.5" /> : <Filter className="size-3.5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{filterLabel}</TooltipContent>
              </Tooltip>
            }
          >
            <SpeakerEditor
              speaker={speaker}
              onChange={(updated) => handleChange(index, updated)}
              tracks={tracks}
            />
          </ExpandableRow>
        );
      })}
    </SettingsSection>
  );
}
