import * as React from "react";
import { ChevronDown, Check, MonitorIcon, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useResolve } from "@/contexts/ResolveContext";
import { useAdobe } from "@/contexts/AdobeContext";
import {
  useIntegration,
  type Integration,
} from "@/contexts/IntegrationContext";
import { cn } from "@/lib/utils";

type Editor = Exclude<Integration, "standalone">;

interface EditorInfo {
  productName: string;
  logo: string;
  connected: boolean;
  timelineName?: string;
  description: string;
  connectedText: string;
  disconnectedText: string;
  helperText: string;
  refresh: () => Promise<void>;
}

function useEditors(): Record<Editor, EditorInfo> {
  const { t } = useTranslation();
  const { timelineInfo: resolveTimeline, refresh: refreshResolve } = useResolve();
  const {
    premiereTimeline,
    afterEffectsTimeline,
    isPremiereConnected,
    isAfterEffectsConnected,
    refresh: refreshAdobe,
  } = useAdobe();
  const isResolveConnected = Boolean(resolveTimeline?.timelineId);

  return {
    davinci: {
      productName: t("titlebar.resolve.productName"),
      logo: "/davinci-resolve-logo.png",
      connected: isResolveConnected,
      timelineName: resolveTimeline?.name,
      description: t("titlebar.resolve.description"),
      connectedText: t("titlebar.resolve.tooltip.connected"),
      disconnectedText: t("titlebar.resolve.tooltip.cantConnect"),
      helperText: isResolveConnected
        ? t("titlebar.resolve.tooltip.canGetAudio")
        : t("titlebar.resolve.tooltip.openResolve"),
      refresh: refreshResolve,
    },
    premiere: {
      productName: t("titlebar.premiere.productName"),
      logo: "/premiere-logo.png",
      connected: isPremiereConnected,
      timelineName: premiereTimeline?.name,
      description: t("titlebar.premiere.description"),
      connectedText: t("titlebar.premiere.tooltip.connected"),
      disconnectedText: t("titlebar.premiere.tooltip.disconnected"),
      helperText: isPremiereConnected
        ? t("titlebar.premiere.tooltip.canGetAudio")
        : t("titlebar.premiere.tooltip.openPremiere"),
      refresh: refreshAdobe,
    },
    aftereffects: {
      productName: t("titlebar.aftereffects.productName"),
      logo: "/aftereffects-logo.png",
      connected: isAfterEffectsConnected,
      timelineName: afterEffectsTimeline?.name,
      description: t("titlebar.aftereffects.description"),
      connectedText: t("titlebar.aftereffects.tooltip.connected"),
      disconnectedText: t("titlebar.aftereffects.tooltip.disconnected"),
      helperText: isAfterEffectsConnected
        ? t("titlebar.aftereffects.tooltip.canGetAudio")
        : t("titlebar.aftereffects.tooltip.openAfterEffects"),
      refresh: refreshAdobe,
    },
  };
}

/**
 * The editor AutoSubs talks to and whether it is reachable. Older settings can
 * hold "standalone" (no editor); it is no longer offered, since the File tab
 * covers it, so it reads as an editor still to be chosen.
 */
export function useActiveEditor() {
  const editors = useEditors();
  const { selectedIntegration, setSelectedIntegration } = useIntegration();
  const active = selectedIntegration === "standalone" ? null : editors[selectedIntegration];
  return { editors, active, selectedIntegration, setSelectedIntegration };
}

function StatusDot({ connected }: { connected: boolean }) {
  return (
    <span
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        connected ? "bg-green-500" : "bg-muted-foreground/50",
      )}
    />
  );
}

/**
 * The editors, laid out where the timeline's tracks will be once one is
 * connected. The chosen one says what to do to connect it.
 */
