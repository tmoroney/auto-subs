import * as React from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { IconButton, Readout, Slab, Tooltip } from "@/components/kit";
import { MediaPlayer } from "@/components/panes/source/media-player";
import { isVideoExtension } from "@/lib/transcription";
import { cn } from "@/lib/utils";
import { fileNameOf } from "@/stores/batch-store";
import "./batch-file-list.css";

const MINI_BARS = 24;

/* ---------- Per-file length and waveform ---------- */

interface FileMeta {
  /** Seconds, or null when the file's length can't be read. */
  duration: number | null;
  peaks: number[] | null;
}

const metaCache = new Map<string, Promise<FileMeta>>();

// Peaks come from ffmpeg reading the whole file, so a long batch reads two
// files at a time rather than all at once.
let running = 0;
const waiting: (() => void)[] = [];
async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  try {
    return await task();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function readDuration(path: string): Promise<number | null> {
  return new Promise((resolve) => {
    const media = new Audio();
    media.preload = "metadata";
    const done = (value: number | null) => {
      media.removeAttribute("src");
      media.load();
      resolve(value);
    };
    media.onloadedmetadata = () => done(Number.isFinite(media.duration) ? media.duration : null);
    media.onerror = () => done(null);
    media.src = convertFileSrc(path);
  });
}

function loadMeta(path: string): Promise<FileMeta> {
  let meta = metaCache.get(path);
  if (!meta) {
    meta = Promise.all([
      readDuration(path),
      withSlot(() => invoke<number[]>("extract_audio_peaks", { input: path, count: MINI_BARS })).catch(() => null),
    ]).then(([duration, peaks]) => ({ duration, peaks }));
    metaCache.set(path, meta);
  }
  return meta;
}

function useFileMetas(files: string[]) {
  const [metas, setMetas] = React.useState<Record<string, FileMeta>>({});
  React.useEffect(() => {
    let cancelled = false;
    for (const path of files) {
      void loadMeta(path).then((meta) => {
        if (!cancelled) setMetas((prev) => (prev[path] === meta ? prev : { ...prev, [path]: meta }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [files]);
  return metas;
}

function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/* ---------- List ---------- */

/** A file's waveform in a few bars: enough to tell speech from silence at a glance. */
function MiniWave({ peaks }: { peaks: number[] | null | undefined }) {
  const max = peaks ? Math.max(...peaks, 1e-6) : 1;
  return (
    <span aria-hidden="true" className="k-batch-wave flex h-[18px] w-[72px] shrink-0 items-center justify-between">
      {Array.from({ length: MINI_BARS }, (_, i) => {
        const level = peaks ? Math.max(0, Math.min(1, (peaks[i] ?? 0) / max)) : 0;
        return (
          <span
            key={i}
            className="w-[2px] rounded-full bg-[hsl(var(--tick-off))]"
            style={{ height: peaks ? `${Math.round(14 + 86 * level ** 1.8)}%` : "14%" }}
          />
        );
      })}
    </span>
  );
}

function extensionOf(name: string) {
  return name.includes(".") ? name.split(".").pop()!.toUpperCase() : "";
}

/** A file type tag, e.g. WAV. */
function TypeTag({ name, strong }: { name: string; strong?: boolean }) {
  return (
    <span
      className={cn(
        "k-label min-w-11 shrink-0 justify-center rounded-full px-2 py-1",
        strong ? "bg-[hsl(var(--ink))] text-background" : "bg-muted text-foreground/75",
      )}
    >
      {extensionOf(name)}
    </span>
  );
}

/**
 * The chosen files when there are several. One is open in a card with its
 * player, the rest sit underneath as rows; clicking a row opens it instead.
 */
export function BatchFileList({ files, onRemove }: { files: string[]; onRemove: (path: string) => void }) {
  const { t } = useTranslation();
  const metas = useFileMetas(files);
  const [focusedPath, setFocusedPath] = React.useState<string | null>(null);
  const focused = focusedPath && files.includes(focusedPath) ? focusedPath : files[0];
  const others = files.filter((path) => path !== focused);
  const focusedSrc = React.useMemo(() => (focused ? convertFileSrc(focused) : null), [focused]);

  const durations = files.map((path) => metas[path]?.duration);
  const allKnown = durations.every((d) => typeof d === "number");
  const total = durations.reduce<number>((sum, d) => sum + (d ?? 0), 0);

  if (!focused || !focusedSrc) return null;
  const focusedName = fileNameOf(focused);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto">
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1 px-1 pt-1">
        <Readout size={40}>{t("workspace.batch.title", { count: files.length })}</Readout>
        <span className="flex items-baseline gap-2 whitespace-nowrap">
          <Readout size={24}>{allKnown ? formatDuration(total) : "-:--"}</Readout>
          <span className="k-label">{t("workspace.batch.totalLength")}</span>
        </span>
      </div>

      <Slab tone="flat" className="flex shrink-0 flex-col gap-3.5 rounded-[24px] px-[18px] py-4">
        <div className="flex items-center gap-3">
          <TypeTag name={focusedName} strong />
          <Tooltip label={focused}>
            <span className="min-w-0 flex-1 truncate text-base font-medium tracking-tight">{focusedName}</span>
          </Tooltip>
          <IconButton label={`${t("workspace.batch.remove")}: ${focusedName}`} size="sm" onClick={() => onRemove(focused)}>
            <X size={12} aria-hidden="true" />
          </IconButton>
        </div>
        <MediaPlayer
          key={focused}
          compact
          src={focusedSrc}
          filePath={focused}
          type={isVideoExtension(focused) ? "video" : "audio"}
        />
      </Slab>

      {others.length > 0 && (
        <Slab className="k-batch-rows flex shrink-0 flex-col gap-0.5 rounded-[24px] p-1.5">
          {others.map((path) => {
            const name = fileNameOf(path);
            const meta = metas[path];
            return (
              <div
                key={path}
                className="flex items-center gap-3 rounded-[18px] py-2.5 pl-3 pr-1.5 transition-colors hover:bg-muted/70"
              >
                <TypeTag name={name} />
                <Tooltip label={path}>
                  <button
                    type="button"
                    onClick={() => setFocusedPath(path)}
                    className="min-w-0 flex-1 truncate rounded-md text-left text-[15px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))]"
                  >
                    {name}
                  </button>
                </Tooltip>
                <MiniWave peaks={meta?.peaks} />
                <span className="w-10 shrink-0 text-right font-mono text-[12px] tabular-nums text-muted-foreground">
                  {meta?.duration != null ? formatDuration(meta.duration) : "-:--"}
                </span>
                <IconButton
                  label={`${t("workspace.batch.remove")}: ${name}`}
                  variant="bare"
                  size="sm"
                  onClick={() => onRemove(path)}
                >
                  <X size={12} aria-hidden="true" />
                </IconButton>
              </div>
            );
          })}
        </Slab>
      )}
    </div>
  );
}
