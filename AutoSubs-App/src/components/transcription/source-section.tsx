import * as React from "react";
import { MonitorIcon, RefreshCw, Scissors, Upload, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { downloadDir, homeDir } from "@tauri-apps/api/path";
import { IconButton, Label, Row, Segmented, Slab, Switch } from "@/components/kit";
import {
  UploadIcon,
  type UploadIconHandle,
} from "@/components/ui/icons/upload";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settings-store";
import type { Integration } from "@/contexts/IntegrationContext";
import type { Track } from "@/types";
import { SUPPORTED_MEDIA_EXTENSIONS, isVideoExtension } from "./utils";
import { MediaPlayer } from "@/components/media/media-player";

interface SourceModeTabsProps {
  audioInputMode: "file" | "timeline";
  onAudioInputModeChange: (mode: "file" | "timeline") => void;
  onSwitchToTimeline: () => void;
}

export function SourceModeTabs({
  audioInputMode,
  onAudioInputModeChange,
  onSwitchToTimeline,
}: SourceModeTabsProps) {
  const { t } = useTranslation();

  return (
    <Segmented<"file" | "timeline">
      aria-label={t("actionBar.mode.timeline")}
      value={audioInputMode}
      onValueChange={(mode) => {
        onAudioInputModeChange(mode);
        if (mode === "timeline") onSwitchToTimeline();
      }}
      options={[
        {
          value: "timeline",
          label: (
            <>
              <MonitorIcon size={14} aria-hidden="true" />
              {t("actionBar.mode.timeline")}
            </>
          ),
        },
        {
          value: "file",
          label: (
            <>
              <Upload size={14} aria-hidden="true" />
              {t("actionBar.mode.fileInput")}
            </>
          ),
        },
      ]}
    />
  );
}

interface FileDropAreaProps {
  selectedFile: string | null;
  /** Files chosen in the picker; several make a batch. */
  onFilesChosen: (files: string[]) => void;
  /** Clears the chosen file. */
  onRemove?: () => void;
  className?: string;
}

/** Ask for one or more media files. Resolves to none if the user cancels. */
export async function pickMediaFiles(t: (key: string) => string): Promise<string[]> {
  const picked = await open({
    multiple: true,
    directory: false,
    filters: [
      {
        name: t("actionBar.fileDialog.mediaFiles"),
        extensions: SUPPORTED_MEDIA_EXTENSIONS,
      },
    ],
    defaultPath: await downloadDir(),
  });
  if (!picked) return [];
  return Array.isArray(picked) ? picked : [picked];
}

function getFileName(filePath: string): string {
  return filePath.split(/[/\\]/).pop() || filePath;
}


const localizedDigits: Record<string, string[]> = {
  ja: ["〇", "一", "二", "三", "四", "五", "六", "七", "八", "九"],
  ko: ["영", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"],
  zh: ["〇", "一", "二", "三", "四", "五", "六", "七", "八", "九"],
};

export function formatLocalizedTrackNumber(
  value: number,
  language: string,
): string {
  const baseLanguage = language.split("-")[0]?.toLowerCase();
  const digits = baseLanguage ? localizedDigits[baseLanguage] : undefined;

  if (digits) {
    return String(value).replace(/\d/g, (digit) => digits[Number(digit)]);
  }

  return new Intl.NumberFormat(language).format(value);
}

export function FileDropArea({
  selectedFile,
  onFilesChosen,
  onRemove,
  className = "min-h-0 flex-1",
}: FileDropAreaProps) {
  const { t } = useTranslation();
  const iconRef = React.useRef<UploadIconHandle>(null);

  const home = useHomeDir();
  const isVideo = selectedFile ? isVideoExtension(selectedFile) : false;

  const audioSrc = React.useMemo(
    () => (selectedFile ? convertFileSrc(selectedFile) : null),
    [selectedFile],
  );

  const handleFileSelect = React.useCallback(async () => {
    const files = await pickMediaFiles(t);
    if (files.length > 0) onFilesChosen(files);
  }, [t, onFilesChosen]);

  if (!selectedFile) {
    return (
      <button
        type="button"
        aria-label={t("actionBar.fileDrop.aria")}
        onClick={handleFileSelect}
        onMouseEnter={() => iconRef.current?.startAnimation()}
        onMouseLeave={() => iconRef.current?.stopAnimation()}
        className={cn(
          "group flex w-full flex-col items-center justify-center gap-3 rounded-[22px] border border-dashed border-muted-foreground/30 bg-transparent px-4 py-6 transition-colors hover:border-muted-foreground/50 hover:bg-slab focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))]",
          className,
        )}
      >
        <span className="flex size-11 items-center justify-center rounded-full bg-slab text-muted-foreground transition-colors group-hover:text-foreground">
          <UploadIcon ref={iconRef} size={20} />
        </span>
        <span className="flex flex-col items-center gap-1.5">
          <span className="text-sm font-medium">{t("actionBar.fileDrop.prompt")}</span>
          <span className="k-label">{t("actionBar.fileDrop.supports")}</span>
        </span>
      </button>
    );
  }

  const folder = displayFolder(selectedFile, home);

  return (
    <Slab tone="raised" className={cn("flex flex-col gap-5 rounded-[24px] p-5 !shadow-none", className)}>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <Label dot="signal">{t("actionBar.fileDrop.ready", { count: 1 })}</Label>
          {onRemove && (
            <IconButton label={t("workspace.batch.remove")} onClick={onRemove}>
              <X size={14} aria-hidden="true" />
            </IconButton>
          )}
        </div>
        <button
          type="button"
          onClick={handleFileSelect}
          title={selectedFile}
          className="flex min-w-0 flex-col gap-1 rounded-[12px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))]"
        >
          <span className="truncate text-[22px] font-medium tracking-tight">{getFileName(selectedFile)}</span>
          <span className="truncate font-mono text-[12px] text-muted-foreground">{folder}</span>
        </button>
      </div>

      {audioSrc ? (
        <div className="mt-auto min-w-0">
          <MediaPlayer src={audioSrc} filePath={selectedFile || undefined} type={isVideo ? "video" : "audio"} />
        </div>
      ) : null}
    </Slab>
  );
}

/** The user's home folder, for showing paths as ~/… . Null until known, or outside Tauri. */
function useHomeDir() {
  const [home, setHome] = React.useState<string | null>(null);
  React.useEffect(() => {
    homeDir().then(setHome).catch(() => {});
  }, []);
  return home;
}

/** The folder a file is in, with the home folder shortened to ~ on macOS and Linux. */
function displayFolder(path: string, home: string | null) {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const folder = cut >= 0 ? path.slice(0, cut + 1) : path;
  if (!home || folder.includes("\\")) return folder;
  const base = home.replace(/\/+$/, "");
  return folder.startsWith(`${base}/`) ? `~${folder.slice(base.length)}` : folder;
}

interface TimelineTrackSelectorProps {
  inputTracks: Track[];
  selectedIntegration: Integration;
  onRefreshTracks?: () => void;
  isRefreshingTracks?: boolean;
  /** Pinned under the track list, e.g. the control for switching editor. */
  footer?: React.ReactNode;
  className?: string;
}

export function TimelineTrackSelector({
  inputTracks,
  selectedIntegration,
  onRefreshTracks,
  isRefreshingTracks = false,
  footer,
  className,
}: TimelineTrackSelectorProps) {
  const { t, i18n } = useTranslation();
  const selectedInputTracksByApp = useSettingsStore((s) => s.selectedInputTracksByApp);
  const exportRange = useSettingsStore((s) => s.exportRange);
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const [isSpinning, setIsSpinning] = React.useState(false);

  const selectedTracks =
    selectedInputTracksByApp[selectedIntegration] || [];
  const selectedTrackCount = selectedTracks.length;
  const formatTrackNumber = React.useCallback(
    (value: number) => formatLocalizedTrackNumber(value, i18n.language),
    [i18n.language],
  );

  const toggleInputTrack = React.useCallback(
    (trackId: string) => {
      const currentTracks =
        selectedInputTracksByApp[selectedIntegration] || [];
      const isSelected = currentTracks.includes(trackId);
      const nextTracks = isSelected
        ? currentTracks.filter((id: string) => id !== trackId)
        : [...currentTracks, trackId];

      const nextMap = {
        ...selectedInputTracksByApp,
        [selectedIntegration]: nextTracks,
      };

      updateSetting("selectedInputTracksByApp", nextMap);
    },
    [
      selectedInputTracksByApp,
      selectedIntegration,
      updateSetting,
    ],
  );

  const handleRefreshClick = React.useCallback(() => {
    if (onRefreshTracks && !isRefreshingTracks) {
      setIsSpinning(true);
      onRefreshTracks();
      setTimeout(() => setIsSpinning(false), 500);
    }
  }, [onRefreshTracks, isRefreshingTracks]);

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col gap-3 overflow-hidden", className)}>
      {inputTracks.length > 0 ? (
        <>
          <div className="flex items-center justify-between gap-2 px-1">
            <Label>
              {selectedTrackCount > 0
                ? t("actionBar.tracks.countSelected", { count: selectedTrackCount })
                : t("actionBar.tracks.noneSelected")}
            </Label>
            {onRefreshTracks && (
              <IconButton label={t("actionBar.tracks.refresh")} size="sm" variant="bare" onClick={handleRefreshClick}>
                <RefreshCw size={13} aria-hidden="true" className={cn(isSpinning && "animate-spin")} />
              </IconButton>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="grid grid-cols-2 gap-2">
              {inputTracks.map((track, index) => {
                const isChecked = selectedTracks.includes(track.value);
                return (
                  <button
                    key={track.value}
                    type="button"
                    role="switch"
                    aria-checked={isChecked}
                    onClick={() => toggleInputTrack(track.value)}
                    className={cn(
                      "flex min-w-0 flex-col items-start gap-3 rounded-[18px] border p-3.5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))]",
                      isChecked
                        ? "border-border bg-slab-raised shadow-[0_6px_16px_-12px_rgb(0_0_0/0.35)]"
                        : "border-transparent bg-muted hover:bg-accent",
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span
                        className={cn(
                          "k-label rounded-full px-2 py-0.5",
                          isChecked ? "bg-ink text-background" : "bg-background/60",
                        )}
                      >
                        {formatTrackNumber(index + 1)}
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex h-5 w-8 shrink-0 items-center rounded-full p-0.5 transition-colors",
                          isChecked ? "justify-end bg-action" : "justify-start bg-tick-off",
                        )}
                      >
                        <span className="size-4 rounded-full bg-white shadow-sm" />
                      </span>
                    </span>
                    <span
                      className={cn(
                        "w-full truncate text-sm font-medium",
                        !isChecked && "text-muted-foreground",
                      )}
                    >
                      {track.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <Slab className="flex shrink-0 flex-col rounded-[20px]">
            <Row
              icon={<Scissors size={16} />}
              label={t("actionBar.tracks.exportRange.inout")}
              trailing={
                <Switch
                  checked={exportRange === "inout"}
                  onCheckedChange={(checked) => updateSetting("exportRange", checked ? "inout" : "entire")}
                  aria-label={t("actionBar.tracks.exportRange.inout")}
                />
              }
            />
            {footer && <div className="flex px-2 pb-2">{footer}</div>}
          </Slab>
        </>
      ) : (
        <div className="flex h-full flex-col overflow-hidden rounded-[22px] border border-dashed border-muted-foreground/30">
          <div className="flex flex-1 items-center justify-center px-4 text-center">
            <p className="text-sm text-muted-foreground">{t("actionBar.tracks.createTrack")}</p>
          </div>
          {footer && <div className="flex shrink-0 p-2">{footer}</div>}
        </div>
      )}
    </div>
  );
}
