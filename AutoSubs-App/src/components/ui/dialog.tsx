import * as React from "react"
import {
  Dialog as SdkDialog,
  DialogBackdrop,
  DialogClose as SdkDialogClose,
  DialogContent as SdkDialogContent,
  DialogDescription as SdkDialogDescription,
  DialogTitle as SdkDialogTitle,
  DialogTrigger as SdkDialogTrigger,
} from "@ui-sdk/react/dialog"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"
import { asRender } from "./slot"

/** Shared with the alert dialog so both open and close the same way. */
const BACKDROP =
  "fixed inset-0 z-50 bg-black/45 transition-opacity duration-200 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0"
const SURFACE =
  "fixed inset-0 z-50 m-auto grid h-fit max-h-[calc(100%-2rem)] w-[calc(100%-2rem)] max-w-lg gap-4 overflow-y-auto rounded-[26px] border border-border bg-background p-5 shadow-[0_30px_60px_-30px_rgb(0_0_0/0.5)] outline-none transition-[opacity,scale] duration-200 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0"

interface DialogProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  children?: React.ReactNode
}

function Dialog({ open, defaultOpen, onOpenChange, children }: DialogProps) {
  return (
    <SdkDialog
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
    >
      {children}
    </SdkDialog>
  )
}

type TriggerProps = Omit<React.ComponentProps<typeof SdkDialogTrigger>, "children"> & {
  asChild?: boolean
  children?: React.ReactNode
}

function DialogTrigger({ asChild, children, ...props }: TriggerProps) {
  return <SdkDialogTrigger {...(props as React.ComponentProps<typeof SdkDialogTrigger>)} {...asRender(asChild, children)} />
}

type CloseProps = Omit<React.ComponentProps<typeof SdkDialogClose>, "children"> & {
  asChild?: boolean
  children?: React.ReactNode
}

function DialogClose({ asChild, children, ...props }: CloseProps) {
  return <SdkDialogClose {...(props as React.ComponentProps<typeof SdkDialogClose>)} {...asRender(asChild, children)} />
}

type SdkContentProps = React.ComponentProps<typeof SdkDialogContent>

interface DialogContentProps extends Omit<SdkContentProps, "className" | "children"> {
  className?: string
  children?: React.ReactNode
  /** Radix-style: calling preventDefault keeps focus where it was. */
  onOpenAutoFocus?: (event: { preventDefault: () => void }) => void
  /** Hide the round close button in the corner. */
  hideClose?: boolean
}

function DialogContent({ className, children, onOpenAutoFocus, initialFocus, hideClose, ...props }: DialogContentProps) {
  let keepFocus = false
  onOpenAutoFocus?.({ preventDefault: () => (keepFocus = true) })
  return (
    <>
      <DialogBackdrop className={BACKDROP} />
      <SdkDialogContent
        initialFocus={keepFocus ? "none" : initialFocus}
        className={cn(SURFACE, className)}
        {...props}
      >
        {children}
        {!hideClose && (
          <SdkDialogClose
            aria-label="Close"
            className="absolute right-4 top-4 inline-flex size-8 items-center justify-center rounded-full border border-border bg-slab text-foreground transition-colors hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))]"
          >
            <X className="size-3.5" aria-hidden="true" />
          </SdkDialogClose>
        )}
      </SdkDialogContent>
    </>
  )
}

function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1.5 pr-10 text-left", className)} {...props} />
}

function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end", className)} {...props} />
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof SdkDialogTitle>) {
  return <SdkDialogTitle className={cn("text-lg font-semibold leading-tight tracking-tight", className as string)} {...props} />
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof SdkDialogDescription>) {
  return <SdkDialogDescription className={cn("text-sm text-muted-foreground", className as string)} {...props} />
}

export {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  BACKDROP,
  SURFACE,
}
