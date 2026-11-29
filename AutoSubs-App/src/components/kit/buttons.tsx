import * as React from "react"
import { Button as SdkButton } from "@ui-sdk/react/button"
import { Toggle } from "@ui-sdk/react/toggle"
import { cn } from "@/lib/utils"
import { Tooltip } from "./popups"

type SdkButtonProps = React.ComponentProps<typeof SdkButton>

interface PillButtonProps extends Omit<SdkButtonProps, "className"> {
  variant?: "action" | "ink" | "outline" | "ghost" | "link"
  size?: "sm" | "md" | "lg"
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
  variant?: "default" | "ink" | "bare"
  size?: "sm" | "md"
  tooltip?: boolean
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
  return tooltip ? <Tooltip label={label}>{button}</Tooltip> : button
}

type ToggleProps = React.ComponentProps<typeof Toggle>

interface ChipProps extends Omit<ToggleProps, "className"> {
  className?: string
}

/** An on/off option that belongs to the caption, shown as a pill with a status dot. */
function Chip({ className, ...props }: ChipProps) {
  return <Toggle className={cn("k-chip", className)} {...props} />
}

export { PillButton, IconButton, Chip }
