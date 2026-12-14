import * as React from "react";
import { ChevronDown, ChevronUp, Check, MonitorIcon, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Label, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Slab } from "@/components/kit";
import { useResolve } from "@/contexts/ResolveContext";
import { useAdobe } from "@/contexts/AdobeContext";
import {
  useIntegration,
  type Integration,
} from "@/contexts/IntegrationContext";
import { cn } from "@/lib/utils";

export type Editor = Exclude<Integration, "standalone">;

export interface EditorInfo {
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

function StatusDot({ connected, className }: { connected: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        connected ? "bg-green-500" : "bg-muted-foreground/50",
        className,
      )}
    />
  );
}

/** Calls the active editor's refresh, and says while it is running. */
function useRefresh(active: EditorInfo | null) {
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const refresh = async () => {
    if (!active || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await active.refresh();
    } finally {
      setIsRefreshing(false);
    }
  };
  return { isRefreshing, refresh };
}

interface EditorMenuContentProps {
  editors: Record<Editor, EditorInfo>;
  active: EditorInfo | null;
  selected: Integration;
  onSelect: (editor: Editor) => void;
  onRefresh: () => void;
  side?: "top" | "bottom";
  align?: "start" | "end";
  className?: string;
}

/**
 * The one list of editors, shared by every editor picker: what the chosen
 * editor is doing and how to connect it, then the editors to switch to.
 */
function EditorMenuContent({ editors, active, selected, onSelect, onRefresh, side = "top", align = "start", className }: EditorMenuContentProps) {
  const { t } = useTranslation();
  return (
    <MenuContent side={side} align={align} className={cn("w-80", className)}>
      {active && (
        <>
          <div className="flex items-start gap-2.5 px-3 pb-2.5 pt-2">
            <StatusDot connected={active.connected} className="mt-[7px]" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {active.connected
                  ? active.timelineName || active.connectedText
                  : t("workspace.editor.connect.notConnected")}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{active.helperText}</p>
            </div>
          </div>
          <MenuSeparator />
        </>
      )}
      {(Object.keys(editors) as Editor[]).map((key) => {
        const item = editors[key];
        return (
          <MenuItem key={key} onSelect={() => onSelect(key)} className="gap-3 py-1.5 pl-1.5 pr-3">
            <img src={item.logo} alt="" className="size-9 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex items-center gap-1.5 text-sm">
                {item.productName}
                {item.connected && <StatusDot connected />}
              </span>
              <span className="truncate text-xs text-muted-foreground">{item.description}</span>
            </span>
            {selected === key && <Check className="size-4 shrink-0" aria-hidden="true" />}
          </MenuItem>
        );
      })}
      {active && (
        <>
          <MenuSeparator />
          <MenuItem onSelect={onRefresh}>
            <RotateCcw className="size-4 text-muted-foreground" aria-hidden="true" />
            {t("workspace.editor.connect.refresh")}
          </MenuItem>
        </>
      )}
    </MenuContent>
  );
}

/**
 * Stands where the timeline's tracks will be until an editor is connected: a
 * card saying how to connect the chosen editor, with a dropdown at its foot
 * for choosing a different one.
 */
export function EditorConnectCard({ className }: { className?: string }) {
  const { editors, active, selectedIntegration, setSelectedIntegration } = useActiveEditor();
  return (
    <EditorConnectCardView
      editors={editors}
      active={active}
      selected={selectedIntegration}
      onSelect={setSelectedIntegration}
      className={className}
    />
  );
}

interface EditorConnectCardViewProps {
  editors: Record<Editor, EditorInfo>;
  active: EditorInfo | null;
  selected: Integration;
  onSelect: (editor: Editor) => void;
  className?: string;
}

/** The card itself, fed plain data so the dev gallery can show it. */
export function EditorConnectCardView({ editors, active, selected, onSelect, className }: EditorConnectCardViewProps) {
  const { t } = useTranslation();
  const { isRefreshing, refresh } = useRefresh(active);

  const editor = selected === "standalone" ? null : selected;
  const status = active?.connected ? active.connectedText : t("workspace.editor.connect.notConnected");
  const title = editor ? t(`workspace.editor.connect.${editor}Title`) : t("workspace.editor.choose");
  const body = editor === "davinci"
    ? t("workspace.editor.connect.davinciBody")
    : editor
      ? t("workspace.editor.connect.adobeBody")
      : null;

  return (
    <Slab
      tone="flat"
      className={cn("flex min-h-0 flex-1 flex-col gap-5 rounded-[24px] p-5", className)}
    >
      <Label dot={active?.connected ? "signal" : "off"} className="min-w-0 truncate">
        {active ? `${active.productName} · ${status}` : status}
      </Label>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 px-4 text-center">
        <h3 className="text-[22px] font-medium tracking-tight">{title}</h3>
        {body && <p className="max-w-[320px] text-[15px] leading-relaxed text-muted-foreground">{body}</p>}
      </div>

      <Menu>
        <MenuTrigger
          aria-label={active ? `${active.productName}: ${status}` : t("workspace.editor.choose")}
          className={cn(TRIGGER_CLASS, "w-full")}
        >
          {active ? (
            <img src={active.logo} alt="" className="size-6 shrink-0" />
          ) : (
            <MonitorIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 truncate text-sm">
            {active ? active.productName : t("workspace.editor.choose")}
          </span>
          {isRefreshing ? (
            <RotateCcw className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronUp className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
        </MenuTrigger>
        <EditorMenuContent
          editors={editors}
          active={active}
          selected={selected}
          onSelect={onSelect}
          onRefresh={() => void refresh()}
          className="w-[var(--anchor-width)]"
        />
      </Menu>
    </Slab>
  );
}

/** A pill the height of a large control, so it lines up with the buttons beside it. */
const TRIGGER_CLASS =
  "flex h-[var(--control-lg)] min-w-0 items-center gap-1.5 rounded-full border border-border bg-[hsl(var(--slab-raised))] pl-3 pr-3.5 text-left text-sm transition-colors hover:bg-[hsl(var(--foreground)/0.04)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))] data-[open]:bg-[hsl(var(--foreground)/0.04)]";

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
  const { refresh } = useRefresh(active);

  const statusText = !active
    ? t("workspace.editor.choose")
    : active.connected
      ? active.timelineName || active.connectedText
      : t("titlebar.status.disconnected");
  const showText = showStatus || !active || !active.connected;

  return (
    <Menu>
      <MenuTrigger
        aria-label={active ? `${active.productName}: ${statusText}` : statusText}
        className={cn(TRIGGER_CLASS, "shrink", !showText && "pr-2.5", className)}
      >
        {active ? (
          <img src={active.logo} alt="" className="size-6 shrink-0" />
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
        {/* At the far edge, pointing the way the menu opens. */}
        {side === "top" ? (
          <ChevronUp className="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : (
          <ChevronDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        )}
      </MenuTrigger>
      <EditorMenuContent
        editors={editors}
        active={active}
        selected={selectedIntegration}
        onSelect={setSelectedIntegration}
        onRefresh={() => void refresh()}
        side={side}
        align={align}
      />
    </Menu>
  );
}
