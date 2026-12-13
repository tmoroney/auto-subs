import * as React from "react";
import { Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton, Label, PillButton, Slab } from "@/components/kit";
import { cn } from "@/lib/utils";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** A group of rows in the left pane, on one slab, with an optional mono heading. */
export function SettingsSection({
  id,
  title,
  children,
  className,
  region,
}: {
  id?: string;
  title?: string;
  children: React.ReactNode;
  className?: string;
  region?: string;
}) {
  return (
    <section id={id} data-region={region} className={cn("flex scroll-mt-3 flex-col gap-2", className)}>
      {title && <Label className="px-1">{title}</Label>}
      <Slab className="k-rows rounded-[20px]">{children}</Slab>
    </section>
  );
}

/**
 * One setting: an icon and mono label on the left, its control on the right.
 * `fill` gives the control the rest of the row, for pickers with long values.
 */
export function SettingRow({
  label,
  icon,
  htmlFor,
  fill = false,
  children,
  className,
}: {
  label: string;
  icon?: React.ReactNode;
  htmlFor?: string;
  fill?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("k-row", className)}>
      {icon && (
        <span className="k-row-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <label htmlFor={htmlFor} className={cn("k-row-text", fill && "flex-none")}>
        <span className="k-label">{label}</span>
      </label>
      <div className={cn("flex items-center gap-2", fill ? "min-w-0 flex-1 justify-end" : "shrink-0")}>
        {children}
      </div>
    </div>
  );
}

export function ExpandedSettingPanel({ id, className, children }: {
  id?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return <div id={id} className={cn("k-panel rounded-[14px] bg-muted p-3", className)}>{children}</div>;
}

/**
 * A setting with more to it than fits on one line (word lists, a prompt). It
 * shows a summary and opens in place with the pencil; only one row in the pane
 * is open at a time, so opening another closes this one.
 */
export function ExpandableRow({
  id,
  label,
  icon,
  summary,
  trailing,
  leading,
  children,
}: {
  /** Stable key for the pane's single open row. */
  id: string;
  label: string;
  icon?: React.ReactNode;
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
      <div className="k-row">
        {icon && (
          <span className="k-row-icon" aria-hidden="true">
            {icon}
          </span>
        )}
        {leading}
        <span className="k-row-text">
          <span className="k-label truncate">{label}</span>
        </span>
        {!expanded && summary && (
          <span className="k-row-value min-w-0 truncate" data-muted="">
            {summary}
          </span>
        )}
        {trailing}
        {expanded ? (
          <PillButton
            variant="link"
            size="sm"
            aria-expanded
            aria-controls={panelId}
            onClick={() => toggleRow(id)}
          >
            {t("common.done")}
          </PillButton>
        ) : (
          <IconButton
            label={`${t("common.edit")}: ${label}`}
            variant="bare"
            size="sm"
            aria-expanded={false}
            aria-controls={panelId}
            onClick={() => toggleRow(id)}
          >
            <Pencil size={13} aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {expanded && (
        <ExpandedSettingPanel id={panelId} className="mx-1.5 mb-1.5">
          {children}
        </ExpandedSettingPanel>
      )}
    </div>
  );
}
