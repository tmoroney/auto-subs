import * as React from "react";
import {
  FileUp,
  History,
  MoreHorizontal,
  Plus,
  Repeat2,
  X,
  Search,
  CornerDownRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { SubtitleList } from "@/components/subtitles/subtitle-list";
import { type ExportFormat } from "@/components/common/export-popover";
import { OutputPanel } from "@/components/captions/output-panel";
import { TranscriptStatusRow } from "@/components/subtitles/transcript-status-row";
import { TranscriptHistoryPopover } from "@/components/subtitles/transcript-history-popover";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { useResolve } from "@/contexts/ResolveContext";
import { useAdobe } from "@/contexts/AdobeContext";
import { useIntegration } from "@/contexts/IntegrationContext";
import { useSettingsStore } from "@/stores/settings-store";
import { useOutputPanelStore } from "@/stores/output-panel-store";
import { useAudioPreview } from "@/contexts/AudioPreviewContext";
import { useErrorDialog } from "@/contexts/ErrorDialogContext";
import { describeError } from "@/components/transcription/utils";
import { ResolveApiError } from "@/api/resolve-api";
import { useTranslation } from "react-i18next";
import { PaneHeader } from "@/components/layout/pane-header";
import { useTranscriptionRun } from "@/contexts/TranscriptionRunContext";
import { cn } from "@/lib/utils";
import { type SubtitleDocumentListItem } from "@/utils/file-utils";

interface SubtitleViewerPanelProps {
  /**
   * Set when this transcript was opened from a list (a batch), so the header
   * leads back to it. History and Import then fold into an overflow menu to
   * leave the file name room.
   */
  back?: { label: string; count?: number; onClick: () => void };
  transcriptDocuments: SubtitleDocumentListItem[];
  isLoadingTranscriptDocuments: boolean;
  onTranscriptDocumentsRefresh: () => Promise<void>;
}

interface SearchActionButtonProps {
  button: React.ReactNode;
  tooltip: string;
  useAddon?: boolean;
}

function SearchActionButton({
  button,
  tooltip,
  useAddon = false,
}: SearchActionButtonProps) {
  const trigger = useAddon ? (
    <InputGroupAddon align="inline-end">{button}</InputGroupAddon>
  ) : (
    button
  );

  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

interface SearchSectionProps {
  headerClassName: string;
  t: (key: string) => string;
  searchQuery: string;
  replaceValue: string;
  searchCaseSensitive: boolean;
  searchWholeWord: boolean;
  showReplace: boolean;
  canReplace: boolean;
  searchInputRef: React.RefObject<HTMLInputElement>;
  onSearchQueryChange: (value: string) => void;
  onReplaceValueChange: (value: string) => void;
  onToggleCaseSensitive: () => void;
  onToggleWholeWord: () => void;
  onToggleReplace: () => void;
  onReplaceAll: () => void;
  searchPlaceholder: string;
  searchAriaLabel: string;
}

function SearchSection({
  headerClassName,
  t,
  searchQuery,
  replaceValue,
  searchCaseSensitive,
  searchWholeWord,
  showReplace,
  canReplace,
  searchInputRef,
  onSearchQueryChange,
  onReplaceValueChange,
  onToggleCaseSensitive,
  onToggleWholeWord,
  onToggleReplace,
  onReplaceAll,
  searchPlaceholder,
  searchAriaLabel,
}: SearchSectionProps) {
  const showClearButton = Boolean(searchQuery);
  const [isSearchFocused, setIsSearchFocused] = React.useState(false);

  // Case-sensitivity and whole-word only mean something once there is a query,
  // so they stay out of the resting state. Replace is deliberately excluded —
  // it opens find-and-replace rather than modifying the query, and this is its
  // only entry point, so hiding it would bury the feature.
  const showQueryModifiers =
    isSearchFocused || Boolean(searchQuery) || searchCaseSensitive || searchWholeWord;

  const searchActions = [
    showClearButton ? (
      <SearchActionButton
        key="clear"
        button={
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-full text-muted-foreground hover:text-foreground"
            onClick={() => onSearchQueryChange("")}
          >
            <X className="size-4" />
          </Button>
        }
        tooltip={searchAriaLabel}
      />
    ) : null,
    showQueryModifiers ? (
    <SearchActionButton
      key="case-sensitive"
      button={
        <Button
          type="button"
          variant={searchCaseSensitive ? "default" : "ghost"}
          size="icon"
          className="size-7 text-xs rounded-full"
          onClick={onToggleCaseSensitive}
        >
          Aa
        </Button>
      }
      tooltip={t("subtitles.search.caseMatch")}
      useAddon
    />
    ) : null,
    showQueryModifiers ? (
    <SearchActionButton
      key="whole-word"
      button={
        <Button
          type="button"
          variant={searchWholeWord ? "default" : "ghost"}
          size="icon"
          className="size-7 text-xs rounded-full"
          onClick={onToggleWholeWord}
        >
          W
        </Button>
      }
      tooltip={t("subtitles.search.wholeWord")}
      useAddon
    />
    ) : null,
    <SearchActionButton
      key="replace-toggle"
      button={
        <Button
          type="button"
          variant={showReplace ? "default" : "ghost"}
          size="icon"
          className="size-7 rounded-full"
          onClick={onToggleReplace}
        >
          <Repeat2 className="size-4" />
        </Button>
      }
      tooltip={t("subtitles.search.replaceAll")}
      useAddon
    />,
  ].filter(Boolean);

  const searchInput = (
    <InputGroup
      className="rounded-xl overflow-hidden border-slate-200 dark:border-slate-800 bg-card/50"
      onFocus={() => setIsSearchFocused(true)}
      onBlur={(e) => {
        // Focus moving to one of the group's own buttons must not collapse it.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsSearchFocused(false);
        }
      }}
    >
      <InputGroupAddon align="inline-start" className="text-muted-foreground pr-1">
        <Search className="size-4" />
      </InputGroupAddon>
      <InputGroupInput
        ref={searchInputRef}
        placeholder={searchPlaceholder}
        value={searchQuery}
        onChange={(e) => onSearchQueryChange(e.target.value)}
        aria-label={searchAriaLabel}
        className="text-sm px-2"
      />
      {searchActions}
    </InputGroup>
  );

  const replaceSection = (
    <div className="flex w-full items-center rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-card/50 focus-within:ring-1 focus-within:ring-ring">
      <div className="pl-3 text-muted-foreground flex items-center justify-center">
        <CornerDownRight className="size-4" />
      </div>
      <Input
        placeholder={t("subtitles.search.replaceWithPlaceholder")}
        value={replaceValue}
        onChange={(e) => onReplaceValueChange(e.target.value)}
        className="flex-1 text-sm pl-2 pr-3 border-0 bg-transparent shadow-none focus-visible:ring-0 rounded-none"
      />
      <Button
        type="button"
        variant="default"
        disabled={!canReplace}
        onClick={onReplaceAll}
        className="rounded-none px-4 bg-[#0a0a0b] hover:bg-[#0a0a0b]/90 text-white border-l border-slate-200 dark:border-slate-800"
      >
        {t("subtitles.search.replaceAll")}
      </Button>
    </div>
  );

  return (
    <div className={headerClassName}>
      <div className="flex flex-col gap-1.5">
        {searchInput}
        {showReplace && replaceSection}
      </div>
    </div>
  );
}

interface SubtitleContentProps {
  subtitlesLength: number;
  /** A transcript is open, so an empty list means the run found no speech. */
  hasDocument: boolean;
  searchQuery: string;
  searchCaseSensitive: boolean;
  searchWholeWord: boolean;
  selectedIndex: number | null;
  onSelectedIndexChange: (index: number | null) => void;
  onJumpToTime: (seconds: number) => Promise<void>;
  onMatchCountChange: (count: number) => void;
  t: (key: string) => string;
  transcriptDocuments: SubtitleDocumentListItem[];
  isLoadingTranscriptDocuments: boolean;
  onTranscriptDocumentsRefresh: () => Promise<void>;
}

function SubtitleContent({
  subtitlesLength,
  hasDocument,
  searchQuery,
  searchCaseSensitive,
  searchWholeWord,
  selectedIndex,
  onSelectedIndexChange,
  onJumpToTime,
  onMatchCountChange,
  t,
  transcriptDocuments,
  isLoadingTranscriptDocuments,
  onTranscriptDocumentsRefresh,
}: SubtitleContentProps) {
  const contentClassName =
    subtitlesLength > 0
      ? "flex-1 overflow-y-auto min-h-0 px-0 relative z-0"
      : "flex-1 overflow-hidden min-h-0 px-0 relative z-0";

  return (
    <div className={contentClassName}>
      {subtitlesLength > 0 ? (
        <SubtitleList
          searchQuery={searchQuery}
          searchCaseSensitive={searchCaseSensitive}
          searchWholeWord={searchWholeWord}
          selectedIndex={selectedIndex}
          onSelectedIndexChange={onSelectedIndexChange}
          onJumpToTime={onJumpToTime}
          onMatchCountChange={onMatchCountChange}
          itemClassName="hover:bg-muted dark:hover:bg-slate-900 transition-colors"
        />
      ) : (
        <div className="flex h-full min-h-0 flex-col items-center justify-center px-8 text-center">
          <p className="text-sm text-foreground">
            {hasDocument
              ? t("completion.noSpeechDetected")
              : t("subtitles.empty.noSubtitlesAvailable")}
          </p>
          <TranscriptHistoryPopover
            subtitleDocuments={transcriptDocuments}
            isLoading={isLoadingTranscriptDocuments}
            onTranscriptOpen={() => {}}
            onRefresh={onTranscriptDocumentsRefresh}
            align="center"
            side="top"
            trigger={
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-4"
                aria-label={t("subtitles.previousSubtitles")}
              >
                <History className="size-4" />
                {t("subtitles.previousSubtitles")}
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
}

export function SubtitleViewerPanel({
  back,
  transcriptDocuments,
  isLoadingTranscriptDocuments,
  onTranscriptDocumentsRefresh,
}: SubtitleViewerPanelProps) {
  const [searchQuery, setSearchQuery] = React.useState("");
  const [searchCaseSensitive, setSearchCaseSensitive] = React.useState(false);
  const [searchWholeWord, setSearchWholeWord] = React.useState(false);
  const [showReplace, setShowReplace] = React.useState(false);
  const [replaceValue, setReplaceValue] = React.useState("");
  const [selectedIndex, setSelectedIndex] = React.useState<number | null>(null);
  const [showReformat, setShowReformat] = React.useState(false);
  const [matchCount, setMatchCount] = React.useState(0);
  const [isAddingToTimeline, setIsAddingToTimeline] = React.useState(false);
  const [justSent, setJustSent] = React.useState(false);
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  const {
    subtitles,
    currentSubtitleDocumentFilename,
    currentSubtitleDocumentSourceName,
    updateSubtitles,
    flushPendingSubtitleSave,
    exportSubtitlesAs,
    importSubtitles,
    reformatSubtitles,
    speakers,
  } = useSubtitleDocument();

  const {
    timelineInfo: resolveTimeline,
    pushToTimeline: resolvePush,
    jumpToTime: resolveJumpToTime,
  } = useResolve();

  const {
    timelineInfo: adobeTimeline,
    pushToTimeline: adobePush,
    jumpToTime: adobeJumpToTime,
  } = useAdobe();

  const { selectedIntegration } = useIntegration();
  const isAdobeActive =
    selectedIntegration === "premiere" ||
    selectedIntegration === "aftereffects";

  const timelineInfo = isAdobeActive ? adobeTimeline : resolveTimeline;

  // The store keeps `expanded` true through the sheet's exit animation, but
  // the viewer's chrome — title, document actions, header rule — should revert
  // as soon as the close starts, otherwise it reads as lag.
  const outputActive = useOutputPanelStore((s) => s.expanded && !s.closing);
  const requestCloseOutputPanel = useOutputPanelStore((s) => s.requestClose);
  const resetOutputPanel = useOutputPanelStore((s) => s.reset);

  const pushToTimeline = isAdobeActive
    ? (
        filename?: string,
        _selectedTemplate?: string,
        _selectedOutputTrack?: string,
        _presetSettings?: Record<string, unknown>,
      ) => adobePush(filename)
    : resolvePush;

  const jumpToTime = isAdobeActive ? adobeJumpToTime : resolveJumpToTime;

  const { seekToTime: seekAudioPreview } = useAudioPreview();
  const { showError } = useErrorDialog();

  // When a timestamp is clicked, jump the connected timeline AND seek the
  // local audio preview (if one is loaded) to the same position.
  const handleJumpToTime = React.useCallback(
    async (seconds: number) => {
      seekAudioPreview(seconds);
      // Standalone has no timeline to seek.
      if (selectedIntegration === "standalone") return;
      await jumpToTime(seconds);
    },
    [jumpToTime, seekAudioPreview, selectedIntegration],
  );

  const { t } = useTranslation();
  const { startNew } = useTranscriptionRun();
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const sourceName = currentSubtitleDocumentSourceName?.trim() || null;
  const documentTitle = sourceName ?? t("subtitles.title");
  const handleImport = () => {
    void importSubtitles(useSettingsStore.getState(), null, "");
  };
  const hasSubtitles = subtitles.length > 0;

  React.useEffect(() => {
    setJustSent(false);
  }, [subtitles]);

  // Reopening the viewer should always land on the transcript, never on a
  // sheet left expanded from a previous session.
  React.useEffect(() => resetOutputPanel, [resetOutputPanel]);

  // Escape backs out of the output sheet.
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && useOutputPanelStore.getState().expanded) {
        requestCloseOutputPanel();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [requestCloseOutputPanel]);

  

  const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const buildFindRegExp = React.useCallback(() => {
    const q = (searchQuery ?? "").trim();
    if (!q) return null;
    const escaped = escapeRegExp(q);
    const pattern = searchWholeWord ? `\\b${escaped}\\b` : escaped;
    const flags = searchCaseSensitive ? "g" : "gi";
    return new RegExp(pattern, flags);
  }, [searchCaseSensitive, searchQuery, searchWholeWord]);

  const canReplace = Boolean(searchQuery.trim());
  const isIntegrationConnected = isAdobeActive
    ? Boolean(adobeTimeline?.timelineId)
    : Boolean(resolveTimeline?.timelineId);
  const shellClassName = "flex h-full min-h-0 flex-col overflow-hidden";
  const headerClassName = "shrink-0 p-3 pt-0 pb-1";

  const handleReplaceAll = () => {
    const re = buildFindRegExp();
    if (!re) return;
    const next = subtitles.map((s) => ({
      ...s,
      text: (s.text ?? "").replace(re, replaceValue),
    }));
    updateSubtitles(next);
  };

  const handleApplyReformat = async () => {
    try {
      await flushPendingSubtitleSave();
      const timelineId = timelineInfo?.timelineId || "";
      await reformatSubtitles(useSettingsStore.getState(), null, timelineId);
      setShowReformat(false);
    } catch (error) {
      console.error("Failed to reformat subtitles:", error);
      const { title, message, detail } = describeError(
        error,
        t("errorDialog.reformatFailed"),
      );
      showError({ title, message, detail });
    }
  };

  const handleAddToTimeline = async (
    selectedOutputTrack: string,
    selectedTemplate: string,
    presetSettings?: Record<string, unknown>,
  ) => {
    try {
      if (!currentSubtitleDocumentFilename) {
        console.error("No active subtitle document to add to timeline");
        return;
      }

      // Flush any debounced subtitle edits to disk before the Lua server reads
      // the file.
      await flushPendingSubtitleSave();

      setIsAddingToTimeline(true);
      await pushToTimeline(
        currentSubtitleDocumentFilename,
        selectedTemplate,
        selectedOutputTrack,
        presetSettings,
      );
      setJustSent(true);
    } catch (error) {
      console.error("Failed to add to timeline:", error);
      const { title, message, detail } = describeError(
        error,
        t("errorDialog.addToTimelineFailed", "Couldn't add subtitles to timeline"),
      );
      // A Resolve-side code lets us replace the raw English message with a
      // localized one ("clips_blocked" = every clip was a blocked append).
      const localized =
        error instanceof ResolveApiError && error.code === "clips_blocked"
          ? t("errorDialog.clipsBlocked")
          : message;
      showError({ title, message: localized, detail });
    } finally {
      setIsAddingToTimeline(false);
    }
  };

  const handleExport = React.useCallback(
    async (format: ExportFormat) => {
      await exportSubtitlesAs(format, subtitles, speakers);
    },
    [exportSubtitlesAs, subtitles, speakers],
  );

  return (
    <div className={shellClassName}>
      <PaneHeader
        side="right"
        back={outputActive ? undefined : back}
        // The transcript is named after what was transcribed, so the header
        // says which one is open; the generic title is only a fallback.
        title={outputActive ? t("captions.title") : documentTitle}
        titleTooltip={!outputActive && Boolean(sourceName)}
        className={cn("transition-colors duration-150", !outputActive && "border-transparent")}
        actions={
          // Document actions belong to the transcript, so they go away while
          // the output sheet is up and can't be used where they don't apply.
          !outputActive && (
            <>
              {back ? (
                <TranscriptHistoryPopover
                  subtitleDocuments={transcriptDocuments}
                  isLoading={isLoadingTranscriptDocuments}
                  onTranscriptOpen={() => {}}
                  onRefresh={onTranscriptDocumentsRefresh}
                  open={historyOpen}
                  onOpenChange={setHistoryOpen}
                  anchorOnly
                  trigger={
                    <span className="inline-flex">
                      <DropdownMenu>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={t("workspace.moreActions")}
                              >
                                <MoreHorizontal />
                              </Button>
                            </DropdownMenuTrigger>
                          </TooltipTrigger>
                          <TooltipContent side="bottom">
                            {t("workspace.moreActions")}
                          </TooltipContent>
                        </Tooltip>
                        <DropdownMenuContent
                          align="end"
                          // Focus going back to the button would count as a
                          // click outside the history list and shut it.
                          onCloseAutoFocus={(event) => event.preventDefault()}
                        >
                          <DropdownMenuItem
                            onSelect={() => window.setTimeout(() => setHistoryOpen(true), 0)}
                          >
                            <History className="size-4" />
                            {t("subtitles.previousSubtitles")}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={handleImport}>
                            <FileUp className="size-4" />
                            {t("importExport.importTab")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </span>
                  }
                />
              ) : (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("importExport.importTab")}
                        onClick={handleImport}
                      >
                        <FileUp />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {t("importExport.importTab")}
                    </TooltipContent>
                  </Tooltip>
                  <TranscriptHistoryPopover
                    subtitleDocuments={transcriptDocuments}
                    isLoading={isLoadingTranscriptDocuments}
                    onTranscriptOpen={() => {}}
                    onRefresh={onTranscriptDocumentsRefresh}
                    tooltipLabel={t("subtitles.previousSubtitles")}
                    trigger={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("subtitles.previousSubtitles")}
                      >
                        <History />
                      </Button>
                    }
                  />
                </>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="ml-1 shrink-0 gap-1"
                    onClick={() => void startNew()}
                  >
                    <Plus className="size-4" />
                    {t("workspace.new")}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {t("common.startNewTranscription")}
                </TooltipContent>
              </Tooltip>
            </>
          )
        }
      />

      {/* The transcript is handed to OutputPanel so the settings sheet can
          overlay it rather than replace it — it stays mounted (keeping scroll
          position) and is already on screen as the sheet animates away. */}
      <OutputPanel
        timelineInfo={timelineInfo}
        isConnected={isIntegrationConnected}
        onAddToTimeline={handleAddToTimeline}
        onExport={handleExport}
        isAdding={isAddingToTimeline}
        justSent={justSent}
      >
        {hasSubtitles && (
          <SearchSection
            headerClassName={headerClassName}
            t={t}
            searchQuery={searchQuery}
            replaceValue={replaceValue}
            searchCaseSensitive={searchCaseSensitive}
            searchWholeWord={searchWholeWord}
            showReplace={showReplace}
            canReplace={canReplace}
            searchInputRef={searchInputRef}
            onSearchQueryChange={setSearchQuery}
            onReplaceValueChange={setReplaceValue}
            onToggleCaseSensitive={() =>
              setSearchCaseSensitive((value) => !value)
            }
            onToggleWholeWord={() => setSearchWholeWord((value) => !value)}
            onToggleReplace={() => setShowReplace((value) => !value)}
            onReplaceAll={handleReplaceAll}
            searchPlaceholder={t("subtitles.searchPlaceholder")}
            searchAriaLabel={t("subtitles.searchAria")}
          />
        )}

        {hasSubtitles && (
          <TranscriptStatusRow
            subtitleCount={subtitles.length}
            matchCount={searchQuery.trim() ? matchCount : null}
            showReformat={showReformat}
            onReformatOpenChange={setShowReformat}
            onApplyReformat={handleApplyReformat}
          />
        )}

        <SubtitleContent
          subtitlesLength={subtitles.length}
          hasDocument={Boolean(currentSubtitleDocumentFilename)}
          searchQuery={searchQuery}
          searchCaseSensitive={searchCaseSensitive}
          searchWholeWord={searchWholeWord}
          selectedIndex={selectedIndex}
          onSelectedIndexChange={setSelectedIndex}
          onJumpToTime={handleJumpToTime}
          onMatchCountChange={setMatchCount}
          t={t}
          transcriptDocuments={transcriptDocuments}
          isLoadingTranscriptDocuments={isLoadingTranscriptDocuments}
          onTranscriptDocumentsRefresh={onTranscriptDocumentsRefresh}
        />
      </OutputPanel>
    </div>
  );
}
