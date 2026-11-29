import * as React from "react";
import { Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** A titled group of rows in the left pane. */
export function SettingsSection({
  id,
  title,
  children,
  className,
}: {
  id?: string;
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={cn("flex scroll-mt-3 flex-col gap-1.5", className)}>
      <h3 className="px-1 text-xs font-medium text-muted-foreground">{title}</h3>
      <div className="divide-y overflow-hidden rounded-2xl border bg-card">{children}</div>
    </section>
  );
}

/**
 * One setting: its name on the left, its control on the right. `fill` gives
 * the control the rest of the row, for pickers whose value is a long name.
 */
export function SettingRow({
  label,
  htmlFor,
  fill = false,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  fill?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-11 items-center gap-3 px-3 py-1.5", className)}>
      <label
        htmlFor={htmlFor}
        className={cn("min-w-0 truncate text-sm", fill ? "w-24 shrink-0" : "flex-1")}
      >
        {label}
      </label>
      <div
        className={cn(
          "flex items-center gap-2",
          fill ? "min-w-0 flex-1 justify-end" : "shrink-0",
        )}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * A setting with more to it than fits on one line (word lists, a prompt). It
 * shows a summary and opens in place with the pencil; only one row in the pane
 * is open at a time, so opening another closes this one.
 */
export function ExpandableRow({
  id,
  label,
  summary,
  trailing,
  leading,
  children,
}: {
  /** Stable key for the pane's single open row. */
  id: string;
  label: string;
  /** What the row is set to, shown while it is closed. */
  summary?: React.ReactNode;
  /** A control that stays usable while closed, e.g. an on/off switch. */
  trailing?: React.ReactNode;
  /** Shown before the label, e.g. a speaker's colour. */
  leading?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const expanded = useWorkspaceStore((s) => s.expandedRow === id);
  const toggleRow = useWorkspaceStore((s) => s.toggleRow);
  const panelId = `setting-row-${id}`;
  const rowRef = React.useRef<HTMLDivElement>(null);

  // Rows can be opened from elsewhere (a speaker's dot in the subtitle list),
  // so bring an opened row into view.
  React.useEffect(() => {
    if (expanded) rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [expanded]);

  return (
    <div ref={rowRef} className="scroll-my-3">
      <div className="flex min-h-11 items-center gap-3 px-3 py-1.5">
        {leading}
        <span className={cn("min-w-0 text-sm", leading ? "truncate" : "shrink-0")}>{label}</span>
        <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">
          {!expanded && summary}
        </span>
        {trailing}
        {expanded ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 px-2 text-xs text-primary"
            aria-expanded
            aria-controls={panelId}
            onClick={() => toggleRow(id)}
          >
            {t("common.done")}
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0 text-muted-foreground"
            aria-expanded={false}
            aria-controls={panelId}
            aria-label={`${t("common.edit")}: ${label}`}
            onClick={() => toggleRow(id)}
          >
            <Pencil className="size-3.5" />
          </Button>
        )}
      </div>
      {expanded && (
        <div id={panelId} className="mx-2 mb-2 rounded-xl bg-muted/40 p-3">
          {children}
        </div>
      )}
    </div>
  );
}
