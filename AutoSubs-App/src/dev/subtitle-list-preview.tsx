import * as React from "react"
import { Slab, Label, PillButton } from "@/components/kit"
import { TranscriptHistoryPopover } from "@/components/shared/transcript-history-popover"
import type { SubtitleDocumentListItem } from "@/lib/file-utils"
import { SubtitleList } from "@/components/panes/subtitles/subtitle-list"
import { SubtitleDocumentContext, type SubtitleDocumentContextType } from "@/contexts/SubtitleDocumentContext"
import type { Speaker, Subtitle } from "@/types"
import { EditorConnectCardView, type Editor, type EditorInfo } from "@/components/shared/editor-picker"

const LINES = [
  "Have you heard of transhumanism?",
  "If not, we believe",
  "that you should have.",
  "For us, transhumanism is of the utmost",
  "importance to the evolution of",
  "humanity and the",
  "continual growth of the",
  "human race, due to the present,",
]

const SPEAKERS: Speaker[] = [
  { name: "Ada", style: "Fill", color: "#3b82f6", sample: { start: 0, end: 1 } },
  { name: "", style: "Outline", color: "#f59e0b", sample: { start: 2, end: 3 } },
]

const HISTORY = Array.from({ length: 260 }, (_, i) => ({
  filename: i === 2 ? "sample.json" : `transcript-${i}.json`,
  displayName: `Interview take ${i + 1}.wav`,
  createdAt: new Date(2026, 10, 30 - (i % 28), 9 + (i % 9)),
})) as unknown as SubtitleDocumentListItem[]

function sampleSubtitles(): Subtitle[] {
  return Array.from({ length: 400 }, (_, id) => {
    const text = LINES[id % LINES.length]
    const start = id * 2.2
    return {
      id,
      start,
      end: start + 2,
      text,
      speaker_id: String(id % 3 === 2 ? 2 : 1),
      words: text.split(" ").map((word, i, all) => ({
        word: i ? ` ${word}` : word,
        start: start + (2 * i) / all.length,
        end: start + (2 * (i + 1)) / all.length,
        line_number: 0,
      })),
    } as Subtitle
  })
}

/** The transcript list with 400 sample captions, for checking scrolling and editing without Tauri. */
export function SubtitleListPreview() {
  const [subtitles, setSubtitles] = React.useState(sampleSubtitles)
  const value = React.useMemo(
    () =>
      ({
        subtitles,
        speakers: SPEAKERS,
        currentSubtitleDocumentFilename: "sample.json",
        subtitleLanguage: "en",
        reformatGeneration: 0,
        updateSubtitles: async (next: Subtitle[]) => setSubtitles(next),
      }) as unknown as SubtitleDocumentContextType,
    [subtitles],
  )
  return (
    <Slab data-region="kit-subtitle-list" className="flex h-[560px] flex-col overflow-hidden">
      <SubtitleDocumentContext.Provider value={value}>
      <div className="flex items-center justify-between border-b px-5 py-2">
        <Label>Subtitle list · 400 sample captions</Label>
        <TranscriptHistoryPopover
          subtitleDocuments={HISTORY}
          isLoading={false}
          onTranscriptOpen={() => {}}
          onRefresh={async () => {}}
          trigger={<PillButton variant="outline" size="sm">History · 260</PillButton>}
        />
      </div>
        <div className="relative z-0 min-h-0 flex-1 overflow-y-auto">
          <SubtitleList onJumpToTime={async () => {}} />
        </div>
      </SubtitleDocumentContext.Provider>
    </Slab>
  )
}

const noop = async () => {}

/** The editor card and its menu, with Resolve chosen but not connected. */
export function EditorCardPreview() {
  const [selected, setSelected] = React.useState<Editor>("davinci")
  const editors: Record<Editor, EditorInfo> = {
    davinci: {
      productName: "DaVinci Resolve", logo: "/davinci-resolve-logo.png", connected: false,
      description: "Workspace Scripts integration", connectedText: "Connected", disconnectedText: "Can't connect to timeline",
      helperText: "Open Resolve, then run Workspace → Scripts → AutoSubs.", refresh: noop,
    },
    premiere: {
      productName: "Premiere Pro", logo: "/premiere-logo.png", connected: true, timelineName: "Interview edit v3",
      description: "Adobe extension integration", connectedText: "Connected", disconnectedText: "Disconnected",
      helperText: "AutoSubs can get audio from this sequence.", refresh: noop,
    },
    aftereffects: {
      productName: "After Effects", logo: "/aftereffects-logo.png", connected: false,
      description: "Adobe extension integration", connectedText: "Connected", disconnectedText: "Disconnected",
      helperText: "Open After Effects and the AutoSubs panel.", refresh: noop,
    },
  }
  return (
    <div className="flex h-[420px]">
      <EditorConnectCardView editors={editors} active={editors[selected]} selected={selected} onSelect={setSelected} />
    </div>
  )
}