export function EditorList({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { editors, active, selectedIntegration, setSelectedIntegration } = useActiveEditor();
  const [isRefreshing, setIsRefreshing] = React.useState(false);

  const handleRefresh = async () => {
    if (!active || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await active.refresh();
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto", className)}>
      <p className="px-1 text-xs font-medium text-muted-foreground">
        {t("workspace.editor.choose")}
      </p>
      {(Object.keys(editors) as Editor[]).map((editor) => {
        const item = editors[editor];
        const isSelected = selectedIntegration === editor;
        return (
          <div
            key={editor}
            className={cn(
              "rounded-2xl border transition-colors",
              isSelected ? "bg-card shadow-sm" : "border-transparent hover:bg-muted/50",
            )}
          >
            <button
              type="button"
              onClick={() => setSelectedIntegration(editor)}
              aria-pressed={isSelected}
              className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <img src={item.logo} alt="" className="size-9 shrink-0" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{item.productName}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {item.description}
                </span>
              </span>
              {isSelected && <Check className="size-4 shrink-0" />}
            </button>
            {isSelected && (
              <div className="flex items-start gap-3 border-t px-3 py-2.5">
                <p className="flex min-w-0 flex-1 items-start gap-1.5 text-xs text-muted-foreground">
                  <span className="mt-[5px]">
                    <StatusDot connected={item.connected} />
                  </span>
                  <span>{item.helperText}</span>
                </p>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="size-7 shrink-0"
                      aria-label={t("common.refresh", "Refresh connection")}
                      onClick={() => void handleRefresh()}
                      disabled={isRefreshing}
                    >
                      <RotateCcw className={cn("size-3.5", isRefreshing && "animate-spin")} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {t("common.refresh", "Refresh connection")}
                  </TooltipContent>
                </Tooltip>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

interface EditorPickerProps {
  /**
   * Also name the timeline (or the problem) beside the logo. Off where the
   * button next to it already says what will happen, e.g. Add to timeline.
   */
  showStatus?: boolean;
  /** Which edge of the button the menu lines up with. */
  align?: "start" | "end";
  side?: "top" | "bottom";
  className?: string;
}

/**
 * A compact button for switching editor once one is in use: at the foot of the
 * track list, and beside Add to timeline. Disconnected, it always says so.
 */
export function EditorPicker({
  showStatus = false,
  align = "start",
  side = "top",
  className,
}: EditorPickerProps) {
  const { t } = useTranslation();
  const { editors, active, selectedIntegration, setSelectedIntegration } = useActiveEditor();

  const statusText = !active
    ? t("workspace.editor.choose")
    : active.connected
      ? active.timelineName || active.connectedText
      : t("titlebar.status.disconnected");
  const showText = showStatus || !active || !active.connected;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={active ? `${active.productName}: ${statusText}` : statusText}
          className={cn(
            "flex h-9 min-w-0 shrink items-center gap-1.5 rounded-md border bg-card px-2 text-xs transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
        >
          {active ? (
            <img src={active.logo} alt="" className="size-5 shrink-0" />
          ) : (
            <MonitorIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          {showText && (
            <span
              className={cn(
                "flex min-w-0 items-center gap-1.5",
                active?.connected ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {active && <StatusDot connected={active.connected} />}
              <span className="truncate">{statusText}</span>
            </span>
          )}
          <ChevronDown className="size-3 shrink-0 opacity-50" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} side={side} className="z-50 w-80">
        {active && (
          <>
            <div className="px-2.5 py-2">
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-base font-semibold">{active.productName}</h3>
                <Badge
                  variant="outline"
                  className={
                    active.connected
                      ? "border-green-200 bg-green-50 font-normal text-green-700 dark:border-green-900 dark:bg-green-950 dark:text-green-300"
                      : "border-gray-200 bg-gray-50 font-normal text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300"
                  }
                >
                  {active.connected ? active.connectedText : active.disconnectedText}
                </Badge>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">{active.helperText}</p>
            </div>
            <DropdownMenuSeparator />
          </>
        )}
        {(Object.keys(editors) as Editor[]).map((editor) => {
          const item = editors[editor];
          return (
            <DropdownMenuItem
              key={editor}
              onClick={() => setSelectedIntegration(editor)}
              className="cursor-pointer pl-1.5 pr-3 transition-none"
            >
              <img src={item.logo} alt={item.productName} className="size-10" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span>{item.productName}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {item.description}
                </span>
              </div>
              {selectedIntegration === editor ? <Check className="size-4" /> : null}
            </DropdownMenuItem>
          );
        })}
        {active && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                void active.refresh();
              }}
              className="cursor-pointer transition-none"
            >
              <RotateCcw className="size-4" />
              <span>{t("common.refresh", "Refresh connection")}</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
