import * as React from "react"
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu"
import { cn } from "@/lib/utils"
import { POPUP } from "./popover"
import { asRender } from "./slot"

/** A menu row, in utilities so callers' classes can override it. */
const ITEM =
  "relative flex min-h-8 cursor-pointer select-none items-center gap-2.5 rounded-[12px] px-2.5 py-1.5 text-[13px] outline-none transition-colors data-[highlighted]:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-45 [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0"

interface DropdownMenuProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  children?: React.ReactNode
}

function DropdownMenu({ open, defaultOpen, onOpenChange, children }: DropdownMenuProps) {
  return (
    <Menu
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
    >
      {children}
    </Menu>
  )
}

type TriggerProps = Omit<React.ComponentProps<typeof MenuTrigger>, "children"> & {
  asChild?: boolean
  children?: React.ReactNode
}

function DropdownMenuTrigger({ asChild, children, ...props }: TriggerProps) {
  return <MenuTrigger {...(props as React.ComponentProps<typeof MenuTrigger>)} {...asRender(asChild, children)} />
}

type SdkContentProps = React.ComponentProps<typeof MenuContent>

interface ContentProps extends Omit<SdkContentProps, "className"> {
  className?: string
  /** Radix-style: calling preventDefault leaves focus where it lands. */
  onCloseAutoFocus?: (event: { preventDefault: () => void }) => void
}

function DropdownMenuContent({ className, sideOffset = 6, onCloseAutoFocus, finalFocus, ...props }: ContentProps) {
  let leaveFocus = false
  onCloseAutoFocus?.({ preventDefault: () => (leaveFocus = true) })
  return (
    <MenuContent
      sideOffset={sideOffset}
      finalFocus={leaveFocus ? "none" : finalFocus}
      className={cn(POPUP, "min-w-44 p-1.5", className)}
      {...props}
    />
  )
}

type SdkItemProps = React.ComponentProps<typeof MenuItem>

interface ItemProps extends Omit<SdkItemProps, "className" | "children"> {
  className?: string
  children?: React.ReactNode
  asChild?: boolean
  inset?: boolean
}

function DropdownMenuItem({ className, asChild, inset, children, ...props }: ItemProps) {
  return (
    <MenuItem
      className={cn(ITEM, inset && "pl-8", className)}
      {...(props as SdkItemProps)}
      {...asRender(asChild, children)}
    />
  )
}

function DropdownMenuRadioItem({ className, ...props }: React.ComponentProps<typeof MenuRadioItem>) {
  return <MenuRadioItem className={cn(ITEM, className)} {...props} />
}

function DropdownMenuSeparator({ className }: { className?: string }) {
  return <MenuSeparator className={cn("-mx-1.5 my-1.5 h-px bg-border", className)} />
}

function DropdownMenuGroup(props: React.ComponentProps<typeof MenuGroup>) {
  return <MenuGroup {...props} />
}

function DropdownMenuLabel({ className, ...props }: React.ComponentProps<typeof MenuGroupLabel>) {
  return (
    <MenuGroupLabel
      className={cn("k-label px-2.5 pb-1 pt-1.5", className as string)}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuGroup,
  DropdownMenuLabel,
  MenuRadioGroup as DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
}
