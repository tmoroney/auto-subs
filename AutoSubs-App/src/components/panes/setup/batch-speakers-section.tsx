import * as React from "react";
import { FileAudio } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { ExpandableRow } from "@/components/panes/setup/setting-rows";
import { useActiveEditor } from "@/components/shared/editor-picker";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { useTranscriptionRun } from "@/contexts/TranscriptionRunContext";
import { useBatchStore } from "@/stores/batch-store";
import { readSubtitleDocument, updateSubtitleDocument } from "@/utils/file-utils";
import type { Speaker } from "@/types";
import { SpeakerEditor, SpeakerSwatch } from "@/components/shared/speaker-editor";

interface FileSpeakers {
  filename: string;
  name: string;
  speakers: Speaker[];
}

/**
 * Every finished batch file's speakers, grouped under the file they belong
 * to. Speakers are detected per file, so the same voice in two files is two
 * entries; renaming one doesn't rename the other.
 */
export function BatchSpeakersSection({ onOpenFile }: { onOpenFile: (filename: string) => void }) {
  const { t } = useTranslation();
  const { currentSubtitleDocumentFilename, updateSpeakers } = useSubtitleDocument();
  const { timelineInfo } = useTranscriptionRun();
  const { active: activeEditor } = useActiveEditor();
  // Select strings, not objects: a fresh object per read would never compare
  // equal and would re-render forever.
  const doneItemIds = useBatchStore(
    useShallow((s) => s.items.flatMap((item) => (item.status === "done" && item.filename ? [item.id] : []))),
  );
  const files = React.useMemo(() => {
    const items = useBatchStore.getState().items;
    return doneItemIds.flatMap((id) => {
      const item = items.find((i) => i.id === id);
      return item?.filename ? [{ filename: item.filename, name: item.name }] : [];
    });
  }, [doneItemIds]);
  const [groups, setGroups] = React.useState<FileSpeakers[]>([]);
  const tracks = activeEditor?.connected ? timelineInfo?.outputTracks : undefined;
  const fileKey = files.map((f) => f.filename).join("|");

  React.useEffect(() => {
    let cancelled = false;
    void Promise.all(
      files.map(async (file) => ({
        ...file,
        speakers: ((await readSubtitleDocument(file.filename))?.speakers ?? []) as Speaker[],
      })),
    ).then((loaded) => {
      if (!cancelled) setGroups(loaded.filter((group) => group.speakers.length > 0));
    });
    return () => {
      cancelled = true;
    };
    // Reload when the set of finished files changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileKey]);

  const handleChange = (filename: string, index: number, updated: Speaker) => {
    const group = groups.find((g) => g.filename === filename);
    if (!group) return;
    const next = group.speakers.map((speaker, i) => (i === index ? updated : speaker));
    setGroups((current) =>
      current.map((g) => (g.filename === filename ? { ...g, speakers: next } : g)),
    );
    // The open transcript keeps its speakers in memory; update it there so
    // the two copies can't drift. Others are written straight to their file.
    if (filename === currentSubtitleDocumentFilename) void updateSpeakers(next);
    else void updateSubtitleDocument(filename, { speakers: next });
  };

  if (groups.length === 0) {
    return (
      <p className="px-1 py-6 text-center text-sm text-muted-foreground">
        {t("workspace.batch.noSpeakers")}
      </p>
    );
  }

  return (
    <section data-region="setup-speakers" className="flex flex-col gap-3">
      {groups.map((group) => (
        <div key={group.filename} className="flex flex-col gap-1.5">
          {/* The divider names the file and opens it. */}
          <button
            type="button"
            onClick={() => onOpenFile(group.filename)}
            className="flex min-w-0 items-center gap-1.5 px-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <FileAudio className="size-3.5 shrink-0" />
            <span className="truncate">{group.name}</span>
            <span className="h-px min-w-4 flex-1 bg-border" />
          </button>
          <div className="divide-y overflow-hidden rounded-2xl border bg-card">
            {group.speakers.map((speaker, index) => (
              <ExpandableRow
                key={index}
                id={`batch-speaker:${group.filename}:${index}`}
                label={speaker.name || t("subtitles.speakerLabel", { number: index + 1 })}
                leading={<SpeakerSwatch speaker={speaker} />}
              >
                <SpeakerEditor
                  speaker={speaker}
                  onChange={(updated) => handleChange(group.filename, index, updated)}
                  tracks={tracks}
                />
              </ExpandableRow>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
