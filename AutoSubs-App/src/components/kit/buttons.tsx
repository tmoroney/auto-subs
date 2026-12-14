import * as React from "react"
import { X } from "lucide-react"
import { Button as SdkButton } from "@ui-sdk/react/button"
import { Toggle } from "@ui-sdk/react/toggle"
import { cn } from "@/lib/utils"
import { Tooltip } from "./popups"

type SdkButtonProps = React.ComponentProps<typeof SdkButton>

interface PillButtonProps extends Omit<SdkButtonProps, "className"> {
  variant?: "action" | "ink" | "outline" | "ghost" | "link" | "destructive"
  /** sm, md and lg match the other controls; xl is for the main action at the foot of a pane. */
  size?: "sm" | "md" | "lg" | "xl"
  mono?: boolean
  className?: string
}

function PillButton({ variant = "outline", size = "md", mono, className, type = "button", ...props }: PillButtonProps) {
  return (
    <SdkButton
      type={type}
      data-variant={variant}
      data-size={size === "md" ? undefined : size}
      data-mono={mono || undefined}
      className={cn("k-btn", className)}
      {...props}
    />
  )
}

interface IconButtonProps extends Omit<SdkButtonProps, "className" | "aria-label"> {
  label: string
  variant?: "default" | "action" | "ink" | "bare" | "destructive"
  /** xs is for icon buttons inside dense rows; the rest match the other controls. */
  size?: "xs" | "sm" | "md" | "lg"
  tooltip?: boolean | string
  className?: string
}

/** A round icon-only button. `label` names it for screen readers and shows as its tooltip. */
function IconButton({
  label,
  variant = "default",
  size = "md",
  tooltip = true,
  className,
  type = "button",
  ...props
}: IconButtonProps) {
  const button = (
    <SdkButton
      type={type}
      aria-label={label}
      data-variant={variant === "default" ? undefined : variant}
      data-size={size === "md" ? undefined : size}
      className={cn("k-icon-btn", className)}
      {...props}
    />
  )
  return tooltip ? <Tooltip label={tooltip === true ? label : tooltip}>{button}</Tooltip> : button
}

function RemovablePill({ text, removeLabel, onRemove, surface = "slab" }: {
  text: string
  removeLabel: string
  onRemove: () => void
  surface?: "slab" | "raised"
}) {
  return (
    <span className={cn(
      "inline-flex h-[var(--control-md)] min-w-0 max-w-full items-center gap-1.5 rounded-full border border-border ps-3 pe-1 text-[13px]",
      surface === "raised" ? "bg-slab-raised" : "bg-slab",
    )}>
      <span title={text} className="truncate">{text}</span>
      <IconButton
        size="xs"
        variant="bare"
        tooltip={false}
        label={removeLabel}
        className="text-muted-foreground hover:bg-[hsl(var(--foreground)/0.06)] hover:text-foreground"
        onClick={onRemove}
      >
        <X size={12} aria-hidden="true" />
      </IconButton>
    </span>
  )
}

type ToggleProps = React.ComponentProps<typeof Toggle>

interface ChipProps extends Omit<ToggleProps, "className"> {
  className?: string
  size?: "sm" | "md" | "lg"
  /** Adds an edit button inside the same pill, for options with settings of their own. */
  onEdit?: () => void
  editLabel?: string
  editIcon?: React.ReactNode
  editExpanded?: boolean
}

/** An on/off option that belongs to the caption, shown as a pill with a status dot. */
function Chip({ className, size = "md", onEdit, editLabel, editIcon, editExpanded, ...props }: ChipProps) {
  const dataSize = size === "md" ? undefined : size
  if (!onEdit) return <Toggle data-size={dataSize} className={cn("k-chip", className)} {...props} />
  return (
    <span data-size={dataSize} className={cn("k-chip-split", className)}>
      <Toggle className="k-chip" {...props} />
      <Tooltip label={editLabel}>
        <button
          type="button"
          className="k-chip-edit"
          aria-label={editLabel}
          aria-expanded={editExpanded}
          onClick={onEdit}
        >
          {editIcon}
        </button>
      </Tooltip>
    </span>
  )
}

export { PillButton, IconButton, RemovablePill, Chip }
