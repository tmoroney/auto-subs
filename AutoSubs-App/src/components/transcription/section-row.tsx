import * as React from "react";
import { cn } from "@/lib/utils";

interface CompactSectionLabelProps {
  icon: React.ReactNode;
  label: string;
}

function CompactSectionLabel({ icon, label }: CompactSectionLabelProps) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
        {icon}
      </span>
      <h3 className="min-w-0 truncate text-sm font-semibold leading-5 text-foreground">
        {label}
      </h3>
    </div>
  );
}

interface CompactSettingsRowProps {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
  className?: string;
  /** Pin the label to the first control row (h-10) when the row can grow taller. */
  alignTop?: boolean;
}

export function CompactSettingsRow({
  icon,
  label,
  children,
  className,
  alignTop = false,
}: CompactSettingsRowProps) {
  return (
    <div
      className={cn(
        "grid grid-cols-[112px_minmax(0,1fr)] gap-3 px-3 py-1.5",
        alignTop ? "items-start" : "items-center",
        className,
      )}
    >
      <div className={cn("flex min-w-0 items-center", alignTop && "h-10")}>
        <CompactSectionLabel icon={icon} label={label} />
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
