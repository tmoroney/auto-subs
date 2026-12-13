import * as React from "react";
import { Check, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  CommandStatus,
  DialogActions,
  DialogHeader,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
} from "@/components/kit";
import { useSubtitleDocument } from "@/contexts/SubtitleDocumentContext";
import { cn } from "@/lib/utils";
import {
  deleteSubtitleDocument,
  readSubtitleDocument,
  type SubtitleDocumentListItem,
} from "@/lib/file-utils";
import { useTranslation } from "react-i18next";

/** Rows rendered at first, and added each time the list scrolls to its end. */
const PAGE_SIZE = 40;

interface TranscriptHistoryPopoverProps {
  trigger: React.ReactElement;
  subtitleDocuments: SubtitleDocumentListItem[];
  isLoading: boolean;
  onTranscriptOpen: () => void;
  onRefresh: () => Promise<void>;
  align?: "start" | "center" | "end";
  side?: "top" | "right" | "bottom" | "left";
  tooltipLabel?: string;
  /** Controlled open state, for opening the list from somewhere else. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * The trigger only positions the list and doesn't toggle it, for when
   * another control (such as an overflow menu) opens it via `open`.
   */
  anchorOnly?: boolean;
}

export function TranscriptHistoryPopover({
  trigger,
  subtitleDocuments,
  isLoading,
  onTranscriptOpen,
  onRefresh,
  align = "end",
  side = "bottom",
  tooltipLabel,
  open: openProp,
  onOpenChange,
  anchorOnly = false,
}: TranscriptHistoryPopoverProps) {
  const { t, i18n } = useTranslation();
  const [openState, setOpenState] = React.useState(false);
  const open = openProp ?? openState;
  const setOpen = React.useCallback(
    (next: boolean) => {
      setOpenState(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );
  // With `anchorOnly`, the list is placed against this element.
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const [deletingFilename, setDeletingFilename] = React.useState<string | null>(
    null,
  );
  const {
    openStoredSubtitleDocument,
    closeDeletedSubtitleDocument,
    flushPendingSubtitleSave,
    currentSubtitleDocumentFilename,
  } = useSubtitleDocument();
  const locale = i18n.resolvedLanguage || i18n.language || undefined;
  // The list is filtered here rather than by Command, so only the first
  // matches are rendered; with hundreds of transcripts, rendering them all
  // made the list slow to open.
  const [query, setQuery] = React.useState("");
  const [limit, setLimit] = React.useState(PAGE_SIZE);
  React.useEffect(() => {
    if (open) {
      setQuery("");
      setLimit(PAGE_SIZE);
    }
  }, [open]);

  const formatDateTime = React.useCallback(
    (createdAt: Date) =>
      createdAt.toLocaleDateString(locale, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
    [locale],
  );

  const matches = React.useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(locale);
    if (!needle) return subtitleDocuments;
    return subtitleDocuments.filter((document) =>
      [document.displayName, document.filename, document.timelineName, formatDateTime(document.createdAt)]
        .some((text) => typeof text === "string" && text.toLocaleLowerCase(locale).includes(needle)),
    );
  }, [subtitleDocuments, query, locale, formatDateTime]);

  const openSubtitleDocument = async (filename: string) => {
    try {
      await flushPendingSubtitleSave();
      const subtitleDocumentData = await readSubtitleDocument(filename);
      if (!subtitleDocumentData) return;

      openStoredSubtitleDocument(filename, subtitleDocumentData);
      setOpen(false);
      onTranscriptOpen();
    } catch (error) {
      console.error("Failed to load subtitle document:", error);
    }
  };

  const handleDeleteSubtitleDocument = async (filename: string) => {
    try {
      await deleteSubtitleDocument(filename);
      closeDeletedSubtitleDocument(filename);
      await onRefresh();
    } catch (error) {
      console.error("Failed to delete subtitle document:", error);
    } finally {
      setDeletingFilename(null);
    }
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        {anchorOnly ? (
          <span ref={setAnchor} className="inline-flex">
            {trigger}
          </span>
        ) : (
          <Tooltip label={tooltipLabel} side="bottom">
            <PopoverTrigger render={trigger} />
          </Tooltip>
        )}
        <PopoverContent
          align={align}
          side={side}
          sideOffset={6}
          anchor={anchorOnly ? anchor ?? undefined : undefined}
          initialFocus="none"
          className="w-80 p-0"
        >
          {/* Laid out like the language picker: search, then the list with a
              tick beside the open transcript. */}
          <Command
            className="max-h-[320px]"
            status={isLoading ? "loading" : "idle"}
            onAction={openSubtitleDocument}
            query={query}
            onQueryChange={(next) => {
              setQuery(next);
              setLimit(PAGE_SIZE);
            }}
            filter={false}
            onLoadMore={matches.length > limit ? () => setLimit((n) => n + PAGE_SIZE) : undefined}
            pendingAnnouncement={t("titlebar.subtitleHistory.loading")}
          >
            <CommandInput
              placeholder={t("titlebar.subtitleHistory.searchPlaceholder")}
            />
            {isLoading ? (
              <CommandStatus className="py-6 text-center text-sm text-muted-foreground">
                {t("titlebar.subtitleHistory.loading")}
              </CommandStatus>
            ) : (
              <CommandEmpty>
                {subtitleDocuments.length === 0
                  ? t("titlebar.subtitleHistory.empty")
                  : t("titlebar.subtitleHistory.no_results")}
              </CommandEmpty>
            )}
            <CommandList>
              {!isLoading && matches.slice(0, limit).map((subtitleDocument) => {
                const isActive =
                  currentSubtitleDocumentFilename ===
                  subtitleDocument.filename;
                const dateTime = formatDateTime(
                  subtitleDocument.createdAt,
                );

                return (
                  <CommandItem
                    key={subtitleDocument.filename}
                    value={subtitleDocument.filename}
                    label={subtitleDocument.displayName}
                    className="group"
                  >
                    <Check
                      aria-hidden="true"
                      className={cn("mr-2 size-4 shrink-0", isActive ? "opacity-100" : "opacity-0")}
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {subtitleDocument.displayName}
                    </span>
                    {/* The date gives way to delete on hover. */}
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground group-hover:hidden group-focus-within:hidden">
                      {dateTime}
                    </span>
                    <IconButton size="xs"
                      type="button"
                      variant="bare"
                      label={t("common.delete")}
                      tooltip={false}
                      className="-my-1 ml-auto hidden shrink-0 text-muted-foreground hover:text-destructive group-hover:inline-flex group-focus-within:inline-flex"
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setDeletingFilename(
                          subtitleDocument.filename,
                        );
                      }}
                    >
                      <Trash2 className="size-3.5" />
                    </IconButton>
                  </CommandItem>
                );
              })}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      <AlertDialog
        open={!!deletingFilename}
        onOpenChange={(nextOpen) => !nextOpen && setDeletingFilename(null)}
      >
        <AlertDialogContent>
          <DialogHeader>
            <AlertDialogTitle>
              {t("titlebar.subtitleHistory.delete_title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("titlebar.subtitleHistory.delete_description")}
            </AlertDialogDescription>
          </DialogHeader>
          <DialogActions>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-agent-confirm={t("titlebar.subtitleHistory.delete_description")}
              onClick={() =>
                deletingFilename &&
                void handleDeleteSubtitleDocument(deletingFilename)
              }
            >
              {t("common.delete")}
            </AlertDialogAction>
          </DialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
