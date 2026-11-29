import * as React from "react"
import { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext"
import { IconButton, PillButton } from "@/components/kit"
import { ButtonGroup } from "@/components/ui/button-group"
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Trash2, X } from "lucide-react"
import { deleteCaptionAt, insertCaptionAfter } from "@/utils/subtitle-caption-ops"
import { useTranslation } from "react-i18next"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useWorkspaceStore } from "@/stores/workspace-store"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { CaptionTimingEditor } from "@/components/subtitles/caption-timing-editor"
import { cn } from "@/lib/utils"
import { retimeSubtitle } from "@/utils/caption-timing"
import { nextSpeakerOption, reassignCaptionSpeaker } from "@/utils/speaker-reassign"
import { speakerIdBase as speakerIdBaseOf, speakerIndexOf } from "@/utils/speaker-label"
import { moveEdgeWord, type WordMoveDirection } from "@/utils/word-move"

const ESTIMATED_SUBTITLE_ROW_HEIGHT = 48;
const SUBTITLE_ROW_OVERSCAN = 8;
const MAX_MOVE_HISTORY = 100;

interface SubtitleListProps {
    searchQuery?: string;
    searchCaseSensitive?: boolean;
    searchWholeWord?: boolean;
    className?: string;
    itemClassName?: string;
    isLoading?: boolean;
    error?: string | null;
    selectedIndex?: number | null;
    onSelectedIndexChange?: (index: number | null) => void;
    onJumpToTime?: (seconds: number) => Promise<void>;
    /** Reports how many subtitles survive the active search filter. */
    onMatchCountChange?: (count: number) => void;
}

