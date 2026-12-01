import * as React from "react"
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

export { PillButton, IconButton, Chip }
