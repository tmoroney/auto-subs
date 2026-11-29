import * as React from "react"
import {
  Popover as SdkPopover,
  PopoverContent as SdkPopoverContent,
  PopoverTrigger as SdkPopoverTrigger,
} from "@ui-sdk/react/popover"
import { cn } from "@/lib/utils"
import { Slot, asRender } from "./slot"

/** Lets a PopoverAnchor place the content when there is no trigger. */
const AnchorContext = React.createContext<{
  anchor: HTMLElement | null
  setAnchor: (el: HTMLElement | null) => void
} | null>(null)

interface PopoverProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  modal?: boolean
  children?: React.ReactNode
}

function Popover({ open, defaultOpen, onOpenChange, modal, children }: PopoverProps) {
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null)
  const value = React.useMemo(() => ({ anchor, setAnchor }), [anchor])
  return (
    <AnchorContext.Provider value={value}>
      <SdkPopover
        open={open}
        defaultOpen={defaultOpen}
        onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
        modal={modal}
      >
        {children}
      </SdkPopover>
    </AnchorContext.Provider>
  )
}

type SdkTriggerProps = React.ComponentProps<typeof SdkPopoverTrigger>

function PopoverTrigger({
  asChild,
  children,
  ...props
}: Omit<SdkTriggerProps, "children"> & { asChild?: boolean; children?: React.ReactNode }) {
  return <SdkPopoverTrigger {...(props as SdkTriggerProps)} {...asRender(asChild, children)} />
}

/** Positions the content against this element instead of a trigger. */
function PopoverAnchor({ children }: { asChild?: boolean; children?: React.ReactNode }) {
  const ctx = React.useContext(AnchorContext)
  return <Slot ref={(el: HTMLElement | null) => ctx?.setAnchor(el)}>{children}</Slot>
}

/** The kit's popup look in utilities, so callers' classes can override it. */
const POPUP =
  "z-50 max-h-[var(--available-height)] overflow-auto rounded-[20px] border border-border bg-popover text-popover-foreground shadow-[0_18px_40px_-18px_rgb(0_0_0/0.4)] outline-none origin-[var(--transform-origin)] transition-[opacity,scale] duration-150 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0"

type SdkContentProps = React.ComponentProps<typeof SdkPopoverContent>

interface PopoverContentProps extends Omit<SdkContentProps, "className"> {
  className?: string
  /** Radix-style: calling preventDefault keeps focus where it was. */
  onOpenAutoFocus?: (event: { preventDefault: () => void }) => void
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 6,
  onOpenAutoFocus,
  initialFocus,
  ...props
}: PopoverContentProps) {
  const ctx = React.useContext(AnchorContext)
  let keepFocus = false
  onOpenAutoFocus?.({ preventDefault: () => (keepFocus = true) })
  return (
    <SdkPopoverContent
      align={align}
      sideOffset={sideOffset}
      anchor={ctx?.anchor ?? undefined}
      initialFocus={keepFocus ? "none" : initialFocus}
      className={cn(POPUP, "w-72 p-4", className)}
      {...props}
    />
  )
}

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor, POPUP }