const SubtitleList = ({
    searchQuery = "",
    searchCaseSensitive = false,
    searchWholeWord = false,
    className = "",
    itemClassName = "",
    isLoading = false,
    error = null,
    selectedIndex: controlledSelectedIndex,
    onSelectedIndexChange,
    onJumpToTime,
    onMatchCountChange,
}: SubtitleListProps) => {
    const { t } = useTranslation();
    const shortcutModifier = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl";
    const { subtitles, updateSubtitles, currentSubtitleDocumentFilename, subtitleLanguage, speakers, reformatGeneration } = useSubtitleDocument();
    const speakerFilter = useWorkspaceStore((s) => s.speakerFilter);
    const revealSpeaker = useWorkspaceStore((s) => s.revealSpeaker);
    const isNarrow = useWorkspaceStore((s) => s.isNarrow);
    const [uncontrolledSelectedIndex, setUncontrolledSelectedIndex] = useState<number | null>(null);
    const selectedIndex = controlledSelectedIndex ?? uncontrolledSelectedIndex;

    const [draftText, setDraftText] = useState<string>("");
    const [originalText, setOriginalText] = useState<string>("");
    const inlineEditorRef = useRef<HTMLDivElement>(null);
    const subtitlesRef = useRef(subtitles);
    const lastSubtitlesPropRef = useRef(subtitles);
    // Each snapshot remembers the row to select when it is restored, since
    // adding or removing a caption shifts the rows after it.
    type MoveSnapshot = { subtitles: typeof subtitles; index: number };
    const moveHistoryRef = useRef<{ past: MoveSnapshot[]; future: MoveSnapshot[] }>({ past: [], future: [] });
    const [editingSubtitleId, setEditingSubtitleId] = React.useState<number | null>(null);
    // Arrow keys move through the speaker list ahead of the assigned speaker.
    // The tab stop has to follow that highlight, or Tab jumps back to the assignment.
    const [speakerFocusIndex, setSpeakerFocusIndex] = useState<number | null>(null);

    const containerRef = useRef<HTMLDivElement>(null);

    // A move replaces the editor's DOM text, so the browser's native text undo
    // cannot restore the two affected subtitles. Keep a separate move history.
    if (lastSubtitlesPropRef.current !== subtitles) {
        if (subtitlesRef.current !== subtitles) {
            moveHistoryRef.current = { past: [], future: [] };
        }
        subtitlesRef.current = subtitles;
        lastSubtitlesPropRef.current = subtitles;
    }
    useEffect(() => {
        moveHistoryRef.current = { past: [], future: [] };
    }, [currentSubtitleDocumentFilename]);

    const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const matchesQuery = useCallback((text: string, query: string) => {
        if (!query.trim()) return true;
        if (!text) return false;

        if (searchWholeWord) {
            const escaped = escapeRegExp(query.trim());
            const flags = searchCaseSensitive ? "g" : "gi";
            const re = new RegExp(`\\b${escaped}\\b`, flags);
            return re.test(text);
        }

        if (searchCaseSensitive) {
            return text.includes(query);
        }
        return text.toLowerCase().includes(query.toLowerCase());
    }, [searchCaseSensitive, searchWholeWord]);

    // speaker_id can be either 0-based ("0", "1", ...) or 1-based ("1", "2", ...).
    // Detect base once per transcript so Speaker 1 doesn't get mislabeled as Speaker 2.
    const speakerIdBase = useMemo(() => speakerIdBaseOf(subtitles), [subtitles]);

    const getSpeakerIndex = useCallback(
        (speakerId: string | undefined) => speakerIndexOf(speakerId, speakers.length, speakerIdBase),
        [speakerIdBase, speakers.length],
    );

    const searchMatches = useMemo(() => {
        const query = searchQuery ?? "";
        return subtitles
            .map((subtitle, index) => ({ subtitle, index }))
            .filter(({ subtitle }) => {
                if (
                    speakerFilter !== null &&
                    (!subtitle.speaker_id || getSpeakerIndex(subtitle.speaker_id) !== speakerFilter)
                ) {
                    return false;
                }
                if (!query.trim()) return true;
                
                // Check speaker name match
                let speakerMatch = false;
                if (subtitle.speaker_id) {
                    const speakerIndex = getSpeakerIndex(subtitle.speaker_id);
                    const speakerName = speakers[speakerIndex]?.name;
                    if (speakerName) {
                        speakerMatch = searchCaseSensitive
                            ? speakerName.includes(query)
                            : speakerName.toLowerCase().includes(query.toLowerCase());
                    }
                }
                
                return matchesQuery(subtitle.text ?? "", query) || speakerMatch;
            });
    }, [subtitles, searchQuery, matchesQuery, searchCaseSensitive, speakers, getSpeakerIndex, speakerFilter]);

    // The row being edited stays visible during a search, so a caption that is
    // added, or edited until it no longer matches, keeps its editor.
    const filteredSubtitleItems = useMemo(() => {
        const index = selectedIndex ?? -1;
        const selected = subtitles[index];
        if (!selected || searchMatches.some(item => item.index === index)) return searchMatches;
        const items = [...searchMatches];
        const at = items.findIndex(item => item.index > index);
        items.splice(at < 0 ? items.length : at, 0, { subtitle: selected, index });
        return items;
    }, [searchMatches, selectedIndex, subtitles]);

    useEffect(() => {
        onMatchCountChange?.(searchMatches.length);
    }, [searchMatches.length, onMatchCountChange]);

    // Keep the row whose timing is being edited mounted while it scrolls out
    // of view, so its unsaved times survive.
    const [timingSubtitleId, setTimingSubtitleId] = useState<number | null>(null);
    const pinnedRow = timingSubtitleId === null
        ? -1
        : filteredSubtitleItems.findIndex(item => item.subtitle.id === timingSubtitleId);
    const rangeExtractor = useCallback((range: Range) => {
        const rows = defaultRangeExtractor(range);
        return pinnedRow < 0 || rows.includes(pinnedRow) ? rows : [...rows, pinnedRow].sort((a, b) => a - b);
    }, [pinnedRow]);

    const rowVirtualizer = useVirtualizer({
        count: filteredSubtitleItems.length,
        rangeExtractor,
        getScrollElement: () => containerRef.current?.parentElement ?? null,
        estimateSize: () => ESTIMATED_SUBTITLE_ROW_HEIGHT,
        getItemKey: (index: number) => filteredSubtitleItems[index]?.subtitle.id ?? index,

        overscan: SUBTITLE_ROW_OVERSCAN,
    });

    // Reformatting replaces every cue, so the list would otherwise jump. Track
    // the time at the top of the view while scrolling, and after a reformat
    // bring the cue that now holds that moment back to the top.
    const topCueTimeRef = useRef<number | null>(null);
    const itemsRef = useRef(filteredSubtitleItems);
    itemsRef.current = filteredSubtitleItems;
    const hasRows = filteredSubtitleItems.length > 0;
    useEffect(() => {
        const scrollElement = containerRef.current?.parentElement;
        if (!scrollElement) return;
        const recordTop = () => {
            const top = rowVirtualizer
                .getVirtualItems()
                .find((row) => row.end > scrollElement.scrollTop + 1);
            topCueTimeRef.current = top ? itemsRef.current[top.index]?.subtitle.start ?? null : null;
        };
        recordTop();
        scrollElement.addEventListener("scroll", recordTop, { passive: true });
        return () => scrollElement.removeEventListener("scroll", recordTop);
    }, [rowVirtualizer, hasRows]);

    const handledReformatRef = useRef(reformatGeneration);
    useLayoutEffect(() => {
        if (handledReformatRef.current === reformatGeneration) return;
        handledReformatRef.current = reformatGeneration;
        const time = topCueTimeRef.current;
        if (time === null) return;
        const index = filteredSubtitleItems.findIndex((item) => item.subtitle.end > time);
        if (index >= 0) rowVirtualizer.scrollToIndex(index, { align: "start" });
    }, [reformatGeneration, filteredSubtitleItems, rowVirtualizer]);

    // Handle click outside to deselect subtitle
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            // Check if the click is outside the subtitle list container
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setSelectedIndex(null);
            }
        };

        // Add global click listener when a subtitle is selected
        if (selectedIndex !== null) {
            document.addEventListener('mousedown', handleClickOutside);
            return () => {
                document.removeEventListener('mousedown', handleClickOutside);
            };
        }
    }, [selectedIndex]);

    const setSelectedIndex = (index: number | null) => {
        if (controlledSelectedIndex !== undefined) {
            onSelectedIndexChange?.(index);
            return;
        }
        setUncontrolledSelectedIndex(index);
        onSelectedIndexChange?.(index);
    };

    const selectSubtitle = useCallback((index: number) => {
        if (selectedIndex === index) return;
        const initial = subtitles[index]?.text ?? "";
        setSelectedIndex(index);
        setDraftText(initial);
        setOriginalText(initial);
    }, [selectedIndex, subtitles]);

    useEffect(() => {
        if (selectedIndex === null) return;
        if (draftText !== originalText) return;
        const latest = subtitles[selectedIndex]?.text ?? "";
        if (latest !== draftText) {
            setDraftText(latest);
            setOriginalText(latest);
        }
    }, [draftText, originalText, selectedIndex, subtitles]);

    useEffect(() => {
        if (selectedIndex === null) return;
        inlineEditorRef.current?.focus();
        if (inlineEditorRef.current && inlineEditorRef.current.innerText !== draftText) {
            inlineEditorRef.current.innerText = draftText;
        }

        if (inlineEditorRef.current) {
            const el = inlineEditorRef.current;
            const range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
        }
    }, [selectedIndex]);

    const parseSeconds = (seconds: number | string): number => {
        const parsed = typeof seconds === 'string' ? parseFloat(seconds) : seconds;
        return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
    };
    // Use the same time format for every row so the time column stays aligned.
    const showHours = useMemo(
        () => subtitles.some((s) => parseSeconds(s.start) >= 3600),
        [subtitles]
    );

    const formatTimecode = (seconds: number | string): string => {
        const sec = parseSeconds(seconds);
        const secs = Math.floor(sec % 60).toString().padStart(2, '0');
        if (!showHours) return `${Math.floor(sec / 60)}:${secs}`;
        const hours = Math.floor(sec / 3600);
        const minutes = Math.floor((sec % 3600) / 60);
        return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs}`;
    };

    const splitIntoWords = (text: string) => {
        const trimmed = (text ?? "").trim();
        if (!trimmed) return [] as string[];
        return trimmed.split(/\s+/g);
    };

    const showSubtitles = (next: typeof subtitles, index: number) => {
        subtitlesRef.current = next;
        updateSubtitles(next);
        if (index !== selectedIndex) setSelectedIndex(index);
        const text = next[index]?.text ?? "";
        setDraftText(text);
        setOriginalText(text);
        if (inlineEditorRef.current) {
            const editor = inlineEditorRef.current;
            editor.innerText = text;
            const range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
        }
    };

    /** `index` is the row to select afterwards; `restoreIndex` is the row to
     * select when this change is undone. */
    const recordMove = (next: typeof subtitles, index: number, restoreIndex = index) => {
        const history = moveHistoryRef.current;
        history.past.push({ subtitles: subtitlesRef.current, index: restoreIndex });
        if (history.past.length > MAX_MOVE_HISTORY) history.past.shift();
        history.future = [];
        showSubtitles(next, index);
        if (index !== selectedIndex) setSelectedIndex(index);
    };

    const restoreMove = (from: MoveSnapshot[], to: MoveSnapshot[], index: number) => {
        const snapshot = from.pop();
        if (!snapshot) return;
        to.push({ subtitles: subtitlesRef.current, index });
        showSubtitles(snapshot.subtitles, snapshot.index);
        if (snapshot.index !== selectedIndex) setSelectedIndex(snapshot.index);
    };

    const undoMove = (index: number) => {
        const history = moveHistoryRef.current;
        restoreMove(history.past, history.future, index);
    };

    const redoMove = (index: number) => {
        const history = moveHistoryRef.current;
        restoreMove(history.future, history.past, index);
    };

    const assignSpeaker = (index: number, speakerIndex: number) => {
        const next = reassignCaptionSpeaker(subtitlesRef.current, index, speakerIndex, speakerIdBase);
        if (!next) return;
        // Like a text edit, this starts a new move history so undoing a word
        // move cannot put the caption back on its old speaker.
        moveHistoryRef.current = { past: [], future: [] };
        setSpeakerFocusIndex(speakerIndex);
        subtitlesRef.current = next;
        updateSubtitles(next);
    };

    const moveSpeakerOption = (event: React.KeyboardEvent<HTMLDivElement>) => {
        const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'));
        const current = options.indexOf(document.activeElement as HTMLButtonElement);
        if (current < 0) return;
        const next = nextSpeakerOption(current, options.length, event.key);
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        options.forEach((option, optionIndex) => {
            option.tabIndex = optionIndex === next ? 0 : -1;
        });
        setSpeakerFocusIndex(next);
        if (next !== current) options[next]?.focus();
    };

    const moveWord = (index: number, direction: WordMoveDirection) => {
        const result = moveEdgeWord(
            subtitlesRef.current,
            index,
            direction,
            inlineEditorRef.current?.innerText ?? draftText,
        );
        if (!result) return false;
        recordMove(result.subtitles, result.selectedIndex);
        return true;
    };

    const handleInsertCaptionAfter = (index: number) => {
        const next = insertCaptionAfter(subtitlesRef.current, index);
        if (next === subtitlesRef.current) return;
        recordMove(next, index + 1, index);
    };

    const handleDeleteCaption = (index: number) => {
        const result = deleteCaptionAt(subtitlesRef.current, index, subtitleLanguage);
        if (!result.ok) return;
        recordMove(result.subtitles, result.selectedIndex, index);
    };

    const handleMoveFirstWordToPrev = (index: number) => moveWord(index, "previous");

    const handleMoveLastWordToNext = (index: number) => moveWord(index, "next");

    const retimeCaption = (index: number, start: number, end: number) => {
        const result = retimeSubtitle(subtitlesRef.current, index, start, end);
        if ("error" in result) return result.error;
        // Like a text edit, a retime starts a new move history so undoing a
        // move cannot silently revert it.
        moveHistoryRef.current = { past: [], future: [] };
        subtitlesRef.current = result.subtitles;
        updateSubtitles(result.subtitles);
        return null;
    };

    const renderHighlightedText = (text: string, query: string) => {
        if (!query.trim() || !text) return text;

        const escaped = escapeRegExp(query.trim());
        const flags = searchCaseSensitive ? "g" : "gi";
        const re = searchWholeWord 
            ? new RegExp(`\\b(${escaped})\\b`, flags)
            : new RegExp(`(${escaped})`, flags);

        const parts = text.split(re);
        
        return parts.map((part, i) => {
            if (i % 2 === 1) {
                return (
                    <mark key={i} className="bg-yellow-200 dark:bg-yellow-900 text-inherit">
                        {part}
                    </mark>
                );
            }
            return part;
        });
    };

    if (isLoading) {
        return <div className="p-4 text-center text-muted-foreground">{t("subtitles.loading")}</div>;
    }

    if (error) {
        return <div className="p-4 text-center text-destructive">{error}</div>;
    }

    if (!filteredSubtitleItems || filteredSubtitleItems.length === 0) {
        return <div className="p-4 text-center text-muted-foreground">{t("subtitles.empty.noSubtitlesAvailable")}</div>;
    }

    return (
        <div
            ref={containerRef}
            className={`relative ${className}`}
            style={{ height: rowVirtualizer.getTotalSize() }}
        >
            {rowVirtualizer.getVirtualItems().map((virtualRow: any) => {

                const item = filteredSubtitleItems[virtualRow.index];
                if (!item) return null;
                const { subtitle, index } = item;
                const isSelected = selectedIndex === index;
                const speakerIndex = getSpeakerIndex(subtitle.speaker_id);
                const rowSpeaker = subtitle.speaker_id ? speakers[speakerIndex] : undefined;
                // Unnamed speakers read as "Speaker N", as in the Speakers tab.
                const rowSpeakerName = rowSpeaker
                    ? rowSpeaker.name || t("subtitles.speakerLabel", { number: speakerIndex + 1 })
                    : t("subtitles.unknownSpeaker");
                const actionClassName = cn(
                    "transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[open]:opacity-100",
                    !isSelected && "opacity-0",
                );

                return (
                    <div
                        key={subtitle.id}
                        data-index={virtualRow.index}
                        ref={rowVirtualizer.measureElement}
                        style={{ transform: `translateY(${virtualRow.start}px)` }}
                        className={cn(
                            "group absolute inset-x-2 top-0 flex items-start gap-2 rounded-[14px] px-3 py-3 text-sm leading-tight transition-colors duration-150 hover:bg-accent/60",
                            isSelected && "bg-accent",
                            itemClassName,
                        )}
                        onClick={() => selectSubtitle(index)}
                    >
                                    <div className="flex shrink-0 items-center gap-2">
                                        {subtitle.speaker_id && speakers.length > 0 ? (
                                                <Popover
                                                    open={editingSubtitleId === subtitle.id}
                                                    onOpenChange={(open) => {
                                                        setEditingSubtitleId(open ? subtitle.id : null);
                                                        setSpeakerFocusIndex(null);
                                                        // The speaker's settings live in the left pane;
                                                        // open them there, beside this cue. On a narrow
                                                        // window that would hide the list, so the
                                                        // popover offers it instead.
                                                        if (open && !useWorkspaceStore.getState().isNarrow) {
                                                            revealSpeaker(speakerIndex);
                                                        }
                                                    }}
                                                >
                                                    <PopoverTrigger asChild>
                                                        <IconButton
                                                            type="button"
                                                            variant="bare"
                                                            tooltip={false}
                                                            title={rowSpeakerName}
                                                            label={`${t("subtitles.changeSpeaker")}: ${rowSpeakerName}`}
                                                            className="size-5 rounded-full"
                                                            onClick={(e) => e.stopPropagation()}
                                                        >
                                                            <span
                                                                className="size-2.5 rounded-full border"
                                                                style={{
                                                                    backgroundColor: rowSpeaker?.style === "None" ? "transparent" : rowSpeaker?.color,
                                                                    borderColor: rowSpeaker?.color || "currentColor",
                                                                }}
                                                            />
                                                        </IconButton>
                                                    </PopoverTrigger>
                                                    {/* Opens over the subtitles, away from the left pane, where
                                                        this speaker's settings have just been opened. */}
                                                    <PopoverContent align="start" className="relative w-60 bg-card" onClick={(e) => e.stopPropagation()}>
                                                        <div>
                                                            <div className={cn("space-y-1 pr-8", isNarrow && rowSpeaker && "mb-3 border-b pb-3")}>
                                                                <p id={`assign-speaker-${subtitle.id}`} className="text-xs text-muted-foreground">{t("subtitles.changeSpeaker")}</p>
                                                                <div
                                                                    role="listbox"
                                                                    aria-labelledby={`assign-speaker-${subtitle.id}`}
                                                                    className="max-h-40 space-y-0.5 overflow-y-auto"
                                                                    onKeyDown={moveSpeakerOption}
                                                                >
                                                                    {speakers.map((speaker, speakerIndex) => {
                                                                        const selected = speakerIndex === getSpeakerIndex(subtitle.speaker_id);
                                                                        const tabStop = speakerIndex === (speakerFocusIndex ?? getSpeakerIndex(subtitle.speaker_id));
                                                                        return (
                                                                            <button
                                                                                key={speakerIndex}
                                                                                type="button"
                                                                                role="option"
                                                                                aria-selected={selected}
                                                                                tabIndex={tabStop ? 0 : -1}
                                                                                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${selected ? "bg-muted" : ""}`}
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    assignSpeaker(index, speakerIndex);
                                                                                }}
                                                                            >
                                                                                <Check className={`size-3.5 shrink-0 ${selected ? "opacity-100" : "opacity-0"}`} />
                                                                                <span className="truncate">{speaker.name || t("subtitles.speakerLabel", { number: speakerIndex + 1 })}</span>
                                                                            </button>
                                                                        );
                                                                    })}
                                                                </div>
                                                            </div>
                                                            {/* On a wide window the speaker is already open
                                                                in the left pane; on a narrow one it is hidden,
                                                                so offer the way there. */}
                                                            {rowSpeaker && isNarrow && (
                                                                <PillButton
                                                                    type="button"
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    className="h-8 w-full justify-start gap-2 px-2 text-xs"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        revealSpeaker(speakerIndex);
                                                                        useWorkspaceStore.getState().setNarrowPane("left");
                                                                        setEditingSubtitleId(null);
                                                                    }}
                                                                >
                                                                    <Pencil className="size-3.5" />
                                                                    <span className="truncate">
                                                                        {t("workspace.speakers.edit", { name: rowSpeakerName })}
                                                                    </span>
                                                                </PillButton>
                                                            )}
                                                            <IconButton
                                                                variant="bare"
                                                                label={t("common.close")}
                                                                tooltip={false}
                                                                className="absolute right-2 top-2 size-6"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setEditingSubtitleId(null);
                                                                }}
                                                            >
                                                                <X className="size-4" />
                                                            </IconButton>
                                                        </div>
                                                    </PopoverContent>
                                                </Popover>
                                        ) : speakers.length > 0 ? <span className="size-5" /> : null}
                                        <button
                                            type="button"
                                            title={t("subtitles.jumpToTimeline")}
                                            className={cn(
                                                "h-5 text-left font-mono text-xs tabular-nums text-muted-foreground hover:text-foreground",
                                                showHours ? "w-[8ch]" : "w-[5ch]",
                                            )}
                                            onClick={async (e) => {
                                                e.stopPropagation();
                                                await onJumpToTime?.(subtitle.start);
                                            }}
                                        >
                                            {formatTimecode(subtitle.start)}
                                        </button>
                                    </div>
                                    <div className="relative min-w-0 flex-1 break-words">
                                        {isSelected ? (
                                            <div
                                                ref={inlineEditorRef}
                                                contentEditable
                                                suppressContentEditableWarning
                                                autoCapitalize="off"
                                                autoCorrect="off"
                                                spellCheck={false}
                                                onInput={(e) => {
                                                    const nextText = (e.currentTarget.innerText ?? "").replace(/\r\n/g, "\n");
                                                    setDraftText(nextText);
                                                    // Native undo owns ordinary typing. A text edit starts a
                                                    // new history so a later undo cannot discard that edit.
                                                    moveHistoryRef.current = { past: [], future: [] };
                                                    const existing = subtitlesRef.current[index];
                                                    if (!existing) return;
                                                    const next = [...subtitlesRef.current];
                                                    next[index] = { ...existing, text: nextText };
                                                    subtitlesRef.current = next;
                                                    updateSubtitles(next);
                                                }}
                                                onClick={(e) => e.stopPropagation()}
                                                onKeyDown={(e) => {
                                                    const modifier = e.metaKey || e.ctrlKey;
                                                    if (modifier && !e.altKey) {
                                                        if (e.key === "ArrowUp" && !e.shiftKey) {
                                                            if (handleMoveFirstWordToPrev(index)) {
                                                                e.preventDefault();
                                                            }
                                                            return;
                                                        }
                                                        if (e.key === "ArrowDown" && !e.shiftKey) {
                                                            if (handleMoveLastWordToNext(index)) {
                                                                e.preventDefault();
                                                            }
                                                            return;
                                                        }
                                                        if (e.key.toLowerCase() === "z" && !e.shiftKey && moveHistoryRef.current.past.length > 0) {
                                                            e.preventDefault();
                                                            undoMove(index);
                                                            return;
                                                        }
                                                        if (((e.key.toLowerCase() === "z" && e.shiftKey) || (e.ctrlKey && e.key.toLowerCase() === "y")) && moveHistoryRef.current.future.length) {
                                                            e.preventDefault();
                                                            redoMove(index);
                                                            return;
                                                        }
                                                    }
                                                    if (e.key === "Escape") {
                                                        e.preventDefault();
                                                        if (inlineEditorRef.current) {
                                                            inlineEditorRef.current.innerText = originalText;
                                                        }
                                                        setDraftText(originalText);
                                                        moveHistoryRef.current = { past: [], future: [] };
                                                        const existing = subtitlesRef.current[index];
                                                        if (existing) {
                                                            const next = [...subtitlesRef.current];
                                                            next[index] = { ...existing, text: originalText };
                                                            subtitlesRef.current = next;
                                                            updateSubtitles(next);
                                                        }
                                                    }

                                                    if (e.key === "Enter" && !e.shiftKey) {
                                                        e.preventDefault();
                                                        inlineEditorRef.current?.blur();
                                                    }
                                                }}
                                                className="rounded-md text-foreground leading-relaxed whitespace-pre-line outline-none"
                                            />
                                        ) : (
                                            <div className="rounded-md pr-1 text-foreground leading-relaxed whitespace-pre-line">
                                                {renderHighlightedText(subtitle.text ?? "", searchQuery)}
                                            </div>
                                        )}

                                        {isSelected ? (
                                        <ButtonGroup className="mt-2 max-w-full flex-wrap">
                                            <Tooltip>
                                                <TooltipTrigger asChild>
                                                    <PillButton
                                                        variant="outline"
                                                        className="text-xs h-8"
                                                        disabled={index <= 0 || splitIntoWords(draftText).length === 0}
                                                        onMouseDown={(e) => e.preventDefault()}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleMoveFirstWordToPrev(index);
                                                        }}
                                                    >
                                                        <ArrowUp className="size-4" />
                                                        {t("subtitles.wordMove.firstWord")}
                                                    </PillButton>
                                                </TooltipTrigger>
                                                <TooltipContent className="max-w-60">
                                                    <p>{t("subtitles.wordMove.toPrevious", { shortcut: `${shortcutModifier}+↑` })}</p>
                                                </TooltipContent>
                                            </Tooltip>
                                            <Tooltip>
                                                <TooltipTrigger asChild>
                                                    <PillButton
                                                        variant="outline"
                                                        className="text-xs h-8"
                                                        disabled={index >= subtitles.length - 1 || splitIntoWords(draftText).length === 0}
                                                        onMouseDown={(e) => e.preventDefault()}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleMoveLastWordToNext(index);
                                                        }}
                                                    >
                                                        <ArrowDown className="size-4" />
                                                        {t("subtitles.wordMove.lastWord")}
                                                    </PillButton>
                                                </TooltipTrigger>
                                                <TooltipContent className="max-w-52">
                                                    <p>{t("subtitles.wordMove.toNext", { shortcut: `${shortcutModifier}+↓` })}</p>
                                                </TooltipContent>
                                            </Tooltip>
                                        </ButtonGroup>
                                        ) : null}
                                    </div>
                                    <div className="flex shrink-0 items-center -my-0.5">
                                        <CaptionTimingEditor
                                            start={subtitle.start}
                                            end={subtitle.end}
                                            onSave={(start, end) => retimeCaption(index, start, end)}
                                            onOpenChange={(open) => setTimingSubtitleId(open ? subtitle.id : null)}
                                            className={actionClassName}
                                        />
                                        <Tooltip>
                                            <TooltipTrigger asChild>
                                                <IconButton
                                                    type="button"
                                                    variant="bare"
                                                    tooltip={false}
                                                    className={cn("size-6 text-muted-foreground", actionClassName)}
                                                    onMouseDown={(e) => e.preventDefault()}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleInsertCaptionAfter(index);
                                                    }}
                                                    label={t("subtitles.captionActions.addAfter")}
                                                >
                                                    <Plus className="size-4" />
                                                </IconButton>
                                            </TooltipTrigger>
                                            <TooltipContent className="max-w-60">
                                                <p>{t("subtitles.captionActions.addAfterTitle")}</p>
                                            </TooltipContent>
                                        </Tooltip>
                                        {subtitles.length > 1 && (
                                            <Tooltip>
                                                <TooltipTrigger asChild>
                                                    <IconButton
                                                        type="button"
                                                        variant="bare"
                                                        tooltip={false}
                                                        className={cn("size-6 text-muted-foreground", actionClassName)}
                                                        onMouseDown={(e) => e.preventDefault()}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleDeleteCaption(index);
                                                        }}
                                                        label={t("subtitles.captionActions.deleteCaption")}
                                                    >
                                                        <Trash2 className="size-4" />
                                                    </IconButton>
                                                </TooltipTrigger>
                                                <TooltipContent className="max-w-60">
                                                    <p>{t("subtitles.captionActions.deleteCaptionTitle")}</p>
                                                </TooltipContent>
                                            </Tooltip>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
        </div>
    )
}

export { SubtitleList };
