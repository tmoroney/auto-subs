import { create } from "zustand";

/**
 * What the right pane is showing. The left pane configures, the right pane
 * holds the input, the run and the result, so this is the one switch that
 * decides the workspace's state.
 */
export type RightView = "source" | "running" | "queue" | "document";

export type LeftTab = "format" | "speakers";
export type LeftSubpage = "models";

/** Which pane is visible when the window is too narrow to show both. */
export type NarrowPane = "left" | "right";

interface WorkspaceStore {
  rightView: RightView;
  /** The open transcript was opened from the batch queue, which it leads back to. */
  documentFromBatch: boolean;
  /** True while the window is too narrow for both panes side by side. */
  isNarrow: boolean;
  narrowPane: NarrowPane;
  /**
   * The left pane's one expanded row (e.g. "censor"). Rows open
   * in place, one at a time, so the pane never turns into a wall of controls.
   */
  expandedRow: string | null;
  /** What the left pane shows while a transcript is open. */
  leftTab: LeftTab;
  selectedSpeakerIndex: number;
  /** Show only this speaker's subtitles (an index into the speakers list). */
  speakerFilter: number | null;
  /** A page that takes over the left pane, reached by drilling in. */
  leftSubpage: LeftSubpage | null;
  /**
   * Where the output settings render while they are open: the left pane's
   * body, so they sit beside the subtitles instead of over them.
   */
  leftPortal: HTMLElement | null;

  /** Back to choosing what to transcribe. */
  showSource: () => void;
  /** A run started: the right pane follows it. */
  showRunning: () => void;
  /** A transcript was produced, opened from History, or imported. */
  showDocument: (options?: { fromBatch?: boolean }) => void;
  /** The batch queue: its files, their progress, and their results. */
  showQueue: () => void;
  setIsNarrow: (isNarrow: boolean) => void;
  setNarrowPane: (pane: NarrowPane) => void;
  setLeftTab: (tab: LeftTab) => void;
  setLeftSubpage: (page: LeftSubpage | null) => void;
  setLeftPortal: (element: HTMLElement | null) => void;
  selectSpeaker: (speakerIndex: number) => void;
  setSpeakerFilter: (speakerIndex: number | null) => void;
  /** Open a speaker's settings in the left pane, e.g. from its dot in the list. */
  revealSpeaker: (speakerIndex: number) => void;
  toggleRow: (row: string) => void;
  collapseRow: () => void;
}

export const useWorkspaceStore = create<WorkspaceStore>((set) => ({
  rightView: "source",
  documentFromBatch: false,
  isNarrow: false,
  narrowPane: "left",
  expandedRow: null,
  leftTab: "format",
  selectedSpeakerIndex: 0,
  speakerFilter: null,
  leftSubpage: null,
  leftPortal: null,

  showSource: () => set({ rightView: "source" }),
  // In the single-pane layout the run and its result live on the right, so
  // reveal it; otherwise the user would start a run and see nothing happen.
  showRunning: () => set({ rightView: "running", narrowPane: "right" }),
  showDocument: (options) =>
    set({ rightView: "document", narrowPane: "right", documentFromBatch: Boolean(options?.fromBatch) }),
  showQueue: () => set({ rightView: "queue", narrowPane: "right", documentFromBatch: false }),
  setIsNarrow: (isNarrow) => set({ isNarrow }),
  setNarrowPane: (narrowPane) => set({ narrowPane }),
  setLeftTab: (leftTab) => set({ leftTab, expandedRow: null }),
  setLeftSubpage: (leftSubpage) => set({ leftSubpage, expandedRow: null }),
  setLeftPortal: (leftPortal) => set({ leftPortal }),
  selectSpeaker: (selectedSpeakerIndex) => set({ selectedSpeakerIndex }),
  setSpeakerFilter: (speakerFilter) => set({ speakerFilter }),
  revealSpeaker: (selectedSpeakerIndex) =>
    set({ leftTab: "speakers", selectedSpeakerIndex, expandedRow: null }),
  toggleRow: (row) =>
    set((state) => ({ expandedRow: state.expandedRow === row ? null : row })),
  collapseRow: () => set({ expandedRow: null }),
}));
