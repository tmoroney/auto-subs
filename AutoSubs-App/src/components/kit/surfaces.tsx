import * as React from "react"
import {
  ScrollArea as SdkScrollArea,
  ScrollAreaContent,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from "@ui-sdk/react/scroll-area"
import { cn } from "@/lib/utils"

type SlabTone = "default" | "raised" | "flat" | "ink" | "sunken"

interface SlabProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: SlabTone
}

const Slab = React.forwardRef<HTMLDivElement, SlabProps>(function Slab(
  { tone = "default", className, ...props },
  ref,
) {
  return (
    <div
      ref={ref}
      data-tone={tone === "default" ? undefined : tone}
      className={cn("k-slab", className)}
      {...props}
    />
  )
})

type DotTone = "signal" | "ink" | "off" | "hollow"

function Dot({ tone = "signal", color, className }: { tone?: DotTone; color?: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-tone={tone === "signal" ? undefined : tone}
      className={cn("k-dot", className)}
      style={color ? { background: color } : undefined}
    />
  )
}

interface LabelProps extends React.HTMLAttributes<HTMLSpanElement> {
  dot?: DotTone
  dotColor?: string
  strong?: boolean
}

function Label({ dot, dotColor, strong, className, children, ...props }: LabelProps) {
  return (
    <span data-strong={strong || undefined} className={cn("k-label", className)} {...props}>
      {(dot || dotColor) && <Dot tone={dot} color={dotColor} />}
      {children}
    </span>
  )
}

interface ReadoutProps extends React.HTMLAttributes<HTMLSpanElement> {
  size?: number
}

function Readout({ size = 40, className, style, ...props }: ReadoutProps) {
  return <span className={cn("k-readout", className)} style={{ fontSize: size, ...style }} {...props} />
}

function Divider({ className }: { className?: string }) {
  return <hr className={cn("k-divider", className)} />
}

/** A scroller with a thin scrollbar that shows while hovering or scrolling. Give it a height. */
function ScrollArea({ className, children }: { className?: string; children?: React.ReactNode }) {
  return (
    <SdkScrollArea className={cn("k-scroll", className)}>
      <ScrollAreaViewport className="k-scroll-viewport">
        <ScrollAreaContent>{children}</ScrollAreaContent>
      </ScrollAreaViewport>
      <ScrollAreaScrollbar orientation="vertical" className="k-scrollbar">
        <ScrollAreaThumb className="k-scroll-thumb" />
      </ScrollAreaScrollbar>
    </SdkScrollArea>
  )
}

export { Slab, Dot, Label, Readout, Divider, ScrollArea }
export type { SlabTone, DotTone }
