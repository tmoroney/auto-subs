import { create } from "zustand";

export type BatchItemStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export interface BatchItem {
  id: string;
  /** The source media file. */
  path: string;
  name: string;
  status: BatchItemStatus;
  /** Why it failed, already in words the user can read. */
  error?: string;
  /** The saved transcript, once done. */
  filename?: string;
  speakerCount?: number;
}

interface BatchStore {
  /**
   * The files of the last batch run. Not persisted: every finished file is
   * also in History, so closing the app loses only the grouping.
   */
  items: BatchItem[];
  start: (paths: string[]) => BatchItem[];
  update: (id: string, patch: Partial<BatchItem>) => void;
  /** Mark everything not yet finished as cancelled. */
  cancelRemaining: () => void;
  clear: () => void;
}

export function fileNameOf(path: string): string {
  return path.split(/[/\\]/).pop() || path;
}

let nextId = 0;

export const useBatchStore = create<BatchStore>((set) => ({
  items: [],
  start: (paths) => {
    const items = paths.map((path) => ({
      id: `batch-${++nextId}`,
      path,
      name: fileNameOf(path),
      status: "queued" as const,
    }));
    set({ items });
    return items;
  },
  update: (id, patch) =>
    set((state) => ({
      items: state.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    })),
  cancelRemaining: () =>
    set((state) => ({
      items: state.items.map((item) =>
        item.status === "queued" || item.status === "running"
          ? { ...item, status: "cancelled" }
          : item,
      ),
    })),
  clear: () => set({ items: [] }),
}));
