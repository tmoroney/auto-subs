import * as React from "react"
import { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { defaultRangeExtractor, observeElementOffset, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext"
import {
    IconButton,
    Menu,
    MenuContent,
    MenuGroup,
    MenuGroupLabel,
    MenuItem,
    MenuRadioGroup,
    MenuRadioItem,
    MenuSeparator,
    MenuTrigger,
    Tooltip,
} from "@/components/kit"
import { ArrowDown, ArrowUp, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react"
import { SpeakerSwatch } from "@/components/shared/speaker-editor"
import { deleteCaptionAt, insertCaptionAfter } from "@/lib/subtitle-caption-ops"
import { useTranslation } from "react-i18next"
import { useSettingsStore } from "@/stores/settings-store"
import { useWorkspaceStore } from "@/stores/workspace-store"
import { CaptionTimingEditor } from "@/components/panes/subtitles/caption-timing-editor"
import { cn } from "@/lib/utils"
import { retimeSubtitle, type RetimeError } from "@/lib/caption-timing"
import { prefersReducedMotion } from "@/lib/draft-motion"
import { reassignCaptionSpeaker } from "@/lib/speaker-reassign"
import { speakerIdBase as speakerIdBaseOf, speakerIndexOf } from "@/lib/speaker-label"
import { moveEdgeWord, type WordMoveDirection } from "@/lib/word-move"
import type { Speaker, Subtitle } from "@/types"

const ESTIMATED_SUBTITLE_ROW_HEIGHT = 48;
const SUBTITLE_ROW_OVERSCAN = 8;
const MAX_MOVE_HISTORY = 100;
// Half of the action pill's 30px height.
const ACTION_BAR_OVERHANG_PX = 15;
const LIST_PADDING_TOP = 8;
const LIST_PADDING_BOTTOM = ACTION_BAR_OVERHANG_PX + 8;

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

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parseSeconds = (seconds: number | string): number => {
    const parsed = typeof seconds === 'string' ? parseFloat(seconds) : seconds;
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
};

function formatTimecode(seconds: number | string, showHours: boolean): string {
    const sec = parseSeconds(seconds);
    const secs = Math.floor(sec % 60).toString().padStart(2, '0');
    if (!showHours) return `${Math.floor(sec / 60)}:${secs}`;
    const hours = Math.floor(sec / 3600);
    const minutes = Math.floor((sec % 3600) / 60);
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs}`;
}

function highlightText(text: string, highlight: RegExp | null) {
    if (!highlight || !text) return text;
    return text.split(highlight).map((part, i) =>
        i % 2 === 1 ? (
            <mark key={i} className="bg-yellow-200 dark:bg-yellow-900 text-inherit">{part}</mark>
        ) : part,
    );
}

/**
 * What a row can ask the list to do. The object never changes identity, so
 * rows stay memoised; each call reads the list's latest state.
 */
interface RowActions {
    select: (index: number) => void;
    jump: (seconds: number) => void;
    speakerOpenChange: (subtitleId: number, open: boolean) => void;
    assignSpeaker: (index: number, speakerIndex: number) => void;
    /** Open this speaker's settings in the left pane. */
    editSpeaker: (speakerIndex: number) => void;
    moveWord: (index: number, direction: WordMoveDirection) => void;
    insertAfter: (index: number) => void;
    remove: (index: number) => void;
    retime: (index: number, start: number, end: number) => RetimeError | null;
    timingOpenChange: (subtitleId: number, open: boolean) => void;
}

interface SubtitleRowProps {
    subtitle: Subtitle;
    index: number;
    virtualIndex: number;
    start: number;
    isSelected: boolean;
    showHours: boolean;
    /** The transcript's speakers; when there are any, every row keeps a speaker column. */
    speakers: Speaker[];
    speaker: Speaker | undefined;
    speakerIndex: number;
    speakerName: string;
    isSpeakerOpen: boolean;
    isTimingOpen: boolean;
    canMovePrevious: boolean;
    canMoveNext: boolean;
    canDelete: boolean;
    highlight: RegExp | null;
    /** The inline editor, only for the selected row. */
    editor: React.ReactNode;
    shortcutModifier: string;
    className: string;
    actions: RowActions;
    measureRef: (element: HTMLDivElement | null) => void;
}

const stop = (e: React.SyntheticEvent) => e.stopPropagation();
// Row popups render into the page body. Left inside the row, WebKit can lay
// them out as part of it, which pushed the caption text aside.
// Keeps the inline editor focused when a row button is pressed.
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

const SubtitleRow = React.memo(function SubtitleRow({
    subtitle,
    index,
    virtualIndex,
    start,
    isSelected,
    showHours,
    speakers,
    speaker,
    speakerIndex,
    speakerName,
    isSpeakerOpen,
    isTimingOpen,
    canMovePrevious,
    canMoveNext,
    canDelete,
    highlight,
    editor,
    shortcutModifier,
    className,
    actions,
    measureRef,
}: SubtitleRowProps) {
    const { t } = useTranslation();
    const [hovered, setHovered] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    // The buttons and their popups mount only on the rows that show them, so
    // scrolling renders plain text. They float on the row's top edge rather
    // than taking a column, so the text keeps the full width and never
    // reflows when they appear.
    const showActions = hovered || isSelected || isTimingOpen || menuOpen;

    const speakerButton = (
        <IconButton
            size="xs"
            variant="bare"
            tooltip={isSpeakerOpen ? false : speakerName}
            label={`${t("subtitles.changeSpeaker")}: ${speakerName}`}
            onClick={(e) => {
                e.stopPropagation();
                if (!isSpeakerOpen) actions.speakerOpenChange(subtitle.id, true);
            }}
        >
            <span
                className="size-2.5 rounded-full border"
                style={{
                    backgroundColor: speaker?.style === "None" ? "transparent" : speaker?.color,
                    borderColor: speaker?.color || "currentColor",
                }}
            />
        </IconButton>
    );

    // Position without a transform so the action pill can stack above neighboring rows.
    return (
        <div
            data-index={virtualIndex}
            ref={measureRef}
            style={{ top: start }}
            className={cn(
                "absolute inset-x-2 flex items-baseline gap-2 rounded-[14px] px-3 py-3 text-sm leading-tight hover:bg-accent/60",
                isSelected && "bg-accent hover:bg-accent",
                className,
            )}
            onClick={() => actions.select(index)}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setHovered(false);
                }
            }}
        >
            <div className="flex shrink-0 items-baseline gap-2">
                {subtitle.speaker_id && speakers.length > 0 ? (
                    // The menu mounts only once opened, so scrolling renders a plain button.
                    isSpeakerOpen ? (
                        <Menu open onOpenChange={(open) => actions.speakerOpenChange(subtitle.id, open)}>
                            <MenuTrigger render={speakerButton} />
                            <MenuContent align="start" className="min-w-52" container={document.body} onClick={stop}>
                                <MenuGroup>
                                    <MenuGroupLabel>{t("subtitles.changeSpeaker")}</MenuGroupLabel>
                                    <MenuRadioGroup
                                        value={String(speakerIndex)}
                                        onValueChange={(value) => {
                                            actions.assignSpeaker(index, Number(value));
                                            actions.speakerOpenChange(subtitle.id, false);
                                        }}
                                    >
                                        {speakers.map((option, optionIndex) => (
                                            <MenuRadioItem key={optionIndex} value={String(optionIndex)}>
                                                <SpeakerSwatch speaker={option} />
                                                <span className="truncate">
                                                    {option.name || t("subtitles.speakerLabel", { number: optionIndex + 1 })}
                                                </span>
                                            </MenuRadioItem>
                                        ))}
                                    </MenuRadioGroup>
                                </MenuGroup>
                                {speaker && (
                                    <>
                                        <MenuSeparator />
                                        <MenuItem onSelect={() => actions.editSpeaker(speakerIndex)}>
                                            <Pencil className="size-4" />
                                            <span className="truncate">{t("workspace.speakers.edit", { name: speakerName })}</span>
                                        </MenuItem>
                                    </>
                                )}
                            </MenuContent>
                        </Menu>
                    ) : speakerButton
                ) : speakers.length > 0 ? <span className="size-6" /> : null}
                <Tooltip label={t("subtitles.jumpToTimeline")}>
                    <button
                        type="button"
                        className={cn(
                            "h-5 text-left font-mono text-xs tabular-nums text-muted-foreground hover:text-foreground",
                            showHours ? "w-[8ch]" : "w-[5ch]",
                        )}
                        onClick={(e) => {
                            e.stopPropagation();
                            actions.jump(subtitle.start);
                        }}
                    >
                        {formatTimecode(subtitle.start, showHours)}
                    </button>
                </Tooltip>
            </div>

            <div className="relative min-w-0 flex-1 break-words">
                {editor ? (
                    <React.Fragment key="editor">{editor}</React.Fragment>
                ) : (
                    <div key="display" className="rounded-md pr-1 text-foreground leading-relaxed whitespace-pre-line">
                        {highlightText(subtitle.text ?? "", highlight)}
                    </div>
                )}
            </div>

            {showActions && (
                <div className="absolute right-3 bottom-0 z-10 flex translate-y-1/2 items-center rounded-full border bg-[hsl(var(--slab-raised))] p-0.5 text-muted-foreground shadow-sm">
                        <IconButton
                            size="xs"
                            variant="bare"
                            label={t("subtitles.wordMove.toPrevious", { shortcut: `${shortcutModifier} + ↑` })}
                            disabled={!canMovePrevious}
                            onMouseDown={keepFocus}
                            onClick={(e) => {
                                e.stopPropagation();
                                actions.moveWord(index, "previous");
                            }}
                        >
                            <ArrowUp className="size-4" />
                        </IconButton>
                        <IconButton
                            size="xs"
                            variant="bare"
                            label={t("subtitles.wordMove.toNext", { shortcut: `${shortcutModifier} + ↓` })}
                            disabled={!canMoveNext}
                            onMouseDown={keepFocus}
                            onClick={(e) => {
                                e.stopPropagation();
                                actions.moveWord(index, "next");
                            }}
                        >
                            <ArrowDown className="size-4" />
                        </IconButton>
                        <CaptionTimingEditor
                            start={subtitle.start}
                            end={subtitle.end}
                            onSave={(from, to) => actions.retime(index, from, to)}
                            onOpenChange={(open) => actions.timingOpenChange(subtitle.id, open)}
                        />
                        <Menu onOpenChange={setMenuOpen}>
                            <MenuTrigger
                                render={
                                    <IconButton size="xs" variant="bare" label={t("workspace.moreActions")} onMouseDown={keepFocus} onClick={stop}>
                                        <MoreHorizontal className="size-4" />
                                    </IconButton>
                                }
                            />
                            <MenuContent align="end" container={document.body} onClick={stop}>
                                <MenuItem onSelect={() => actions.insertAfter(index)}>
                                    <Plus className="size-4" />
                                    {t("subtitles.captionActions.addAfter")}
                                </MenuItem>
                                <MenuItem disabled={!canDelete} onSelect={() => actions.remove(index)} className="text-destructive">
                                    <Trash2 className="size-4" />
                                    {t("subtitles.captionActions.deleteCaption")}
                                </MenuItem>
                            </MenuContent>
                        </Menu>
                </div>
            )}
        </div>
    );
});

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
    const { subtitles, updateSubtitles, currentSubtitleDocumentFilename, subtitleLanguage, speakers, documentFormatSettings, reformatGeneration } = useSubtitleDocument();
    const speakerFilter = useWorkspaceStore((s) => s.speakerFilter);
    const selectSpeaker = useWorkspaceStore((s) => s.selectSpeaker);
    const revealSpeaker = useWorkspaceStore((s) => s.revealSpeaker);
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

    // One pattern for every row's highlight, so rows only re-render when it changes.
    const highlight = useMemo(() => {
        const query = searchQuery.trim();
        if (!query) return null;
        const escaped = escapeRegExp(query);
        const flags = searchCaseSensitive ? "g" : "gi";
        return searchWholeWord ? new RegExp(`\\b(${escaped})\\b`, flags) : new RegExp(`(${escaped})`, flags);
    }, [searchQuery, searchCaseSensitive, searchWholeWord]);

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

    // Keep active editors mounted offscreen so their text, caret and unsaved times survive.
    const [timingSubtitleId, setTimingSubtitleId] = useState<number | null>(null);
    const timingRow = timingSubtitleId === null
        ? -1
        : filteredSubtitleItems.findIndex(item => item.subtitle.id === timingSubtitleId);
    const selectedRow = selectedIndex === null
        ? -1
        : filteredSubtitleItems.findIndex(item => item.index === selectedIndex);
    const rangeExtractor = useCallback((range: Range) => {
        const rows = defaultRangeExtractor(range);
        const visibleCount = rows.length;
        for (const index of [timingRow, selectedRow]) {
            if (index >= 0 && !rows.includes(index)) rows.push(index);
        }
        return rows.length === visibleCount ? rows : rows.sort((a, b) => a - b);
    }, [timingRow, selectedRow]);

    const rowVirtualizer = useVirtualizer({
        count: filteredSubtitleItems.length,
        rangeExtractor,
        getScrollElement: () => containerRef.current?.parentElement ?? null,
        estimateSize: () => ESTIMATED_SUBTITLE_ROW_HEIGHT,
        getItemKey: (index: number) => filteredSubtitleItems[index]?.subtitle.id ?? index,
        paddingStart: LIST_PADDING_TOP,
        paddingEnd: LIST_PADDING_BOTTOM,
        overscan: SUBTITLE_ROW_OVERSCAN,
        observeElementOffset: (instance, onChange) => observeElementOffset(instance, (offset, isScrolling) => {
            if (!isScrolling) instance.shouldAdjustScrollPositionOnItemSizeChange = undefined;
            onChange(offset, isScrolling);
        }),
        // Synchronous re-renders on every scroll event are what made scrolling
        // stutter; React batches them fine on its own.
        useFlushSync: false,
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

    const appliedLineCount = documentFormatSettings?.maxLinesPerSubtitle;
    const scrollFormatRef = useRef<{ filename: string | null; generation: number; lineCount: number } | null>(null);
    useLayoutEffect(() => {
        const previous = scrollFormatRef.current;
        const sameDocument = previous && previous.filename === currentSubtitleDocumentFilename;
        // Older transcripts have no stored format; use the line count shown when they opened.
        const lineCount = appliedLineCount ?? (sameDocument ? previous.lineCount : useSettingsStore.getState().maxLinesPerSubtitle);
        scrollFormatRef.current = { filename: currentSubtitleDocumentFilename, generation: reformatGeneration, lineCount };
        if (!sameDocument || previous.generation === reformatGeneration) return;

        const scrollElement = containerRef.current?.parentElement;
        if (previous.lineCount !== lineCount) {
            // Let the browser glide so the virtualizer keeps measuring rows along the way.
            const glide = !!scrollElement && scrollElement.scrollTop > 0 && !prefersReducedMotion();
            rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = glide ? () => false : undefined;
            // Reflow reuses cue IDs, so discard old sizes and remeasure rows already mounted.
            rowVirtualizer.measure();
            rowVirtualizer.getVirtualItems();
            containerRef.current?.querySelectorAll<HTMLDivElement>(":scope > [data-index]").forEach((row) => {
                rowVirtualizer.resizeItem(rowVirtualizer.indexFromElement(row), row.offsetHeight);
            });
            if (scrollElement && scrollElement.scrollTop > 0) {
                scrollElement.scrollTo({ top: 0, behavior: glide ? "smooth" : "instant" });
            } else {
                rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = undefined;
            }
            return;
        }
        // At the top, aligning the first cue would scroll away the list padding.
        if (!scrollElement || scrollElement.scrollTop <= 0) return;
        const time = topCueTimeRef.current;
        if (time === null) return;
        const index = filteredSubtitleItems.findIndex((item) => item.subtitle.end > time);
        if (index >= 0) rowVirtualizer.scrollToIndex(index, { align: "start" });
    }, [appliedLineCount, currentSubtitleDocumentFilename, reformatGeneration, filteredSubtitleItems, rowVirtualizer]);

    // A press outside the list deselects the row, unless it lands in one of
    // the row's own popups.
    useEffect(() => {
        if (selectedIndex === null) return;
        const handleClickOutside = (event: MouseEvent) => {
            const target = event.target as Element;
            if (containerRef.current?.contains(target) || target.closest?.(".k-popup")) return;
            setSelectedIndex(null);
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [selectedIndex]);

    const setSelectedIndex = (index: number | null) => {
        if (controlledSelectedIndex !== undefined) {
            onSelectedIndexChange?.(index);
            return;
        }
        setUncontrolledSelectedIndex(index);
        onSelectedIndexChange?.(index);
    };

    const selectSubtitle = (index: number) => {
        if (selectedIndex === index) return;
        const initial = subtitles[index]?.text ?? "";
        setSelectedIndex(index);
        setDraftText(initial);
        setOriginalText(initial);
    };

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

    // Use the same time format for every row so the time column stays aligned.
    const showHours = useMemo(
        () => subtitles.some((s) => parseSeconds(s.start) >= 3600),
        [subtitles]
    );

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
        subtitlesRef.current = next;
        updateSubtitles(next);
        selectSpeaker(speakerIndex);
    };

    const moveWord = (index: number, direction: WordMoveDirection) => {
        // The selected row's text is whatever is in its editor right now.
        const text = index === selectedIndex
            ? inlineEditorRef.current?.innerText ?? draftText
            : subtitlesRef.current[index]?.text ?? "";
        const result = moveEdgeWord(subtitlesRef.current, index, direction, text);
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

    // Opens the speaker's settings in the left pane, switching to it on a
    // narrow window where it is hidden.
    const editSpeaker = (speakerIndex: number) => {
        setEditingSubtitleId(null);
        revealSpeaker(speakerIndex);
        if (useWorkspaceStore.getState().isNarrow) useWorkspaceStore.getState().setNarrowPane("left");
    };

    // Rows get one stable actions object; it forwards to this render's handlers.
    const latest = useRef({
        selectSubtitle,
        moveWord,
        handleInsertCaptionAfter,
        handleDeleteCaption,
        retimeCaption,
        assignSpeaker,
        editSpeaker,
        onJumpToTime,
    });
    latest.current = {
        selectSubtitle,
        moveWord,
        handleInsertCaptionAfter,
        handleDeleteCaption,
        retimeCaption,
        assignSpeaker,
        editSpeaker,
        onJumpToTime,
    };
    const rowActions = useMemo<RowActions>(() => ({
        select: (index) => latest.current.selectSubtitle(index),
        jump: (seconds) => void latest.current.onJumpToTime?.(seconds),
        speakerOpenChange: (id, open) => setEditingSubtitleId(open ? id : null),
        assignSpeaker: (index, speakerIndex) => latest.current.assignSpeaker(index, speakerIndex),
        editSpeaker: (speakerIndex) => latest.current.editSpeaker(speakerIndex),
        moveWord: (index, direction) => void latest.current.moveWord(index, direction),
        insertAfter: (index) => latest.current.handleInsertCaptionAfter(index),
        remove: (index) => latest.current.handleDeleteCaption(index),
        retime: (index, start, end) => latest.current.retimeCaption(index, start, end),
        timingOpenChange: (id, open) => setTimingSubtitleId(open ? id : null),
    }), []);

    if (isLoading) {
        return <div className="p-4 text-center text-muted-foreground">{t("subtitles.loading")}</div>;
    }

    if (error) {
        return <div className="p-4 text-center text-destructive">{error}</div>;
    }

    if (!filteredSubtitleItems || filteredSubtitleItems.length === 0) {
        return <div className="p-4 text-center text-muted-foreground">{t("subtitles.empty.noSubtitlesAvailable")}</div>;
    }

    const renderEditor = (index: number) => (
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
            onClick={stop}
            onKeyDown={(e) => {
                const modifier = e.metaKey || e.ctrlKey;
                if (modifier && !e.altKey) {
                    if (e.key === "ArrowUp" && !e.shiftKey) {
                        if (moveWord(index, "previous")) e.preventDefault();
                        return;
                    }
                    if (e.key === "ArrowDown" && !e.shiftKey) {
                        if (moveWord(index, "next")) e.preventDefault();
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
    );

    return (
        <div
            ref={containerRef}
            className={`relative ${className}`}
            style={{ height: rowVirtualizer.getTotalSize() }}
        >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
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
                const isSpeakerOpen = editingSubtitleId === subtitle.id;

                return (
                    <SubtitleRow
                        key={subtitle.id}
                        subtitle={subtitle}
                        index={index}
                        virtualIndex={virtualRow.index}
                        start={virtualRow.start}
                        isSelected={isSelected}
                        showHours={showHours}
                        speakers={speakers}
                        speaker={rowSpeaker}
                        speakerIndex={speakerIndex}
                        speakerName={rowSpeakerName}
                        isSpeakerOpen={isSpeakerOpen}
                        isTimingOpen={timingSubtitleId === subtitle.id}
                        canMovePrevious={index > 0}
                        canMoveNext={index < subtitles.length - 1}
                        canDelete={subtitles.length > 1}
                        highlight={highlight}
                        editor={isSelected ? renderEditor(index) : null}
                        shortcutModifier={shortcutModifier}
                        className={itemClassName}
                        actions={rowActions}
                        measureRef={rowVirtualizer.measureElement}
                    />
                );
            })}
        </div>
    )
}

export { SubtitleList };
