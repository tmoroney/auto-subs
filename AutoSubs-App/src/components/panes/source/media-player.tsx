import * as React from "react";
import { Play, Pause, VolumeX, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { invoke } from "@tauri-apps/api/core";
import { IconButton, Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/kit";
import { useAudioPreview } from "@/contexts/AudioPreviewContext";

interface MediaPlayerProps {
  src: string;
  filePath?: string; // Original file path for peak extraction (not asset URL)
  type?: "audio" | "video";
  className?: string;
  preload?: "none" | "metadata" | "auto";
  onTimeUpdate?: (time: number) => void;
  onReady?: () => void;
  onEnded?: () => void;
  onDurationChange?: (duration: number) => void;
  /** A smaller waveform, time and buttons, for a player inside a list. */
  compact?: boolean;
}

const BAR_WIDTH = 3;
const BAR_GAP = 4;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

function formatRate(rate: number): string {
  return `${rate.toFixed(rate * 100 % 10 === 0 ? 1 : 2)}\u00d7`;
}

/**
 * A bar's height as a share of the waveform. Peaks are scaled to the loudest
 * one and curved, so quiet and loud passages read apart instead of every bar
 * sitting near full height.
 */
function barHeight(peak: number, max: number): string {
  const level = Math.max(0, Math.min(1, peak / max));
  return `${Math.round(10 + 90 * level ** 1.8)}%`;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";

  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

export function MediaPlayer({
  src,
  filePath,
  type = "audio",
  className,
  preload = "metadata",
  onTimeUpdate,
  onReady,
  onEnded,
  onDurationChange,
  compact = false,
}: MediaPlayerProps) {
  const mediaRef = React.useRef<HTMLMediaElement>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const seekRef = React.useRef<HTMLDivElement>(null);
  const rAFRef = React.useRef<number>(0);
  const isDragging = React.useRef(false);
  const wasPlayingBeforeSeek = React.useRef(false);
  const seekSurfaceRef = React.useRef<HTMLElement | null>(null);
  const prevVolume = React.useRef(1);
  const waveformOuterRef = React.useRef<HTMLDivElement>(null);

  const progressBarRef = React.useRef<HTMLDivElement>(null);
  const progressThumbRef = React.useRef<HTMLDivElement>(null);
  const timeDisplayRef = React.useRef<HTMLSpanElement>(null);
  const durationRef = React.useRef<number>(0);

  const [barCount, setBarCount] = React.useState(80);
  const barCountRef = React.useRef(80);

  const { registerSeeker } = useAudioPreview();

  React.useEffect(() => {
    const el = waveformOuterRef.current;
    if (!el) return;
    const resize = () => {
      const w = el.clientWidth;
      const count = Math.max(16, Math.floor((w + BAR_GAP) / (BAR_WIDTH + BAR_GAP)));
      if (count !== barCountRef.current) {
        barCountRef.current = count;
        setBarCount(count);
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [type]);

  const [peaks, setPeaks] = React.useState<number[] | null>(null);
  const cachedPeaksRef = React.useRef<{ src: string; peaks: number[] } | null>(null);

  const generateFakeWaveform = React.useCallback((count: number): number[] => {
    const waveform = [];
    for (let i = 0; i < count; i++) {
      const normalizedPosition = i / count;
      const sineWave = Math.sin(normalizedPosition * Math.PI * 6);
      waveform.push(sineWave * 0.45 + 0.55);
    }
    return waveform;
  }, []);

  const resamplePeaks = React.useCallback((sourcePeaks: number[], targetCount: number): number[] => {
    if (sourcePeaks.length === targetCount) {
      return sourcePeaks;
    }
    
    const result = [];
    const ratio = sourcePeaks.length / targetCount;
    
    for (let i = 0; i < targetCount; i++) {
      const sourceIndex = Math.floor(i * ratio);
      result.push(sourcePeaks[sourceIndex]);
    }
    
    return result;
  }, []);

  React.useEffect(() => {
    if (!src || type !== "audio") {
      setPeaks(null);
      cachedPeaksRef.current = null;
      return;
    }

    const cached = cachedPeaksRef.current;
    if (cached && cached.src === src) {
      setPeaks(resamplePeaks(cached.peaks, barCount));
      return;
    }

    let cancelled = false;
    const timeoutId = setTimeout(() => {
      if (!cancelled) {
        setPeaks(generateFakeWaveform(barCount));
      }
    }, 2000);

    const pathForPeaks = filePath || src;
    invoke<number[]>("extract_audio_peaks", { 
      input: pathForPeaks, 
      count: barCount 
    })
      .then((result) => {
        if (!cancelled) {
          clearTimeout(timeoutId);
          cachedPeaksRef.current = { src, peaks: result };
          setPeaks(result);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          clearTimeout(timeoutId);
          console.error("Failed to get audio peaks:", err);
          setPeaks(generateFakeWaveform(barCount));
        }
      });
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [src, barCount, type, filePath, generateFakeWaveform, resamplePeaks]);

  const [isPlaying, setIsPlaying] = React.useState(false);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [duration, setDuration] = React.useState(0);
  const [, setVolume] = React.useState(1);
  const [, setIsMuted] = React.useState(false);
  const [, setBuffered] = React.useState(0);
  const [playbackRate, setPlaybackRate] = React.useState(1);

  const hasCalledOnReadyRef = React.useRef(false);
  const hasClearedLoadingRef = React.useRef(false);
  React.useEffect(() => {
    hasCalledOnReadyRef.current = false;
    hasClearedLoadingRef.current = false;
    setIsLoading(true);
  }, [src]);

  const isVideo = type === "video";

  const waveformBarsRef = React.useRef<HTMLDivElement[]>([]);
  const lastPctRef = React.useRef(0);
  /** Where the pointer is over the waveform, 0 to 1, or null when it is not. */
  const hoverRatioRef = React.useRef<number | null>(null);
  const hoverChipRef = React.useRef<HTMLSpanElement>(null);

  const applyProgress = React.useCallback((pct: number) => {
    if (progressBarRef.current) {
      progressBarRef.current.style.width = `${pct}%`;
    }
    if (progressThumbRef.current) {
      progressThumbRef.current.style.left = `${pct}%`;
    }

    lastPctRef.current = pct;
    const bars = waveformBarsRef.current;
    const last = Math.max(1, bars.length - 1);
    const played = pct / 100;
    const hover = hoverRatioRef.current;
    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i];
      if (!bar) continue;
      // Bars are spread edge to edge, so bar i sits at i / (n - 1) of the width.
      const at = i / last;
      const isPlayed = at <= played;
      const inHover = hover !== null && (isPlayed ? at > hover : at <= hover);
      bar.style.background = isPlayed
        ? inHover
          ? "hsl(var(--signal) / 0.55)"
          : "hsl(var(--signal))"
        : inHover
          ? "hsl(var(--signal) / 0.3)"
          : "hsl(var(--tick-off))";
    }
  }, []);

  const updateProgress = React.useCallback(() => {
    const media = mediaRef.current;
    if (!media) return;
    if (!isDragging.current) {
      const pct =
        durationRef.current > 0
          ? (media.currentTime / durationRef.current) * 100
          : 0;
      applyProgress(pct);
      if (timeDisplayRef.current) {
        timeDisplayRef.current.textContent = formatTime(media.currentTime);
      }
      onTimeUpdate?.(media.currentTime);
    }
    rAFRef.current = requestAnimationFrame(updateProgress);
  }, [onTimeUpdate, applyProgress]);

  // Register a seeker so other parts of the app (e.g. the subtitles list
  // timestamp buttons) can jump the audio preview to a specific time. The
  // media also begins playing from the seeked position.
  React.useEffect(() => {
    registerSeeker((time: number) => {
      const media = mediaRef.current;
      if (!media) return;
      const clamped = Math.max(0, Math.min(durationRef.current || 0, time));
      media.currentTime = clamped;
      const pct =
        durationRef.current > 0 ? (clamped / durationRef.current) * 100 : 0;
      applyProgress(pct);
      if (timeDisplayRef.current) {
        timeDisplayRef.current.textContent = formatTime(clamped);
      }
      void media.play().catch(() => {});
    });
    return () => registerSeeker(null);
  }, [registerSeeker, applyProgress]);

  const updateBuffered = React.useCallback(() => {
    const media = mediaRef.current;
    if (!media || !media.buffered.length) return;
    setBuffered(media.buffered.end(media.buffered.length - 1));
  }, []);

  React.useEffect(() => {
    const media = mediaRef.current;
    if (!media) return;

    const onLoadStart = () => {
      if (!hasClearedLoadingRef.current) {
        setIsLoading(true);
      }
    };

    const onReadyEnough = () => {
      setIsLoading(false);
      setError(null);
      hasClearedLoadingRef.current = true;
      if (!hasCalledOnReadyRef.current) {
        hasCalledOnReadyRef.current = true;
        onReady?.();
      }
    };

    const onLoadedMetadata = () => {
      if (isVideo) {
        media.currentTime = 0;
      }
      onReadyEnough();
    };

    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onEndedEvt = () => {
      setIsPlaying(false);
      onEnded?.();
    };
    const onError = () => {
      setIsLoading(false);
      setError("Failed to load media");
    };
    const onDuration = () => {
      durationRef.current = media.duration;
      setDuration(media.duration);
      onDurationChange?.(media.duration);
    };
    const onProgress = () => updateBuffered();

    media.addEventListener("loadstart", onLoadStart);
    media.addEventListener("loadedmetadata", onLoadedMetadata);
    media.addEventListener("canplay", onReadyEnough);
    media.addEventListener("play", onPlay);
    media.addEventListener("pause", onPause);
    media.addEventListener("ended", onEndedEvt);
    media.addEventListener("error", onError);
    media.addEventListener("durationchange", onDuration);
    media.addEventListener("progress", onProgress);

    if (media.readyState >= media.HAVE_METADATA && !media.error) {
      onReadyEnough();
    } else if (media.error) {
      setIsLoading(false);
      setError("Failed to load media");
    }

    rAFRef.current = requestAnimationFrame(updateProgress);

    return () => {
      media.removeEventListener("loadstart", onLoadStart);
      media.removeEventListener("loadedmetadata", onLoadedMetadata);
      media.removeEventListener("canplay", onReadyEnough);
      media.removeEventListener("play", onPlay);
      media.removeEventListener("pause", onPause);
      media.removeEventListener("ended", onEndedEvt);
      media.removeEventListener("error", onError);
      media.removeEventListener("durationchange", onDuration);
      media.removeEventListener("progress", onProgress);
      cancelAnimationFrame(rAFRef.current);
    };
  }, [src, updateProgress, updateBuffered, onReady, onEnded, onDurationChange, isVideo]);

  const togglePlay = React.useCallback(() => {
    const media = mediaRef.current;
    if (!media) return;

    if (media.paused) {
      media.play().catch(() => {});
    } else {
      media.pause();
    }
  }, []);

  const handleSeek = React.useCallback(
    (clientX: number, el: HTMLElement) => {
      const media = mediaRef.current;
      if (!media || !durationRef.current) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(
        0,
        Math.min(1, (clientX - rect.left) / rect.width),
      );
      media.currentTime = ratio * durationRef.current;
      applyProgress(ratio * 100);
    },
    [applyProgress],
  );

  const onSeekStart = React.useCallback(
    (e: React.MouseEvent | React.TouchEvent) => {
      isDragging.current = true;
      wasPlayingBeforeSeek.current = !mediaRef.current?.paused;
      mediaRef.current?.pause();
      seekRef.current?.classList.add("dragging");

      const element = e.currentTarget as HTMLElement;
      seekSurfaceRef.current = element;

      const clientX = "touches" in e ? e.touches[0].clientX : e.clientX;
      handleSeek(clientX, element);
    },
    [handleSeek],
  );

  const onSeekMove = React.useCallback(
    (e: MouseEvent | TouchEvent) => {
      if (!isDragging.current) return;

      const element = seekSurfaceRef.current ?? waveformOuterRef.current ?? seekRef.current;
      if (!element) return;

      const clientX = "touches" in e ? e.touches[0].clientX : e.clientX;
      handleSeek(clientX, element);
    },
    [handleSeek],
  );

  const onSeekEnd = React.useCallback(() => {
    if (!isDragging.current) return;
    isDragging.current = false;
    seekRef.current?.classList.remove("dragging");
    if (wasPlayingBeforeSeek.current) {
      mediaRef.current?.play().catch(() => {});
    }
  }, []);

  React.useEffect(() => {
    window.addEventListener("mousemove", onSeekMove);
    window.addEventListener("mouseup", onSeekEnd);
    window.addEventListener("touchmove", onSeekMove, { passive: true });
    window.addEventListener("touchend", onSeekEnd);
    return () => {
      window.removeEventListener("mousemove", onSeekMove);
      window.removeEventListener("mouseup", onSeekEnd);
      window.removeEventListener("touchmove", onSeekMove);
      window.removeEventListener("touchend", onSeekEnd);
    };
  }, [onSeekMove, onSeekEnd]);

  const toggleMute = React.useCallback(() => {
    const media = mediaRef.current;
    if (!media) return;

    if (media.volume === 0 || media.muted) {
      const previousVolume = prevVolume.current;
      media.volume = previousVolume;
      media.muted = false;
      setIsMuted(false);
      setVolume(previousVolume);
    } else {
      prevVolume.current = media.volume;
      media.volume = 0;
      media.muted = true;
      setIsMuted(true);
      setVolume(0);
    }
  }, []);

  const handleSpeedChange = React.useCallback(
    (speed: number) => {
      const media = mediaRef.current;
      if (!media) return;
      media.playbackRate = speed;
      setPlaybackRate(speed);
    },
    [],
  );

  const handleKeyDown = React.useCallback(
    (e: React.KeyboardEvent) => {
      const media = mediaRef.current;
      if (!media) return;
      switch (e.key) {
        case " ":
        case "k":
          e.preventDefault();
          togglePlay();
          break;
        case "ArrowLeft":
          e.preventDefault();
          media.currentTime = Math.max(0, media.currentTime - 5);
          break;
        case "ArrowRight":
          e.preventDefault();
          media.currentTime = Math.min(
            durationRef.current || 0,
            media.currentTime + 5,
          );
          break;
        case "ArrowUp":
          e.preventDefault();
          {
            const newVolume = Math.min(1, media.volume + 0.1);
            media.volume = newVolume;
            media.muted = false;
            setVolume(newVolume);
            setIsMuted(false);
            prevVolume.current = newVolume;
          }
          break;
        case "ArrowDown":
          e.preventDefault();
          {
            const newVolume = Math.max(0, media.volume - 0.1);
            media.volume = newVolume;
            media.muted = newVolume === 0;
            setVolume(newVolume);
            setIsMuted(newVolume === 0);
            if (newVolume > 0) prevVolume.current = newVolume;
          }
          break;
        case "m":
          e.preventDefault();
          toggleMute();
          break;
      }
    },
    [togglePlay, toggleMute],
  );

  const ready = !isLoading && !error;
  // Drop refs to bars from an earlier, longer waveform, or progress would be
  // measured against bars that are no longer drawn.
  waveformBarsRef.current.length = peaks?.length ?? 0;

  const onWaveHover = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    hoverRatioRef.current = ratio;
    const chip = hoverChipRef.current;
    if (chip) {
      chip.textContent = formatTime(ratio * (durationRef.current || 0));
      chip.style.left = `${ratio * 100}%`;
      chip.style.opacity = "1";
    }
    applyProgress(lastPctRef.current);
  };

  const onWaveLeave = () => {
    hoverRatioRef.current = null;
    if (hoverChipRef.current) hoverChipRef.current.style.opacity = "0";
    applyProgress(lastPctRef.current);
  };
  const peakMax = React.useMemo(() => (peaks ? Math.max(...peaks, 1e-6) : 1), [peaks]);

  return (
    <div
      ref={containerRef}
      className={cn(compact ? "flex flex-col gap-3 rounded-[16px] outline-none [contain:layout]" : "flex flex-col gap-5 rounded-[16px] outline-none [contain:layout]", className)}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="application"
      aria-label={isVideo ? "Video player" : "Audio player"}
    >
      {type === "audio" ? (
        <audio
          ref={mediaRef as React.RefObject<HTMLAudioElement>}
          src={src}
          preload={preload}
          className="hidden"
        />
      ) : (
        <div className="relative aspect-video overflow-hidden rounded-[16px] bg-black">
          <video
            ref={mediaRef as React.RefObject<HTMLVideoElement>}
            src={src}
            preload={preload}
            className="block h-full w-full object-contain"
            playsInline
            onClick={togglePlay}
          />
          <div
            ref={seekRef}
            className="absolute inset-x-0 bottom-0 h-3 cursor-pointer"
            onMouseDown={onSeekStart}
          >
            <div ref={progressBarRef} className="absolute bottom-0 left-0 h-[3px] bg-[hsl(var(--signal))]" style={{ width: "0%" }} />
          </div>
        </div>
      )}

      {type === "audio" && (
        <div ref={waveformOuterRef} className={cn("relative", compact ? "h-11" : "h-16")}>
          <span
            ref={hoverChipRef}
            aria-hidden="true"
            className="pointer-events-none absolute bottom-full z-10 mb-1.5 -translate-x-1/2 rounded-full bg-[hsl(var(--ink))] px-2 py-0.5 font-mono text-[11px] tabular-nums text-background opacity-0 transition-opacity duration-100"
          />
          {isLoading && (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="size-5 animate-spin text-muted-foreground/60" />
            </div>
          )}
          {error && (
            <div className="flex h-full flex-col items-center justify-center gap-1">
              <VolumeX className="size-4 text-destructive/70" />
              <span className="text-xs text-muted-foreground">{error}</span>
            </div>
          )}
          {ready && (
            <div
              className="flex h-full w-full cursor-pointer items-center justify-between"
              onMouseDown={onSeekStart}
              onMouseMove={onWaveHover}
              onMouseLeave={onWaveLeave}
            >
              {peaks ? (
                peaks.map((peak, i) => (
                  <div
                    key={i}
                    ref={(el) => {
                      if (el) waveformBarsRef.current[i] = el;
                    }}
                    className="shrink-0 rounded-full"
                    style={{
                      width: BAR_WIDTH,
                      height: barHeight(peak, peakMax),
                      background: i === 0 ? "hsl(var(--signal))" : "hsl(var(--tick-off))",
                    }}
                  />
                ))
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <Loader2 className="size-5 animate-spin text-muted-foreground/60" />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className={cn("flex justify-between gap-3", compact ? "items-center" : "items-end")}>
        <span className="flex min-w-0 items-baseline gap-2 select-none">
          <span ref={timeDisplayRef} className="k-readout" style={{ fontSize: compact ? 24 : 48 }}>
            0:00
          </span>
          <span className="whitespace-nowrap font-mono text-[12px] text-muted-foreground">
            / {formatTime(duration)}
          </span>
        </span>

        <span className={cn("flex shrink-0 items-center gap-2", !compact && "pb-1")}>
          <Menu onAction={(value) => handleSpeedChange(Number(value))}>
            <MenuTrigger
              className={cn("k-btn", compact ? "h-9 px-3" : "h-11 px-4")}
              data-variant="outline"
              data-mono=""
              aria-label="Playback speed"
              disabled={!ready}
            >
              {formatRate(playbackRate)}
            </MenuTrigger>
            <MenuContent align="end">
              {SPEEDS.map((speed) => (
                <MenuItem key={speed} value={String(speed)} className="font-mono text-xs">
                  {formatRate(speed)}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
          <IconButton
            label={isPlaying ? "Pause" : "Play"}
            tooltip={false}
            variant="ink"
            onClick={togglePlay}
            disabled={!ready}
            className={compact ? "!size-9" : "!size-11"}
          >
            {isLoading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : isPlaying ? (
              <Pause size={16} fill="currentColor" strokeWidth={0} />
            ) : (
              <Play size={16} fill="currentColor" strokeWidth={0} className="ml-0.5" />
            )}
          </IconButton>
        </span>
      </div>
    </div>
  );
}
