import * as React from "react";
import { ChevronLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { platform } from "@tauri-apps/plugin-os";
import { IconButton, Segmented, Tooltip } from "@/components/kit";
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
  /** Names this header for DevTools, as `<pane>-header`. */
  region?: string;
  /** Which pane this heads. The left one sits under the macOS traffic lights. */
  side: "left" | "right";
  /**
   * Drill-out control. It lives in this row, before the title, rather than in
   * a row of its own: a lone back button under the titlebar leaves an empty
   * strip beside it.
   */
  back?: {
    label: string;
    /** Optional count badge shown with the icon. */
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
export function PaneHeader({
  side,
  back,
  title,
  titleTooltip = false,
  actions,
  scrolled = false,
  className,
  region,
}: PaneHeaderProps) {
  const { t } = useTranslation();
  const isMacOs = useIsMacOs();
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
      data-region={region}
      className={cn(
        "flex h-14 shrink-0 items-center gap-2 border-b pr-3.5 transition-colors duration-150",
        scrolled ? "border-border" : "border-transparent",
        clearsTrafficLights ? "pl-24" : "pl-3.5",
        className,
      )}
      data-tauri-drag-region={dragRegion}
    >
      {isNarrow && (
        <div className="shrink-0" data-tauri-drag-region={noDrag}>
          <Segmented
            size="sm"
            aria-label={t("workspace.paneSwitch.setup")}
            value={narrowPane}
            onValueChange={(value) => setNarrowPane(value as NarrowPane)}
            options={[
              { value: "left", label: t("workspace.paneSwitch.setup") },
              { value: "right", label: t("subtitles.title") },
            ]}
          />
        </div>
      )}

      {back && (
        <Tooltip label={back.label} side="bottom">
          <IconButton
            label={back.label}
            size="md"
            tooltip={false}
            onClick={back.onClick}
            className="-ml-1"
            data-tauri-drag-region={noDrag}
          >
            <ChevronLeft className="size-4" />
          </IconButton>
        </Tooltip>
      )}

      <div className="flex min-w-0 flex-1 items-center" data-tauri-drag-region={dragRegion}>
        {typeof title === "string" ? (
          titleTooltip ? (
            <Tooltip label={title} side="bottom">
                <h2
                  className="min-w-0 select-none truncate font-semibold"
                  data-tauri-drag-region={dragRegion}
                >
                  {title}
                </h2>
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
        <div className="flex shrink-0 items-center gap-1.5" data-tauri-drag-region={noDrag}>
          {actions}
        </div>
      )}
    </div>
  );
}
