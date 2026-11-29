import { useTranslation } from "react-i18next";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { SpeakerEditor, SpeakerSwatch } from "@/components/speakers/speaker-editor";
import type { Speaker, Track } from "@/types";

/**
 * Speakers as a wrapping row of chips rather than a stack of forms. Each chip
 * opens the same editor the Speakers tab uses, so a speaker is edited the
 * same way wherever it is reached.
 */
export function SpeakerChips({
  speakers,
  onSpeakerChange,
  tracks,
}: {
  speakers: Speaker[];
  onSpeakerChange: (index: number, speaker: Speaker) => void;
  tracks?: Track[];
}) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-wrap gap-1.5">
      {speakers.map((speaker, index) => (
        <Popover key={index}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="flex max-w-full items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-xs transition-colors hover:bg-muted/60"
            >
              <SpeakerSwatch speaker={speaker} />
              <span className="min-w-0 truncate">
                {speaker.name || t("subtitles.unknownSpeaker")}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-[300px] p-3"
            onOpenAutoFocus={(e) => e.preventDefault()}
          >
            <SpeakerEditor
              speaker={speaker}
              onChange={(updated) => onSpeakerChange(index, updated)}
              tracks={tracks}
            />
          </PopoverContent>
        </Popover>
      ))}
    </div>
  );
}
