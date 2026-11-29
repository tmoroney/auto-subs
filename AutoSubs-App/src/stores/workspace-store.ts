import { create } from "zustand";

/**
 * What the right pane is showing. The left pane configures, the right pane
 * holds the input, the run and the result, so this is the one switch that
 * decides the workspace's state.
 */
export type RightView = "source" | "running" | "document";

/** Which pane is visible when the window is too narrow to show both. */
export type NarrowPane = "left" | "right";

interface WorkspaceStore {
  rightView: RightView;
  /** True while the window is too narrow for both panes side by side. */
  isNarrow: boolean;
  narrowPane: NarrowPane;
  /**
   * The left pane's one expanded row (e.g. "censor", "speakers"). Rows open
   * in place, one at a time, so the pane never turns into a wall of controls.
   */
  expandedRow: string | null;

  /** Back to choosing what to transcribe. */
  showSource: () => void;
  /** A run started: the right pane follows it. */
  showRunning: () => void;
  /** A transcript was produced, opened from History, or imported. */
  showDocument: () => void;
  setIsNarrow: (isNarrow: boolean) => void;
  setNarrowPane: (pane: NarrowPane) => void;
  toggleRow: (row: string) => void;
  collapseRow: () => void;
}

export const useWorkspaceStore = create<WorkspaceStore>((set) => ({
  rightView: "source",
  isNarrow: false,
  narrowPane: "left",
  expandedRow: null,

  showSource: () => set({ rightView: "source" }),
  // In the single-pane layout the run and its result live on the right, so
  // reveal it; otherwise the user would start a run and see nothing happen.
  showRunning: () => set({ rightView: "running", narrowPane: "right" }),
  showDocument: () => set({ rightView: "document", narrowPane: "right" }),
  setIsNarrow: (isNarrow) => set({ isNarrow }),
  setNarrowPane: (narrowPane) => set({ narrowPane }),
  toggleRow: (row) =>
    set((state) => ({ expandedRow: state.expandedRow === row ? null : row })),
  collapseRow: () => set({ expandedRow: null }),
}));
