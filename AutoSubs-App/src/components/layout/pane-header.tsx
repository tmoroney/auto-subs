import * as React from "react";
import { ChevronLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { platform } from "@tauri-apps/plugin-os";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/animated-tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useWorkspaceStore, type NarrowPane } from "@/stores/workspace-store";

function useIsMacOs() {
  const [isMacOs, setIsMacOs] = React.useState(true);
  React.useEffect(() => {
    try {
      setIsMacOs(platform() === "macos");
    } catch {
      setIsMacOs(true);
    }
  }, []);
  return isMacOs;
}

interface PaneHeaderProps {
  /** Which pane this heads. The left one sits under the macOS traffic lights. */
  side: "left" | "right";
  /**
   * Drill-out control. It lives in this row, before the title, rather than in
   * a row of its own: a lone back button under the titlebar leaves an empty
   * strip beside it.
   */
  back?: {
    label: string;
    /** Shown as a badge, and the only text left once the header is narrow. */
    count?: number;
    onClick: () => void;
  };
  /** Title text, or any control that takes the title's place (e.g. tabs). */
  title?: React.ReactNode;
  /**
   * The title is a name from the user's files (e.g. the transcript's source)
   * and may be cut off, so show it in full on hover.
   */
  titleTooltip?: boolean;
  /** Trailing actions. */
  actions?: React.ReactNode;
  /** The content under the header has scrolled, so show a dividing line. */
  scrolled?: boolean;
  className?: string;
}

/**
 * The top row of a workspace pane. It doubles as the window's titlebar, so it
 * is a drag region everywhere except on its controls, and in the single-pane
 * layout it carries the switch between the two panes.
 */
/**
 * Below this header width the back control drops its label and keeps only the
 * chevron and count, leaving the title room for a file name. Measured on the
 * header itself, not the window, because the pane can be resized.
 */
const COMPACT_HEADER_WIDTH = 380;

function useIsCompact(ref: React.RefObject<HTMLElement | null>) {
  const [isCompact, setIsCompact] = React.useState(false);
  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setIsCompact(entry.contentRect.width < COMPACT_HEADER_WIDTH);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return isCompact;
}

export function PaneHeader({
  side,
  back,
  title,
  titleTooltip = false,
  actions,
  scrolled = false,
  className,
}: PaneHeaderProps) {
  const { t } = useTranslation();
  const isMacOs = useIsMacOs();
  const headerRef = React.useRef<HTMLDivElement>(null);
  // A bare chevron says nothing, so the label only goes when a count badge
  // is left to say where back leads.
  const isCompact = useIsCompact(headerRef) && back?.count !== undefined;
  const isNarrow = useWorkspaceStore((s) => s.isNarrow);
  const narrowPane = useWorkspaceStore((s) => s.narrowPane);
  const setNarrowPane = useWorkspaceStore((s) => s.setNarrowPane);

  // In the single-pane layout either pane can be the one at the window's left
  // edge, under the traffic lights.
  const clearsTrafficLights = isMacOs && (side === "left" || isNarrow);
  const dragRegion = isMacOs ? true : undefined;
  const noDrag = isMacOs ? "false" : undefined;

  return (
    <div
      ref={headerRef}
      className={cn(
        "flex h-12 shrink-0 items-center gap-2 border-b pr-3.5 transition-colors duration-150",
        scrolled ? "border-border" : "border-transparent",
        clearsTrafficLights ? "pl-20" : "pl-3.5",
        className,
      )}
      data-tauri-drag-region={dragRegion}
    >
      {isNarrow && (
        <div className="shrink-0" data-tauri-drag-region={noDrag}>
          <Tabs
            value={narrowPane}
            onValueChange={(value) => setNarrowPane(value as NarrowPane)}
          >
            <TabsList className="h-8 p-0.5">
              <TabsTrigger value="left" className="h-7 px-2.5 text-xs">
                {t("workspace.paneSwitch.setup")}
              </TabsTrigger>
              <TabsTrigger value="right" className="h-7 px-2.5 text-xs">
                {t("subtitles.title")}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      )}

      {back && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={back.onClick}
              aria-label={back.label}
              className="-ml-1 flex h-8 shrink-0 items-center gap-1 rounded-md pl-0.5 pr-1.5 text-sm text-primary transition-colors hover:bg-accent"
              data-tauri-drag-region={noDrag}
            >
              <ChevronLeft className="size-4" />
              {!isCompact && <span className="whitespace-nowrap">{back.label}</span>}
              {back.count !== undefined && (
                <span className="rounded-full bg-primary/10 px-1.5 text-xs font-medium tabular-nums leading-5">
                  {back.count}
                </span>
              )}
            </button>
          </TooltipTrigger>
          {/* Only needed once the label is gone. */}
          {isCompact && <TooltipContent side="bottom">{back.label}</TooltipContent>}
        </Tooltip>
      )}

      <div className="flex min-w-0 flex-1 items-center" data-tauri-drag-region={dragRegion}>
        {typeof title === "string" ? (
          titleTooltip ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <h2
                  className="min-w-0 select-none truncate font-semibold"
                  data-tauri-drag-region={dragRegion}
                >
                  {title}
                </h2>
              </TooltipTrigger>
              <TooltipContent side="bottom">{title}</TooltipContent>
            </Tooltip>
          ) : (
            // The drag attribute must be on the element the pointer lands on.
            <h2
              className="min-w-0 select-none truncate font-semibold"
              data-tauri-drag-region={dragRegion}
            >
              {title}
            </h2>
          )
        ) : title ? (
          <div className="min-w-0" data-tauri-drag-region={noDrag}>
            {title}
          </div>
        ) : null}
      </div>

      {actions && (
        <div className="flex shrink-0 items-center" data-tauri-drag-region={noDrag}>
          {actions}
        </div>
      )}
    </div>
  );
}
