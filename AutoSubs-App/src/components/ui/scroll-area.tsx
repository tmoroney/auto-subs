import * as React from "react"
import {
  ScrollArea as SdkScrollArea,
  ScrollAreaContent,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from "@ui-sdk/react/scroll-area"
import { cn } from "@/lib/utils"

/** A scroller with a thin overlay scrollbar. */
function ScrollArea({ className, children }: { className?: string; children?: React.ReactNode }) {
  return (
    <SdkScrollArea className={cn("group/scroll relative overflow-hidden", className)}>
      <ScrollAreaViewport className="h-full w-full rounded-[inherit] outline-none">
        <ScrollAreaContent>{children}</ScrollAreaContent>
      </ScrollAreaViewport>
      <ScrollAreaScrollbar
        orientation="vertical"
        className="flex w-2 touch-none select-none p-px opacity-0 transition-opacity group-data-[hovering]/scroll:opacity-100 group-data-[scrolling]/scroll:opacity-100"
      >
        <ScrollAreaThumb className="flex-1 rounded-full bg-[hsl(var(--tick-off))]" />
      </ScrollAreaScrollbar>
    </SdkScrollArea>
  )
}

export { ScrollArea }
