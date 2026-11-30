import * as React from "react"
import {
  Tooltip as SdkTooltip,
  TooltipContent as SdkTooltipContent,
  TooltipTrigger as SdkTooltipTrigger,
} from "@ui-sdk/react/tooltip"
import { cn } from "@/lib/utils"
import { asRender } from "./slot"

/** UI SDK tooltips need no provider; kept so older trees still render. */
function TooltipProvider({ children }: { children?: React.ReactNode; delayDuration?: number }) {
  return <>{children}</>
}

interface TooltipProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  /** Milliseconds before it opens. */
  delayDuration?: number
  children?: React.ReactNode
}

function Tooltip({ open, defaultOpen, onOpenChange, delayDuration = 800, children }: TooltipProps) {
  return (
    <SdkTooltip
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
      delay={delayDuration}
    >
      {children}
    </SdkTooltip>
  )
}

type SdkTriggerProps = React.ComponentProps<typeof SdkTooltipTrigger>

function TooltipTrigger({
  asChild,
  children,
  ...props
}: Omit<SdkTriggerProps, "children"> & { asChild?: boolean; children?: React.ReactNode }) {
  return <SdkTooltipTrigger {...(props as SdkTriggerProps)} {...asRender(asChild, children)} />
}

type SdkContentProps = React.ComponentProps<typeof SdkTooltipContent>

function TooltipContent({
  className,
  sideOffset = 6,
  ...props
}: Omit<SdkContentProps, "className"> & { className?: string }) {
  return <SdkTooltipContent sideOffset={sideOffset} className={cn("k-tooltip", className)} {...props} />
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
