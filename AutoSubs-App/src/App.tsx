// App.tsx
import { ThemeProvider } from "@/components/providers/theme-provider"
import React from "react"
import { TranscriptionPanel } from "@/components/transcription/transcription-panel"
import { SubtitleViewerPanel } from "@/components/subtitles/subtitle-viewer-panel"
import { SourcePane } from "@/components/workspace/source-pane"
import { RunningPane } from "@/components/workspace/running-pane"
import { QueuePane } from "@/components/workspace/queue-pane"
import { useBatchStore } from "@/stores/batch-store"
import { useTranslation } from "react-i18next"
import { useBlurSwap } from "@/hooks/use-blur-swap"
import { useProgress } from "@/contexts/ProgressContext"
import { TooltipProvider } from "@/components/ui/tooltip"
import { GettingStartedOverlay } from "@/components/dialogs/getting-started-overlay"
import { WhatsNewDialog } from "@/components/dialogs/whats-new-dialog"
import { DEFAULT_SETTINGS, useSettingsStore } from "@/stores/settings-store"
import { useWorkspaceStore } from "@/stores/workspace-store"
import { getVersion } from "@tauri-apps/api/app"
import { EditorWorkspaceProviders } from "@/contexts/GlobalProvider"
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext"
import { TranscriptionRunProvider } from "@/contexts/TranscriptionRunContext"
import { cn } from "@/lib/utils"
import {
  listSubtitleDocumentIndex,
  type SubtitleDocumentListItem,
} from "@/utils/file-utils"

const MIN_LEFT_PANE_WIDTH = 400
// The right pane holds the source picker as well as the subtitles, so it needs
// room for the Timeline/File switch and a track list.
const MIN_RIGHT_PANE_WIDTH = 320
/** Below this the panes take turns instead of sitting side by side. */
const NARROW_LAYOUT_WIDTH = MIN_LEFT_PANE_WIDTH + MIN_RIGHT_PANE_WIDTH

function useNarrowLayout() {
  const setIsNarrow = useWorkspaceStore((s) => s.setIsNarrow)
  React.useLayoutEffect(() => {
    const update = () => setIsNarrow(window.innerWidth < NARROW_LAYOUT_WIDTH)
    update()
    window.addEventListener("resize", update)
    return () => window.removeEventListener("resize", update)
  }, [setIsNarrow])
}

interface RightPaneProps {
  transcriptDocuments: SubtitleDocumentListItem[]
  isLoadingTranscriptDocuments: boolean
  onTranscriptDocumentsRefresh: () => Promise<void>
}

/**
 * Input, progress and output: the source before a run, the live draft during
 * it, and the subtitles after.
 */
function RightPane(props: RightPaneProps) {
  const rightView = useWorkspaceStore((s) => s.rightView)
  const showSource = useWorkspaceStore((s) => s.showSource)
  const showQueue = useWorkspaceStore((s) => s.showQueue)
  const documentFromBatch = useWorkspaceStore((s) => s.documentFromBatch)
  const batchSize = useBatchStore((s) => s.items.length)
  const { t } = useTranslation()
  const { processingSteps } = useProgress()
  const { currentSubtitleDocumentFilename } = useSubtitleDocument()

  // Deleting the open transcript from History leaves nothing to show. Keyed
  // on the transcript going away rather than on "none is open": opening one
  // switches the view a render before the transcript itself arrives, and
  // that gap must not bounce straight back to the source.
  const previousFilenameRef = React.useRef(currentSubtitleDocumentFilename)
  React.useEffect(() => {
    const previous = previousFilenameRef.current
    previousFilenameRef.current = currentSubtitleDocumentFilename
    if (previous && !currentSubtitleDocumentFilename && rightView === "document") {
      showSource()
    }
  }, [rightView, currentSubtitleDocumentFilename, showSource])

  // The hairline tracks the running step. Between steps there is nothing to
  // track, so hold the last value rather than letting it snap back to zero.
  const isRunning = rightView === "running"
  const activeStepProgress = processingSteps.find((step) => step.isActive)?.progress
  const heldProgressRef = React.useRef(0)
  if (!isRunning) heldProgressRef.current = 0
  else if (activeStepProgress !== undefined) heldProgressRef.current = activeStepProgress

  // Formatting re-segments the whole transcript, so the draft is replaced
  // wholesale rather than refined in place. Hold each view for one blur-out
  // and swap under cover of it.
  const { displayed, className } = useBlurSwap(rightView)

  return (
    <div className={cn("h-full min-h-0", className)}>
      {displayed === "source" && <SourcePane {...props} />}
      {displayed === "running" && <RunningPane progress={heldProgressRef.current} />}
      {displayed === "queue" && <QueuePane {...props} />}
      {displayed === "document" && (
        <SubtitleViewerPanel
          {...props}
          back={
            documentFromBatch
              ? { label: t("workspace.batch.allFiles"), count: batchSize, onClick: showQueue }
              : undefined
          }
        />
      )}
    </div>
  )
}

function AppContentBody() {
  useNarrowLayout()
  const isNarrow = useWorkspaceStore((s) => s.isNarrow)
  const narrowPane = useWorkspaceStore((s) => s.narrowPane)

  const [isResizing, setIsResizing] = React.useState(false)
  const [isResizeHovered, setIsResizeHovered] = React.useState(false)
  // Settings are hydrated before this mounts (SettingsProvider gates on it),
  // so the persisted width is already in the store. Clamp it against the
  // restored window size in case the stored width no longer fits.
  const [rightPaneWidth, setRightPaneWidth] = React.useState(() =>
    Math.max(
      MIN_RIGHT_PANE_WIDTH,
      Math.min(
        import.meta.env.DEV
          ? DEFAULT_SETTINGS.subtitlePanelWidth
          : useSettingsStore.getState().subtitlePanelWidth,
        window.innerWidth - MIN_LEFT_PANE_WIDTH,
      ),
    ),
  )
  const [transcriptDocuments, setTranscriptDocuments] = React.useState<
    SubtitleDocumentListItem[]
  >([])
  const [hasLoadedTranscriptDocuments, setHasLoadedTranscriptDocuments] =
    React.useState(false)
  const onboardingCompleted = useSettingsStore((s) => s.onboardingCompleted)
  const lastSeenVersion = useSettingsStore((s) => s.lastSeenVersion)
  const isHydrated = useSettingsStore((s) => s.isHydrated)
  const updateSetting = useSettingsStore((s) => s.updateSetting)
  const [currentVersion, setCurrentVersion] = React.useState<string>("")
  const mainContentRef = React.useRef<HTMLDivElement>(null)
  const rightPaneRef = React.useRef<HTMLDivElement>(null)

  const loadTranscriptDocuments = React.useCallback(async () => {
    try {
      setTranscriptDocuments(await listSubtitleDocumentIndex())
    } catch (error) {
      console.error("Failed to load subtitle documents:", error)
    } finally {
      setHasLoadedTranscriptDocuments(true)
    }
  }, [])

  React.useEffect(() => {
    let cancelled = false
    getVersion()
      .then((v) => {
        if (!cancelled) setCurrentVersion(v)
      })
      .catch(() => {
        if (!cancelled) setCurrentVersion("")
      })
    return () => {
      cancelled = true
    }
  }, [])

  React.useEffect(() => {
    void loadTranscriptDocuments()
  }, [loadTranscriptDocuments])

  // Priority gating: only show one onboarding-style dialog at a time.
  const showGettingStarted = isHydrated && !onboardingCompleted
  const showWhatsNew =
    isHydrated &&
    onboardingCompleted &&
    !!currentVersion &&
    lastSeenVersion !== currentVersion

  const getMaxRightPaneWidth = React.useCallback(() => {
    const containerWidth = mainContentRef.current?.getBoundingClientRect().width ?? window.innerWidth
    return Math.max(MIN_RIGHT_PANE_WIDTH, containerWidth - MIN_LEFT_PANE_WIDTH)
  }, [])

  const handleResizeStart = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    document.body.classList.add("app-panel-resizing")
    setIsResizing(true)

    const startX = event.clientX
    const startWidth = rightPaneWidth
    let latestWidth = startWidth
    const maxWidth = getMaxRightPaneWidth()
    let frame: number | null = null

    // Write the width straight to the DOM while dragging (one write per frame)
    // so both panes aren't re-rendered on every pointermove; React state
    // catches up once on release.
    const handlePointerMove = (moveEvent: PointerEvent) => {
      const nextWidth = startWidth + startX - moveEvent.clientX
      latestWidth = Math.min(maxWidth, Math.max(MIN_RIGHT_PANE_WIDTH, nextWidth))
      if (frame !== null) return
      frame = window.requestAnimationFrame(() => {
        frame = null
        const pane = rightPaneRef.current
        if (pane) pane.style.width = `${latestWidth}px`
      })
    }

    const handlePointerUp = () => {
      if (frame !== null) {
        window.cancelAnimationFrame(frame)
        frame = null
      }
      latestWidth = Math.min(getMaxRightPaneWidth(), latestWidth)
      const pane = rightPaneRef.current
      if (pane) pane.style.width = `${latestWidth}px`
      setRightPaneWidth(latestWidth)
      setIsResizing(false)
      document.body.classList.remove("app-panel-resizing")
      if (!import.meta.env.DEV) {
        // Persist the user's chosen width once per drag, not per pointermove.
        updateSetting("subtitlePanelWidth", latestWidth)
      }
      window.removeEventListener("pointermove", handlePointerMove)
      window.removeEventListener("pointerup", handlePointerUp)
      window.removeEventListener("pointercancel", handlePointerUp)
    }

    window.addEventListener("pointermove", handlePointerMove)
    window.addEventListener("pointerup", handlePointerUp)
    window.addEventListener("pointercancel", handlePointerUp)
  }, [getMaxRightPaneWidth, rightPaneWidth, updateSetting])

  // Keep the right pane inside the window when the window shrinks.
  React.useEffect(() => {
    if (isNarrow) return
    const handleResize = () => {
      const maxWidth = getMaxRightPaneWidth()
      if (rightPaneWidth > maxWidth) setRightPaneWidth(maxWidth)
    }
    handleResize()
    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  }, [getMaxRightPaneWidth, rightPaneWidth, isNarrow])

  // Both panes stay mounted in the single-pane layout so switching keeps their
  // state (scroll, search, drag-and-drop); only one is shown at a time.
  const hideLeft = isNarrow && narrowPane !== "left"
  const hideRight = isNarrow && narrowPane !== "right"

  return (
    <TranscriptionRunProvider onTranscriptCreated={loadTranscriptDocuments}>
      <TooltipProvider>
        <div className="relative flex h-screen flex-col overflow-hidden bg-background">
          <div ref={mainContentRef} className="relative min-h-0 flex-1">
            <div className="flex h-full min-w-0">
              <div
                className={cn(
                  "min-h-0 flex-1 overflow-hidden bg-card",
                  !isNarrow && "min-w-[400px]",
                  hideLeft && "hidden",
                )}
              >
                <TranscriptionPanel />
              </div>
              <div
                ref={rightPaneRef}
                className={cn(
                  "relative min-h-0 overflow-hidden bg-background [contain:layout_style]",
                  isNarrow ? "flex-1" : "shrink-0 border-l transition-colors",
                  !isNarrow &&
                    (isResizing || isResizeHovered
                      ? "border-foreground/30 dark:border-foreground/25"
                      : "border-border"),
                  hideRight && "hidden",
                )}
                style={isNarrow ? undefined : { width: rightPaneWidth }}
              >
                {!isNarrow && (
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize panes"
                    className="absolute inset-y-0 -left-2 z-30 w-5 cursor-col-resize touch-none"
                    onPointerDown={handleResizeStart}
                    onPointerEnter={() => setIsResizeHovered(true)}
                    onPointerLeave={() => setIsResizeHovered(false)}
                  />
                )}
                <RightPane
                  transcriptDocuments={transcriptDocuments}
                  isLoadingTranscriptDocuments={!hasLoadedTranscriptDocuments}
                  onTranscriptDocumentsRefresh={loadTranscriptDocuments}
                />
              </div>
            </div>
          </div>

          {showGettingStarted && <GettingStartedOverlay />}
          {showWhatsNew && <WhatsNewDialog />}
        </div>
      </TooltipProvider>
    </TranscriptionRunProvider>
  )
}

function AppContent() {
  return (
    <EditorWorkspaceProviders>
      <AppContentBody />
    </EditorWorkspaceProviders>
  )
}

function App() {
  return (
    <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
      <AppContent />
    </ThemeProvider>
  );
}

export default App;
